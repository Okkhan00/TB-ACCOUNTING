import { useCallback, useEffect, useState } from "react";
import { formatPKR } from "@tabeer/core";
import { api } from "../api";
import { Amount, ErrorBox } from "../components/ui";

interface Dash {
  from: string; to: string; financialYear: string; financialYears: { label: string; start: string; end: string }[];
  totals: Record<string, number>;
  months: { month: string; income: number; expenses: number; net: number }[];
  recent: { id: number; no: string; date: string; kind: string; description: string; amount: number; status: string }[];
  topAgents: { id: number; code: string; name: string; sales: number; outstanding: number }[];
  topSuppliers: { id: number; code: string; name: string; outstanding: number }[];
  daily: { date: string; count: number; amount: number }[];
}
const CARDS: [string, string][] = [
  ["sales", "Total sales"], ["receivables", "Total receivables"], ["payables", "Total payables"], ["agentOutstanding", "Agent outstanding"],
  ["supplierOutstanding", "Supplier outstanding"], ["customerOutstanding", "Customer outstanding"], ["cashInHand", "Cash in hand"], ["bankBalance", "Bank balance"],
  ["income", "Total income"], ["expenses", "Total expenses"], ["netProfit", "Net profit"], ["pendingReceipts", "Pending receipts"], ["pendingPayments", "Pending payments"],
];
const short = (p: number) => { const r = Math.abs(p) / 100; return (p < 0 ? "-" : "") + (r >= 1e7 ? `${(r / 1e7).toFixed(1)}Cr` : r >= 1e5 ? `${(r / 1e5).toFixed(1)}L` : r >= 1e3 ? `${(r / 1e3).toFixed(0)}k` : String(Math.round(r))); };

function Bars({ data, label }: { data: { x: string; a: number; b?: number }[]; label: string }) {
  const W = 640, H = 220, P = { l: 44, r: 8, t: 10, b: 28 };
  const max = Math.max(1, ...data.flatMap((d) => [d.a, d.b ?? 0])); const bw = (W - P.l - P.r) / Math.max(1, data.length);
  const two = data.some((d) => d.b !== undefined); const w = Math.min(28, (bw - 8) / (two ? 2 : 1));
  const y = (v: number) => P.t + (H - P.t - P.b) * (1 - Math.max(0, v) / max);
  return (
    <svg viewBox={`0 0 ${W} ${H}`} role="img" aria-label={label} className="w-full">
      {[0, 0.5, 1].map((f) => <g key={f}><line x1={P.l} x2={W - P.r} y1={y(max * f)} y2={y(max * f)} stroke="#e2e8f0" /><text x={P.l - 6} y={y(max * f) + 4} fontSize="10" textAnchor="end" fill="#64748b">{short(max * f)}</text></g>)}
      {data.map((d, i) => { const cx = P.l + bw * i + bw / 2; return (
        <g key={d.x}>
          <rect x={cx - (two ? w : w / 2)} y={y(d.a)} width={w} height={H - P.b - y(d.a)} rx="2" fill="#059669"><title>{`${d.x}: ${formatPKR(d.a)}`}</title></rect>
          {d.b !== undefined && <rect x={cx} y={y(d.b)} width={w} height={H - P.b - y(d.b)} rx="2" fill="#6d28d9"><title>{`${d.x}: ${formatPKR(d.b)}`}</title></rect>}
          <text x={cx} y={H - 10} fontSize="10" textAnchor="middle" fill="#64748b">{d.x.length > 7 ? d.x.slice(5) : d.x}</text>
        </g>); })}
    </svg>
  );
}

