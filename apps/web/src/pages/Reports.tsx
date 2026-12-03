import { useCallback, useEffect, useState } from "react";
import { formatPKR } from "@tabeer/core";
import { api } from "../api";
import { ErrorBox } from "../components/ui";
import { exportExcel, exportPdf, printModel, type ExportCell, type ExportModel } from "../lib/export";

interface Col { key: string; label: string; type: "text" | "date" | "money" | "balance"; width: number }
type Row = Record<string, string | number | boolean | null>;
interface Report { id: string; title: string; subtitle: string; columns: Col[]; rows: Row[]; totals?: Record<string, number>; checks?: { label: string; ok: boolean }[]; truncated?: boolean }
interface Acc { id: number; code: string; name: string }

const GROUPS: [string, [string, string][]][] = [
  ["Financial statements", [["profit-loss", "Profit & Loss"], ["balance-sheet", "Balance Sheet"], ["trial-balance", "Trial Balance"], ["general-ledger", "General Ledger"], ["account-statement", "Account Statements"]]],
  ["Outstanding balances", [["agent-outstanding", "Agent Outstanding"], ["supplier-outstanding", "Supplier Outstanding"], ["customer-outstanding", "Customer Outstanding"]]],
  ["Cash & bank", [["cashbook", "Cashbook"], ["bankbook", "Bankbook"]]],
  ["Activity", [["daily-transactions", "Daily Transactions"], ["monthly-income", "Monthly Income"], ["monthly-expenses", "Monthly Expenses"], ["receipts", "Receipts Report"], ["payments", "Payments Report"]]],
];
const ACCOUNT_REPORTS = new Set(["general-ledger", "account-statement", "cashbook", "bankbook", "daily-transactions", "monthly-income", "monthly-expenses", "receipts", "payments"]);
const NO_SEARCH = new Set(["balance-sheet"]);
const fyStart = () => { const d = new Date(); const y = d.getUTCMonth() >= 6 ? d.getUTCFullYear() : d.getUTCFullYear() - 1; return `${y}-07-01`; };
const todayStr = () => new Date().toISOString().slice(0, 10);

const cell = (c: Col, v: string | number | boolean | null | undefined): ExportCell => {
  if (v === null || v === undefined || v === "") return "";
  if (c.type === "money" && typeof v === "number") return { paisa: v, kind: "money" };
  if (c.type === "balance" && typeof v === "number") return { paisa: v, kind: "balance" };
  return String(v);
};
export function toModel(r: Report): ExportModel {
  return {
    company: "TABEER TRAVEL & TOURS", title: r.title, subtitle: r.subtitle, headers: r.columns.map((c) => c.label),
    align: r.columns.map((c) => (c.type === "money" || c.type === "balance" ? "right" : "left")), widths: r.columns.map((c) => c.width),
    rows: r.rows.map((row) => r.columns.map((c) => cell(c, row[c.key]))), boldRows: r.rows.flatMap((row, i) => (row._bold ? [i] : [])),
  };
}

