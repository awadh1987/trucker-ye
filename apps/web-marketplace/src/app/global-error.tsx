'use client';

export default function GlobalError({
  error,
  reset,
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  return (
    <html lang="ar" dir="rtl">
      <body className="min-h-screen flex items-center justify-center bg-slate-950 text-slate-100 p-6">
        <div className="max-w-lg w-full rounded-2xl border border-red-500/40 bg-slate-900 p-6 space-y-4">
          <h1 className="text-xl font-bold text-red-400">
            عطل مؤقت في النظام / Application Error
          </h1>
          <p className="text-sm text-slate-300">
            نعمل على استعادة الخدمة. يرجى إعادة المحاولة.
          </p>
          <p className="text-xs text-slate-400" dir="ltr">
            A critical rendering error occurred. {error?.digest ? `Ref: ${error.digest}` : ''}
          </p>
          <button
            type="button"
            onClick={() => reset()}
            className="rounded-xl bg-amber-500 px-4 py-2 text-sm font-semibold text-slate-950 hover:bg-amber-400"
          >
            إعادة تحميل / Reload
          </button>
        </div>
      </body>
    </html>
  );
}