export function Dashboard() {
  const [from, setFrom] = useState(""); const [to, setTo] = useState(""); const [d, setD] = useState<Dash | null>(null); const [error, setError] = useState("");
  const load = useCallback(async () => {
    const p = new URLSearchParams(); if (from) p.set("from", from); if (to) p.set("to", to);
    try { const r = await api<Dash>(`/dashboard?${p}`); setD(r); setError(""); if (!from) { setFrom(r.from); setTo(r.to); } } catch (e) { setError(e instanceof Error ? e.message : "Failed"); }
  }, [from, to]);
  useEffect(() => { void load(); }, [load]);
  const fy = d?.financialYears.find((f) => f.start === from && f.end === to)?.label ?? "";

  return (
    <div>
      <h1 className="text-xl font-semibold text-navy-900">Dashboard</h1>
      <div className="mt-3 flex flex-wrap items-end gap-3">
        <div><label className="label" htmlFor="dfy">Financial year</label>
          <select id="dfy" className="input" value={fy} onChange={(e) => { const f = d?.financialYears.find((x) => x.label === e.target.value); if (f) { setFrom(f.start); setTo(f.end); } }}>
            <option value="">Custom range</option>{d?.financialYears.map((f) => <option key={f.label} value={f.label}>{f.label}</option>)}</select></div>
        <div><label className="label" htmlFor="dfrom">From</label><input id="dfrom" type="date" className="input" value={from} onChange={(e) => setFrom(e.target.value)} /></div>
        <div><label className="label" htmlFor="dto">To</label><input id="dto" type="date" className="input" value={to} onChange={(e) => setTo(e.target.value)} /></div>
      </div>
      <ErrorBox msg={error} />
      {d && (
        <>
          <div className="mt-4 grid grid-cols-2 gap-3 md:grid-cols-3 xl:grid-cols-4">
            {CARDS.map(([k, label]) => (
              <div key={k} className="card p-3"><div className="label">{label}</div>
                <div className={`mt-1 text-lg font-semibold ${k === "netProfit" && d.totals[k] < 0 ? "text-red-700" : "text-navy-900"}`}><Amount v={d.totals[k]} /></div></div>
            ))}
          </div>
          <p className="mt-2 text-xs text-slate-500">Receivables, payables and cash/bank balances are as at {d.to}. Sales, income, expenses and profit are for {d.from} to {d.to}.</p>
          <div className="mt-4 grid gap-4 lg:grid-cols-2">
            <section className="card p-4"><h2 className="font-semibold text-navy-900">Income vs expenses by month</h2>
              <div className="mb-1 flex gap-4 text-xs"><span><i className="mr-1 inline-block h-2 w-2 rounded-sm bg-emerald-600" />Income</span><span><i className="mr-1 inline-block h-2 w-2 rounded-sm bg-violet-700" />Expenses</span></div>
              {d.months.length ? <Bars label="Income versus expenses by month" data={d.months.map((m) => ({ x: m.month, a: m.income, b: m.expenses }))} /> : <p className="py-10 text-center text-sm text-slate-500">No income or expenses in this period.</p>}</section>
            <section className="card p-4"><h2 className="font-semibold text-navy-900">Daily business activity</h2><p className="text-xs text-slate-500">Value posted per day (last 30 days of the range)</p>
              {d.daily.length ? <Bars label="Daily business activity" data={d.daily.map((x) => ({ x: x.date, a: x.amount }))} /> : <p className="py-10 text-center text-sm text-slate-500">No activity in this period.</p>}</section>
          </div>
          <div className="mt-4 grid gap-4 lg:grid-cols-2">
            <section className="card p-4"><h2 className="font-semibold text-navy-900">Top agents</h2>
              <table className="mt-2 w-full text-sm"><thead className="text-left text-xs text-slate-500"><tr><th className="py-1">Agent</th><th className="py-1 text-right">Sales</th><th className="py-1 text-right">Outstanding</th></tr></thead>
                <tbody>{d.topAgents.map((a) => <tr key={a.id} className="border-t border-slate-100"><td className="py-1">{a.name}</td><td className="py-1 text-right"><Amount v={a.sales} /></td><td className="py-1 text-right"><Amount v={a.outstanding} /></td></tr>)}
                  {!d.topAgents.length && <tr><td colSpan={3} className="py-4 text-center text-slate-500">No agent activity yet.</td></tr>}</tbody></table></section>
            <section className="card p-4"><h2 className="font-semibold text-navy-900">Suppliers we owe</h2>
              <table className="mt-2 w-full text-sm"><tbody>{d.topSuppliers.map((s) => <tr key={s.id} className="border-t border-slate-100"><td className="py-1">{s.name}</td><td className="py-1 text-right"><Amount v={s.outstanding} /></td></tr>)}
                {!d.topSuppliers.length && <tr><td className="py-4 text-center text-slate-500">Nothing owed to suppliers.</td></tr>}</tbody></table></section>
          </div>
          <section className="card mt-4 overflow-x-auto p-4"><h2 className="font-semibold text-navy-900">Recent transactions</h2>
            <table className="mt-2 w-full text-sm"><thead className="text-left text-xs text-slate-500"><tr><th className="py-1">Entry</th><th className="py-1">Date</th><th className="py-1">Type</th><th className="py-1">Description</th><th className="py-1 text-right">Amount</th><th className="py-1">Status</th></tr></thead>
              <tbody>{d.recent.map((r) => <tr key={r.id} className="border-t border-slate-100"><td className="whitespace-nowrap py-1 font-medium">{r.no}</td><td className="whitespace-nowrap py-1">{r.date}</td><td className="py-1 capitalize">{r.kind}</td><td className="py-1">{r.description}</td><td className="py-1 text-right"><Amount v={r.amount} /></td><td className="py-1 capitalize">{r.status}</td></tr>)}
                {!d.recent.length && <tr><td colSpan={6} className="py-6 text-center text-slate-500">No transactions yet. Start with Agents, Suppliers or Transactions &amp; Journal.</td></tr>}</tbody></table></section>
        </>
      )}
    </div>
  );
}