export function Reports() {
  const [id, setId] = useState("profit-loss"); const [from, setFrom] = useState(fyStart()); const [to, setTo] = useState(todayStr());
  const [accountId, setAccountId] = useState(""); const [q, setQ] = useState("");
  const [accs, setAccs] = useState<Acc[]>([]); const [data, setData] = useState<Report | null>(null); const [error, setError] = useState(""); const [busy, setBusy] = useState(false);

  useEffect(() => { api<{ accounts: Acc[] }>("/accounts").then((r) => setAccs(r.accounts)).catch(() => setAccs([])); }, []);
  const needsAccount = id === "account-statement";
  const load = useCallback(async () => {
    if (needsAccount && !accountId) { setData(null); setError("Choose an account to see its statement."); return; }
    const p = new URLSearchParams({ from, to }); if (accountId && ACCOUNT_REPORTS.has(id)) p.set("accountId", accountId); if (q && !NO_SEARCH.has(id)) p.set("q", q);
    setBusy(true);
    try { setData(await api<Report>(`/reports/${id}?${p}`)); setError(""); } catch (e) { setData(null); setError(e instanceof Error ? e.message : "Failed"); } finally { setBusy(false); }
  }, [id, from, to, accountId, q, needsAccount]);
  useEffect(() => { const t = setTimeout(() => void load(), 250); return () => clearTimeout(t); }, [load]);
  useEffect(() => { setAccountId(""); }, [id]);

  const fileBase = `${data?.title ?? "report"}_${from}_${to}`;
  return (
    <div>
      <h1 className="text-xl font-semibold text-navy-900">Financial Reports</h1>
      <div className="mt-4 grid gap-4 lg:grid-cols-[220px_1fr]">
        <nav className="card h-fit p-2 text-sm" aria-label="Reports">
          {GROUPS.map(([g, items]) => (
            <div key={g} className="mb-2"><div className="px-2 py-1 text-xs font-semibold uppercase tracking-wide text-slate-500">{g}</div>
              {items.map(([k, label]) => <button key={k} onClick={() => setId(k)} className={`block w-full rounded px-2 py-1.5 text-left ${id === k ? "bg-royal-600 text-white" : "hover:bg-slate-100"}`}>{label}</button>)}</div>
          ))}
        </nav>
        <div className="min-w-0">
          <div className="flex flex-wrap items-end gap-3">
            <div><label className="label" htmlFor="rpf">{id === "balance-sheet" ? "(start unused)" : "Start date"}</label><input id="rpf" type="date" className="input" value={from} onChange={(e) => setFrom(e.target.value)} disabled={id === "balance-sheet"} /></div>
            <div><label className="label" htmlFor="rpt">{id === "balance-sheet" ? "As at" : "End date"}</label><input id="rpt" type="date" className="input" value={to} onChange={(e) => setTo(e.target.value)} /></div>
            {ACCOUNT_REPORTS.has(id) && <div><label className="label" htmlFor="rpa">Account{needsAccount ? "" : " (optional)"}</label>
              <select id="rpa" className="input !w-56" value={accountId} onChange={(e) => setAccountId(e.target.value)}><option value="">{needsAccount ? "Select…" : "All accounts"}</option>{accs.map((a) => <option key={a.id} value={a.id}>{a.code} {a.name}</option>)}</select></div>}
            {!NO_SEARCH.has(id) && <div className="min-w-40 flex-1"><label className="label" htmlFor="rpq">Search</label><input id="rpq" className="input" value={q} onChange={(e) => setQ(e.target.value)} /></div>}
            <div className="flex gap-2">
              <button className="btn-ghost" disabled={!data} onClick={() => data && void exportExcel(toModel(data), fileBase)}>Excel</button>
              <button className="btn-ghost" disabled={!data} onClick={() => data && void exportPdf(toModel(data), fileBase)}>PDF</button>
              <button className="btn-ghost" disabled={!data} onClick={() => data && printModel(toModel(data))}>Print</button>
            </div>
          </div>
          <ErrorBox msg={error} />
          {data && (
            <div className="mt-4">
              <div className="flex flex-wrap items-baseline justify-between gap-2"><h2 className="text-lg font-semibold text-navy-900">{data.title}</h2><span className="text-sm text-slate-500">{data.subtitle}</span></div>
              {data.checks?.map((c) => <div key={c.label} className={`mt-2 inline-block rounded px-2 py-1 text-xs ${c.ok ? "bg-emerald-100 text-emerald-800" : "bg-red-100 text-red-700"}`}>{c.ok ? "✓" : "✗"} {c.label}</div>)}
              {data.truncated && <div className="mt-2 rounded bg-amber-50 px-3 py-2 text-sm text-amber-900">Only the first 5,000 rows are shown. Narrow the dates or choose an account.</div>}
              <div className={`card mt-3 overflow-x-auto ${busy ? "opacity-60" : ""}`}>
                <table className="w-full text-sm">
                  <thead className="bg-navy-900 text-left text-xs text-white"><tr>{data.columns.map((c) => <th key={c.key} className={`whitespace-nowrap px-3 py-2 ${c.type === "money" || c.type === "balance" ? "text-right" : ""}`}>{c.label}</th>)}</tr></thead>
                  <tbody>{data.rows.map((r, i) => (
                    <tr key={i} className={`border-b border-slate-100 ${r._bold ? "bg-slate-50 font-semibold" : ""}`}>
                      {data.columns.map((c) => { const v = cell(c, r[c.key]); return <td key={c.key} className={`px-3 py-1.5 ${c.type === "money" || c.type === "balance" ? "whitespace-nowrap text-right tabular-nums" : c.type === "date" ? "whitespace-nowrap" : ""}`}>
                        {typeof v === "string" ? v : v.kind === "balance" ? `${formatPKR(Math.abs(v.paisa))} ${v.paisa >= 0 ? "Dr" : "Cr"}` : formatPKR(v.paisa)}</td>; })}
                    </tr>))}</tbody>
                </table>
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
