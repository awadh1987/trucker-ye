'use client';

export default function AppError({
  error,
  reset,
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  return (
    <main className="min-h-[60vh] flex items-center justify-center p-6">
      <div className="max-w-lg w-full rounded-2xl border border-amber-500/30 bg-slate-900/90 p-6 text-slate-100 shadow-xl space-y-4">
        <h1 className="text-xl font-bold text-amber-400">
          حدث خطأ غير متوقع / Something went wrong
        </h1>
        <p className="text-sm text-slate-300">
          تعذّر تحميل هذه الصفحة مؤقتاً. يمكنك المحاولة مرة أخرى بأمان دون فقدان بياناتك.
        </p>
        <p className="text-xs text-slate-400" dir="ltr">
          Unable to load this page right now. {error?.digest ? `Ref: ${error.digest}` : ''}
        </p>
        <button
          type="button"
          onClick={() => reset()}
          className="rounded-xl bg-amber-500 px-4 py-2 text-sm font-semibold text-slate-950 hover:bg-amber-400"
        >
          إعادة المحاولة / Try again
        </button>
      </div>
    </main>
  );
}
