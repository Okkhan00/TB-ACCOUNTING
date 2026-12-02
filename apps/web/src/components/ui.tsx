import { formatPKR } from "@tabeer/core";

export const money = (p: number) => formatPKR(p);
export const today = () => new Date().toISOString().slice(0, 10);

export function Amount({ v, side }: { v: number; side?: "Dr" | "Cr" }) {
  return <span className="num">{formatPKR(v)}{side ? <span className="ml-1 text-xs text-slate-500">{side}</span> : null}</span>;
}

export function ErrorBox({ msg }: { msg: string }) {
  return msg ? <div role="alert" className="mb-3 rounded-md bg-red-50 px-3 py-2 text-sm text-red-700">{msg}</div> : null;
}

export function Tabs<T extends string>({ value, onChange, items }: { value: T; onChange: (v: T) => void; items: [T, string][] }) {
  return (
    <div className="flex gap-1 overflow-x-auto border-b border-slate-200 text-sm">
      {items.map(([k, label]) => (
        <button key={k} onClick={() => onChange(k)} className={`whitespace-nowrap px-4 py-2 ${value === k ? "border-b-2 border-royal-600 font-semibold text-royal-700" : "text-slate-500"}`}>{label}</button>
      ))}
    </div>
  );
}

export function Modal({ title, onClose, children, wide, full }: { title: string; onClose: () => void; children: React.ReactNode; wide?: boolean; full?: boolean }) {
  return (
    <div className="fixed inset-0 z-50 flex items-start justify-center overflow-y-auto bg-black/50 p-4" onClick={onClose}>
      <div className={`card my-8 w-full ${full ? "max-w-7xl" : wide ? "max-w-4xl" : "max-w-lg"} p-5`} onClick={(e) => e.stopPropagation()} role="dialog" aria-label={title}>
        <div className="mb-4 flex items-center justify-between">
          <h2 className="text-lg font-semibold text-navy-900">{title}</h2>
          <button onClick={onClose} className="text-slate-500 hover:text-slate-800" aria-label="Close">✕</button>
        </div>
        {children}
      </div>
    </div>
  );
}
