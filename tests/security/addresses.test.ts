import { createServer, type Server } from "node:http";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { checkUrl, isPublicAddress, restrictedFetch, safeFetch } from "@/server/security/safe-fetch";

/** Web pages can ask Mitra to open internal addresses (SSRF). None of them may be reached. */

describe("addresses", () => {
  it.each([
    "http://localhost/", "http://127.0.0.1/", "http://127.1/", "http://2130706433/", "http://0x7f000001/", "http://0177.0.0.1/", "http://0.0.0.0/",
    "http://10.0.0.5/", "http://172.16.3.4/", "http://192.168.1.1/", "http://169.254.169.254/latest/meta-data/", "http://100.64.0.1/",
    "http://[::1]/", "http://[::ffff:127.0.0.1]/", "http://[fd00::1]/", "http://[fe80::1]/", "http://[64:ff9b::7f00:1]/",
    "http://router.lan/", "http://printer.local/", "http://db.internal/", "http://intranet/", "http://localhost./", "http://app.localhost/",
    "http://example.com:22/", "http://example.com:6379/",
  ])("%s is blocked", (url) => {
    expect(() => checkUrl(url)).toThrow(expect.objectContaining({ code: "blocked_address" }));
  });

  it.each(["file:///etc/passwd", "ftp://example.com/", "gopher://example.com/", "javascript:alert(1)", "data:text/html,hi", "http://user:pass@example.com/", "not a url"])("%s is not accepted", (url) => {
    expect(() => checkUrl(url)).toThrow(expect.objectContaining({ code: "bad_url" }));
  });

  it.each(["https://example.com/", "http://example.com:80/a?b=c", "https://sub.example.co.in/"])("%s is fine", (url) => {
    expect(() => checkUrl(url)).not.toThrow();
  });

  it("knows which numeric addresses are public", () => {
    expect(isPublicAddress("93.184.215.14")).toBe(true);
    expect(isPublicAddress("2606:4700:4700::1111")).toBe(true);
    for (const address of ["127.0.0.1", "10.1.1.1", "169.254.169.254", "::1", "::ffff:10.0.0.1", "224.0.0.1", "nonsense"]) expect(isPublicAddress(address), address).toBe(false);
  });
});

describe("a server on this computer", () => {
  let server: Server;
  let port: number;
  let visits = 0;

  beforeAll(async () => {
    server = createServer((_request, response) => {
      visits += 1;
      response.end("internal secret");
    });
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    port = (server.address() as { port: number }).port;
  });
  afterAll(() => {
    server.close();
  });

  it("is never contacted, whatever its address looks like", async () => {
    for (const host of ["127.0.0.1", "localhost", "[::ffff:127.0.0.1]", "2130706433"]) {
      await expect(safeFetch(`http://${host}:${port}/`)).rejects.toMatchObject({ code: "blocked_address" });
      await expect(restrictedFetch({})(`http://${host}:${port}/`)).rejects.toMatchObject({ code: "blocked_address" });
    }
    expect(visits).toBe(0);
  });

  it("is reachable only where the owner allowed it", async () => {
    const answer = await safeFetch(`http://127.0.0.1:${port}/`, { allowLocal: true });
    expect(answer.body.toString()).toBe("internal secret");
  });
});
