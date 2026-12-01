"use client";

/** A page failed (usually the Supportly backend). The details are in the server log. */
export default function Error({ reset }: { error: Error; reset: () => void }) {
  return (
    <div className="mx-auto max-w-md px-5 py-24 text-center">
      <h1 className="text-2xl font-semibold">Something went wrong</h1>
      <p className="mt-2 text-slate-600">Please try again in a moment.</p>
      <button type="button" onClick={reset} className="mt-6 rounded-full bg-slate-900 px-6 py-3 text-sm font-semibold text-white">Try again</button>
    </div>
  );
}
