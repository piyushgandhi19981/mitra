import Link from "next/link";

export default function NotFound() {
  return (
    <main className="flex min-h-dvh flex-col items-center justify-center gap-3 px-6 text-center">
      <h1 className="text-xl font-semibold">This page does not exist</h1>
      <Link href="/" className="underline underline-offset-4">Go to Mitra</Link>
    </main>
  );
}
