import { useCallback, useEffect, useState, type FormEvent } from "react";
import { api } from "../api";
import { useAuth } from "../auth";
import { ErrorBox, Tabs } from "../components/ui";

interface Period { id: number; label: string; startDate: string; endDate: string; status: string; closedAt: string | null; closedBy: string | null }
interface Backup { id: number; size: number; sha256: string; verifiedAt: string | null; createdAt: string; createdBy: string; rowCounts: Record<string, number> }
interface Check { label: string; ok: boolean; detail?: string }
type Tab = "company" | "periods" | "backup";
const kb = (n: number) => (n > 1048576 ? `${(n / 1048576).toFixed(1)} MB` : `${Math.ceil(n / 1024)} KB`);

export function Settings() {
  const { me, can } = useAuth(); const superAdmin = me?.role === "SUPER_ADMIN";
  const [tab, setTab] = useState<Tab>("company");
  return (
    <div>
      <h1 className="text-xl font-semibold text-navy-900">Settings &amp; Backup</h1>
      <div className="mt-3"><Tabs value={tab} onChange={setTab} items={[["company", "Company"], ["periods", "Financial periods"], ...(can("backup.manage") ? [["backup", "Backup & restore"] as [Tab, string]] : [])]} /></div>
      <div className="mt-4">{tab === "company" && <Company canEdit={can("settings.manage")} />}{tab === "periods" && <Periods canClose={can("periods.close")} superAdmin={superAdmin} />}{tab === "backup" && <Backups />}</div>
    </div>
  );
}

function Company({ canEdit }: { canEdit: boolean }) {
  const [f, setF] = useState({ company_name: "", company_address: "", company_phone: "", company_email: "" }); const [error, setError] = useState(""); const [msg, setMsg] = useState("");
  useEffect(() => { api<{ settings: typeof f }>("/settings").then((r) => setF(r.settings)).catch((e) => setError(e.message)); }, []);
  const save = async (e: FormEvent) => { e.preventDefault(); setError(""); setMsg(""); try { await api("/settings", { method: "PUT", body: f }); setMsg("Saved. New invoices and vouchers will use these details."); } catch (err) { setError(err instanceof Error ? err.message : "Failed"); } };
  const set = (k: keyof typeof f) => (e: React.ChangeEvent<HTMLInputElement>) => setF({ ...f, [k]: e.target.value });
  return (
    <form onSubmit={(e) => void save(e)} className="card max-w-xl space-y-3 p-4"><ErrorBox msg={error} />{msg && <div className="rounded-md bg-emerald-50 px-3 py-2 text-sm text-emerald-800">{msg}</div>}
      <p className="text-sm text-slate-600">Shown on invoices, vouchers and report printouts. Currency is PKR and the financial year runs July to June.</p>
      <div><label className="label" htmlFor="cn">Company name</label><input id="cn" className="input" disabled={!canEdit} value={f.company_name} onChange={set("company_name")} /></div>
      <div><label className="label" htmlFor="ca">Address</label><input id="ca" className="input" disabled={!canEdit} value={f.company_address} onChange={set("company_address")} /></div>
      <div className="grid grid-cols-2 gap-3"><div><label className="label" htmlFor="cp">Phone</label><input id="cp" className="input" disabled={!canEdit} value={f.company_phone} onChange={set("company_phone")} /></div>
        <div><label className="label" htmlFor="ce">Email</label><input id="ce" className="input" disabled={!canEdit} value={f.company_email} onChange={set("company_email")} /></div></div>
      {canEdit ? <button className="btn-primary">Save</button> : <p className="text-xs text-slate-500">Only the Super Admin can change company details.</p>}
    </form>
  );
}

function Periods({ canClose, superAdmin }: { canClose: boolean; superAdmin: boolean }) {
  const [rows, setRows] = useState<Period[]>([]); const [error, setError] = useState("");
  const load = useCallback(() => api<{ periods: Period[] }>("/periods").then((r) => setRows(r.periods)).catch((e) => setError(e.message)), []);
  useEffect(() => { void load(); }, [load]);
  const act = async (id: number, what: "close" | "reopen") => {
    if (what === "close" && !confirm("Close this period? Nobody will be able to post entries dated inside it until a Super Admin reopens it.")) return;
    try { await api(`/periods/${id}/${what}`, { body: {} }); setError(""); await load(); } catch (e) { setError(e instanceof Error ? e.message : "Failed"); }
  };
  return (
    <div><ErrorBox msg={error} /><p className="mb-3 text-sm text-slate-600">Closing a financial year locks it: no entry can be posted, changed or reversed into that period. Periods are created automatically when you first post in them.</p>
      <div className="card overflow-x-auto"><table className="w-full text-sm"><thead className="bg-navy-900 text-left text-xs text-white"><tr><th className="px-3 py-2">Period</th><th className="px-3 py-2">From</th><th className="px-3 py-2">To</th><th className="px-3 py-2">Status</th><th className="px-3 py-2">Closed</th><th className="px-3 py-2" /></tr></thead>
        <tbody>{rows.map((p) => <tr key={p.id} className="border-b border-slate-100"><td className="px-3 py-2 font-medium">{p.label}</td><td className="px-3 py-2">{p.startDate}</td><td className="px-3 py-2">{p.endDate}</td>
          <td className="px-3 py-2"><span className={`rounded px-2 py-0.5 text-xs ${p.status === "open" ? "bg-emerald-100 text-emerald-800" : "bg-slate-200 text-slate-700"}`}>{p.status}</span></td>
          <td className="px-3 py-2 text-xs text-slate-500">{p.closedAt ? `${p.closedAt} by ${p.closedBy}` : ""}</td>
          <td className="px-3 py-2 text-right">{p.status === "open" && canClose && <button className="btn-ghost !py-1" onClick={() => void act(p.id, "close")}>Close period</button>}{p.status === "closed" && superAdmin && <button className="btn-danger !py-1" onClick={() => void act(p.id, "reopen")}>Reopen</button>}</td></tr>)}
          {!rows.length && <tr><td colSpan={6} className="px-3 py-6 text-center text-slate-500">No periods yet. They appear after the first entry is posted.</td></tr>}</tbody></table></div></div>
  );
}

