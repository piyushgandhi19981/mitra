import { zipSync } from "fflate";
import { NextRequest } from "next/server";
import { beforeAll, describe, expect, it } from "vitest";
import { GET as download } from "@/app/api/files/[id]/download/route";
import { PUT as uploadPart } from "@/app/api/files/[id]/parts/[part]/route";
import { POST as startUpload } from "@/app/api/files/route";
import { getDb } from "@/server/db/client";
import { files as fileTable } from "@/server/db/schema";
import { useMemoryDatabase } from "@/server/db/client";
import { ZIP_LIMITS } from "@/server/files/parse/zip";
import { listFiles } from "@/server/files/service";
import { inspectFile, safeFileName } from "@/server/files/validate";
import { call, newUser, SITE, type TestUser } from "../helpers/app";
import { upload } from "../helpers/work";

const bytes = (text: string) => new TextEncoder().encode(text);
const office = (extra: Record<string, Uint8Array> = {}) => zipSync({ "[Content_Types].xml": bytes("<Types/>"), "word/document.xml": bytes("<w:document><w:body><w:p><w:r><w:t>Hello</w:t></w:r></w:p></w:body></w:document>"), ...extra });

describe("what a file really is", () => {
  it("decides, not its name", () => {
    expect(() => inspectFile(bytes("MZ\u0090\u0000 this is a program"), "report.pdf")).toThrow(/program/);
    expect(() => inspectFile(new Uint8Array([0x7f, 0x45, 0x4c, 0x46, 1, 1]), "photo.png")).toThrow(/program/);
    expect(() => inspectFile(bytes("just text"), "report.pdf")).toThrow(/does not look like a real/);
    expect(() => inspectFile(bytes("%PDF-1.7 ..."), "notes.txt")).toThrow(/does not match its name/);
    expect(() => inspectFile(new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), "table.csv")).toThrow(/does not match its name/);
  });

  it("must be of a supported type", () => {
    expect(() => inspectFile(bytes("echo hi"), "tool.exe")).toThrow(/not supported/);
    expect(() => inspectFile(zipSync({ "a.txt": bytes("a") }), "files.zip")).toThrow(/Archives are not supported/);
    expect(() => inspectFile(new Uint8Array([0, 1, 2, 3, 0, 255, 254]), "data.txt")).toThrow();
    expect(() => inspectFile(new Uint8Array(), "empty.txt")).toThrow(/empty/);
  });

  it("is blocked when it carries macros or a malware test signature", () => {
    expect(() => inspectFile(office({ "word/vbaProject.bin": bytes("x") }), "letter.docx")).toThrow(/macros/);
    expect(() => inspectFile(bytes("X5O!P%@AP[4\\PZX54(P^)7CC)7}$" + "EICAR-STANDARD-ANTIVIRUS-TEST-FILE!$H+H*"), "note.txt")).toThrow(/malware test signature/);
    expect(() => inspectFile(new Uint8Array([0xd0, 0xcf, 0x11, 0xe0, 0xa1]), "old.doc")).toThrow(/old Office format/);
  });

  it("is accepted with a warning when a PDF contains scripts, because only its text is read", () => {
    const verdict = inspectFile(bytes("%PDF-1.7\n1 0 obj << /OpenAction << /S /JavaScript /JS (app.alert(1)) >> >>"), "form.pdf");
    expect(verdict.warnings.join(" ")).toMatch(/scripts/);
  });

  it("may be an ordinary document", () => {
    expect(inspectFile(office(), "letter.docx").kind).toBe("docx");
    expect(inspectFile(bytes("a,b\n1,2"), "table.csv").kind).toBe("table");
    expect(inspectFile(bytes("नमस्ते"), "note.txt").kind).toBe("text");
  });
});

describe("compression bombs", () => {
  it("are refused before anything is unpacked", () => {
    const huge = office({ "word/media/zeros.bin": new Uint8Array(ZIP_LIMITS.entryBytes + 1) });
    expect(huge.length).toBeLessThan(200_000);
    expect(() => inspectFile(huge, "letter.docx")).toThrow(/unsafe size|compression bomb/);
    expect(() => inspectFile(office({ "word/media/zeros.bin": new Uint8Array(5_000_000) }), "letter.docx")).toThrow(/compression bomb/);
  });

  it("are refused when they consist of too many parts", () => {
    const many = Object.fromEntries(Array.from({ length: ZIP_LIMITS.entries + 1 }, (_, index) => [`x/${index}`, new Uint8Array()]));
    expect(() => inspectFile(office(many), "letter.docx")).toThrow(/too many parts/);
  });
});

