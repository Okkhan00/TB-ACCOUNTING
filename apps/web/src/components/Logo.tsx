export function Logo({ light = false }: { light?: boolean }) {
  return (
    <div className="flex items-center gap-3">
      <div className="grid h-10 w-10 place-items-center rounded-lg bg-navy-900 ring-1 ring-gold-500/60">
        <span className="font-serif text-xl font-bold text-gold-500">T</span>
      </div>
      <div className="leading-tight">
        <div className={`text-sm font-bold tracking-[0.18em] ${light ? "text-white" : "text-navy-900"}`}>TABEER ACCOUNTING</div>
        <div className="text-[10px] font-medium uppercase tracking-[0.22em] text-gold-500">Travel &amp; Tours</div>
      </div>
    </div>
  );
}