function Backups() {
  const [rows, setRows] = useState<Backup[]>([]); const [error, setError] = useState(""); const [busy, setBusy] = useState(""); const [checks, setChecks] = useState<{ id: number; list: Check[] } | null>(null);
  const load = useCallback(() => api<{ backups: Backup[] }>("/backups").then((r) => setRows(r.backups)).catch((e) => setError(e.message)), []);
  useEffect(() => { void load(); }, [load]);
  const create = async () => { setBusy("create"); setError(""); try { const r = await api<{ id: number; checks: Check[] }>("/backups", { body: {} }); setChecks({ id: r.id, list: r.checks }); await load(); } catch (e) { setError(e instanceof Error ? e.message : "Failed"); } finally { setBusy(""); } };
  const verify = async (id: number) => { setBusy(`v${id}`); setError(""); try { const r = await api<{ checks: Check[] }>(`/backups/${id}/verify`, { body: {} }); setChecks({ id, list: r.checks }); await load(); } catch (e) { setError(e instanceof Error ? e.message : "Failed"); } finally { setBusy(""); } };
  return (
    <div className="space-y-4"><ErrorBox msg={error} />
      <div className="card p-4"><div className="flex flex-wrap items-center justify-between gap-2"><div><h2 className="font-semibold text-navy-900">Database backups</h2>
        <p className="text-sm text-slate-600">A backup is a complete copy of your books, saved privately in your R2 storage and checked straight away. Take one before closing a year and regularly.</p></div>
        <button className="btn-primary" disabled={busy === "create"} onClick={() => void create()}>{busy === "create" ? "Backing up…" : "Create backup now"}</button></div></div>
      {checks && <div className="card p-4"><h3 className="font-semibold text-navy-900">Verification of backup #{checks.id}</h3><ul className="mt-2 space-y-1 text-sm">{checks.list.map((c) => <li key={c.label} className={c.ok ? "text-emerald-700" : "text-red-700"}>{c.ok ? "✓" : "✗"} {c.label}{c.detail ? ` — ${c.detail}` : ""}</li>)}</ul></div>}
      <div className="card overflow-x-auto"><table className="w-full text-sm"><thead className="bg-navy-900 text-left text-xs text-white"><tr><th className="px-3 py-2">#</th><th className="px-3 py-2">Created</th><th className="px-3 py-2">By</th><th className="px-3 py-2">Size</th><th className="px-3 py-2">Entries</th><th className="px-3 py-2">Verified</th><th className="px-3 py-2">Checksum (SHA-256)</th><th className="px-3 py-2" /></tr></thead>
        <tbody>{rows.map((b) => <tr key={b.id} className="border-b border-slate-100"><td className="px-3 py-2">{b.id}</td><td className="whitespace-nowrap px-3 py-2">{b.createdAt}</td><td className="px-3 py-2">{b.createdBy}</td><td className="px-3 py-2">{kb(b.size)}</td><td className="px-3 py-2">{b.rowCounts.journal_entries ?? 0}</td>
          <td className="px-3 py-2">{b.verifiedAt ? <span className="text-emerald-700">✓ {b.verifiedAt}</span> : <span className="text-amber-700">Not verified</span>}</td><td className="px-3 py-2 font-mono text-xs" title={b.sha256}>{b.sha256.slice(0, 16)}…</td>
          <td className="whitespace-nowrap px-3 py-2 text-right"><button className="btn-ghost !py-1" disabled={busy === `v${b.id}`} onClick={() => void verify(b.id)}>Verify</button> <a className="btn-ghost !py-1" href={`/api/backups/${b.id}/download`}>Download</a></td></tr>)}
          {!rows.length && <tr><td colSpan={8} className="px-3 py-6 text-center text-slate-500">No backups yet.</td></tr>}</tbody></table></div>
      <div className="card p-4 text-sm text-slate-700"><h3 className="font-semibold text-navy-900">How to restore</h3>
        <p className="mt-1">Restoring replaces the books of a database, so it is deliberately <b>not</b> a button in this app. Download the backup, then follow “Recovery” in the README: you restore into a new, empty database using <code>node scripts/restore.mjs</code>, check it, and only then point the app at it. Attachment files (PDF/images) stay in R2 and are never deleted by the app; each backup checks they are all still there.</p></div>
    </div>
  );
}
