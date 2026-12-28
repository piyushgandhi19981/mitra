"use client";

/** A problem on one page. The menu stays usable, so the rest of Mitra can still be reached. */
export default function PageError({ reset }: { reset(): void }) {
  return (
    <div role="alert" className="flex h-full flex-col items-center justify-center gap-4 px-6 text-center">
      <h1 className="text-xl font-semibold">Something went wrong on this page</h1>
      <p className="max-w-sm text-muted">Your chats and files are safe. Try again, or reload the page if it happens twice.</p>
      <button type="button" onClick={reset} className="h-10 rounded-lg bg-ink px-4 text-sm font-medium text-canvas">Try again</button>
    </div>
  );
}
