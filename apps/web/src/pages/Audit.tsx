import { useCallback, useEffect, useState } from "react";
import { api } from "../api";
import { ErrorBox, Tabs } from "../components/ui";

interface Item { id: number; action: string; entity: string; entityId: string | null; details: string | null; ip: string | null; createdAt: string; userName: string | null }
interface Corr { id: number; reason: string; createdAt: string; by: string; originalNo: string; reversalNo: string; replacementNo: string | null; amount: number }
interface Login { id: number; email: string; success: number; reason: string | null; ip: string | null; createdAt: string }
type Tab = "activity" | "corrections" | "logins";
const FILTERS: [string, string][] = [["", "All activity"], ["journal_posted", "Entries posted"], ["journal_revers", "Reversals"], ["journal_corrected", "Corrections"], ["backup_", "Backups"], ["user_", "User changes"], ["period_", "Period changes"]];
import { Amount } from "../components/ui";

export function Audit() {
  const [tab, setTab] = useState<Tab>("activity"); const [action, setAction] = useState(""); const [q, setQ] = useState(""); const [from, setFrom] = useState(""); const [to, setTo] = useState("");
  const [items, setItems] = useState<Item[]>([]); const [next, setNext] = useState<number | null>(null); const [corr, setCorr] = useState<Corr[]>([]); const [logins, setLogins] = useState<Login[]>([]); const [error, setError] = useState("");
  const load = useCallback(async (before?: number) => {
    try {
      if (tab === "activity") {
        const p = new URLSearchParams(); if (action) p.set("action", action); if (q) p.set("q", q); if (from) p.set("from", from); if (to) p.set("to", to); if (before) p.set("before", String(before));
        const r = await api<{ items: Item[]; nextBefore: number | null }>(`/audit?${p}`); setItems((x) => (before ? [...x, ...r.items] : r.items)); setNext(r.nextBefore);
      } else if (tab === "corrections") setCorr((await api<{ corrections: Corr[] }>("/audit/corrections")).corrections);
      else setLogins((await api<{ history: Login[] }>("/audit/logins")).history);
      setError("");
    } catch (e) { setError(e instanceof Error ? e.message : "Failed"); }
  }, [tab, action, q, from, to]);
  useEffect(() => { const t = setTimeout(() => void load(), 200); return () => clearTimeout(t); }, [load]);
  return (
    <div><h1 className="text-xl font-semibold text-navy-900">Audit Trail</h1>
      <p className="mt-1 text-sm text-slate-600">A permanent record of who did what. Entries cannot be edited or deleted.</p>
      <div className="mt-3"><Tabs value={tab} onChange={setTab} items={[["activity", "Activity"], ["corrections", "Reversals & corrections"], ["logins", "Login history"]]} /></div>
      <ErrorBox msg={error} />
      {tab === "activity" && <>
        <div className="mt-4 flex flex-wrap items-end gap-3">
          <div><label className="label" htmlFor="aa">Show</label><select id="aa" className="input" value={action} onChange={(e) => setAction(e.target.value)}>{FILTERS.map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select></div>
          <div><label className="label" htmlFor="af">From</label><input id="af" type="date" className="input" value={from} onChange={(e) => setFrom(e.target.value)} /></div>
          <div><label className="label" htmlFor="at">To</label><input id="at" type="date" className="input" value={to} onChange={(e) => setTo(e.target.value)} /></div>
          <div className="min-w-48 flex-1"><label className="label" htmlFor="aq">Search</label><input id="aq" className="input" value={q} onChange={(e) => setQ(e.target.value)} /></div></div>
        <div className="card mt-4 overflow-x-auto"><table className="w-full text-sm"><thead className="bg-navy-900 text-left text-xs text-white"><tr><th className="px-3 py-2">When (UTC)</th><th className="px-3 py-2">User</th><th className="px-3 py-2">Action</th><th className="px-3 py-2">Record</th><th className="px-3 py-2">Details</th></tr></thead>
          <tbody>{items.map((i) => <tr key={i.id} className="border-b border-slate-100 align-top"><td className="whitespace-nowrap px-3 py-2">{i.createdAt}</td><td className="px-3 py-2">{i.userName ?? "—"}</td><td className="px-3 py-2 font-medium">{i.action.replace(/_/g, " ")}</td><td className="px-3 py-2">{i.entity} {i.entityId}</td><td className="px-3 py-2 text-xs text-slate-600">{i.details}</td></tr>)}
            {!items.length && <tr><td colSpan={5} className="px-3 py-8 text-center text-slate-500">Nothing found.</td></tr>}</tbody></table></div>
        {next && <button className="btn-ghost mt-3" onClick={() => void load(next)}>Load older</button>}</>}
      {tab === "corrections" && <div className="card mt-4 overflow-x-auto"><table className="w-full text-sm"><thead className="bg-navy-900 text-left text-xs text-white"><tr><th className="px-3 py-2">When</th><th className="px-3 py-2">By</th><th className="px-3 py-2">Original</th><th className="px-3 py-2">Reversal</th><th className="px-3 py-2">Replacement</th><th className="px-3 py-2 text-right">Amount</th><th className="px-3 py-2">Reason</th></tr></thead>
        <tbody>{corr.map((c) => <tr key={c.id} className="border-b border-slate-100"><td className="whitespace-nowrap px-3 py-2">{c.createdAt}</td><td className="px-3 py-2">{c.by}</td><td className="px-3 py-2">{c.originalNo}</td><td className="px-3 py-2">{c.reversalNo}</td><td className="px-3 py-2">{c.replacementNo ?? "—"}</td><td className="px-3 py-2 text-right"><Amount v={c.amount} /></td><td className="px-3 py-2">{c.reason}</td></tr>)}
          {!corr.length && <tr><td colSpan={7} className="px-3 py-8 text-center text-slate-500">No reversals or corrections.</td></tr>}</tbody></table></div>}
      {tab === "logins" && <div className="card mt-4 overflow-x-auto"><table className="w-full text-sm"><thead className="bg-navy-900 text-left text-xs text-white"><tr><th className="px-3 py-2">When (UTC)</th><th className="px-3 py-2">Email</th><th className="px-3 py-2">Result</th><th className="px-3 py-2">Reason</th><th className="px-3 py-2">IP</th></tr></thead>
        <tbody>{logins.map((l) => <tr key={l.id} className="border-b border-slate-100"><td className="whitespace-nowrap px-3 py-2">{l.createdAt}</td><td className="px-3 py-2">{l.email}</td><td className="px-3 py-2">{l.success ? <span className="text-emerald-700">Signed in</span> : <span className="text-red-700">Failed</span>}</td><td className="px-3 py-2">{l.reason}</td><td className="px-3 py-2">{l.ip}</td></tr>)}</tbody></table></div>}
    </div>
  );
}
