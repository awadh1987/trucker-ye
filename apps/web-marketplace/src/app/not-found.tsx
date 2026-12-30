import Link from 'next/link';

export default function NotFound() {
  return (
    <main className="min-h-[60vh] flex items-center justify-center p-6">
      <div className="max-w-lg w-full rounded-2xl border border-slate-700 bg-slate-900/90 p-8 text-center text-slate-100 space-y-4">
        <p className="text-5xl font-extrabold text-amber-400" dir="ltr">404</p>
        <h1 className="text-xl font-bold">الصفحة غير موجودة / Page Not Found</h1>
        <p className="text-sm text-slate-300">
          المسار المطلوب غير متاح أو تم نقله.
        </p>
        <p className="text-xs text-slate-400" dir="ltr">
          The requested page does not exist or has been moved.
        </p>
        <div className="pt-2">
          <Link
            href="/"
            className="inline-block rounded-xl bg-amber-500 px-5 py-2.5 text-sm font-semibold text-slate-950 hover:bg-amber-400"
          >
            العودة للرئيسية / Return Home
          </Link>
        </div>
      </div>
    </main>
  );
}
