export default function Loading() {
  return (
    <main className="min-h-[50vh] flex items-center justify-center p-6" aria-busy="true">
      <div className="flex flex-col items-center gap-3 text-slate-300">
        <div className="h-8 w-8 rounded-full border-2 border-amber-400 border-t-transparent animate-spin" />
        <p className="text-sm">جاري التحميل... / Loading...</p>
      </div>
    </main>
  );
}