describe("file names", () => {
  it.each([
    ["../../etc/passwd", "etc-passwd"],
    ["C:\\Windows\\system32\\cmd.txt", "C-Windows-system32-cmd.txt"],
    ["invoice\u202Efdp.exe", "invoicefdp.exe"],
    ["a\r\nSet-Cookie: x=1.txt", "aSet-Cookie- x=1.txt"],
    ["   ", "file"],
    [".env", "env"],
    ["रिपोर्ट 2026.pdf", "रिपोर्ट 2026.pdf"],
  ])("%j becomes %j", (input, expected) => {
    expect(safeFileName(input)).toBe(expected);
  });

  it("stay short", () => {
    expect(safeFileName(`${"a".repeat(500)}.pdf`)).toHaveLength(114);
  });
});

describe("uploading", () => {
  let user: TestUser;
  beforeAll(async () => {
    await useMemoryDatabase();
    user = await newUser();
  });

  it("checks the size that was announced", async () => {
    expect((await call(startUpload, { token: user.token, body: { name: "big.txt", size: 20_000_001 } })).status).toBe(422);
    const begun = await call(startUpload, { token: user.token, body: { name: "a.txt", size: 5 } });
    const target = { token: user.token, method: "PUT", params: { id: begun.data.id, part: "0" } };
    expect((await call(uploadPart, { ...target, bytes: bytes("far more than five") })).status).toBe(400);
    expect((await call(uploadPart, { ...target, params: { id: begun.data.id, part: "3" }, bytes: bytes("hello") })).status).toBe(400);
  });

  it("leaves room for everyone online", async () => {
    const friend = await newUser("Kabir");
    const db = await getDb();
    const fill = (userId: string, size: number) => db.insert(fileTable).values({ id: `file_${userId}_${size}`, userId, origin: "upload", name: "old.pdf", mime: "application/pdf", size, status: "ready" });
    const begin = async (person: TestUser) => (await call(startUpload, { token: person.token, body: { name: "a.txt", size: 5 } }));
    Object.assign(process.env, { MITRA_HOSTED: "true", DATABASE_URL: "postgres://unused.example.com/test", MITRA_SETUP_CODE: "orange-boat-77" });
    try {
      await fill(friend.id, 50_000_000);
      const full = await begin(friend);
      expect(full.status).toBe(413);
      expect(full.text).toContain("50 MB");
      expect((await begin(user)).status).toBe(200);
      await fill((await newUser("Meera")).id, 550_000_000);
      expect((await begin(user)).status).toBe(413);
    } finally {
      for (const name of ["MITRA_HOSTED", "DATABASE_URL", "MITRA_SETUP_CODE"]) delete process.env[name];
      await db.delete(fileTable);
    }
  });

  it("stops reading a part that never ends", async () => {
    const begun = await call(startUpload, { token: user.token, body: { name: "a.txt", size: 5 } });
    let sent = 0;
    const endless = new ReadableStream<Uint8Array>({
      pull(controller) {
        sent += 1_000_000;
        controller.enqueue(new Uint8Array(1_000_000));
      },
    });
    const request = new NextRequest(`${SITE}/api/files/${begun.data.id}/parts/0`, { method: "PUT", headers: { authorization: `Bearer ${user.token}` }, body: endless, duplex: "half" });
    const answer = await uploadPart(request, { params: Promise.resolve({ id: begun.data.id, part: "0" }) });
    expect(answer.status).toBe(413);
    expect(sent).toBeLessThan(8_000_000);
  });

  it("keeps nothing of a file that was refused", async () => {
    await expect(upload(user.id, "report.pdf", "MZ this is a program")).rejects.toMatchObject({ code: "unsafe_file" });
    expect(await listFiles(user.id)).toEqual([]);
  });

  it("sends files back only as downloads, never as a page", async () => {
    const saved = await upload(user.id, "page.html", "<html><body><script>alert(document.cookie)</script>Hello there</body></html>");
    const answer = await call(download, { token: user.token, params: { id: saved.id } });
    expect(answer.status).toBe(200);
    expect(answer.headers.get("content-disposition")).toMatch(/^attachment;/);
    expect(answer.headers.get("x-content-type-options")).toBe("nosniff");
    expect(answer.headers.get("content-security-policy")).toContain("sandbox");
    expect(answer.text).toContain("Hello there");
  });
});
