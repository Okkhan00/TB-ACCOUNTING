import { useCallback, useEffect, useState, type FormEvent } from "react";
import { accountBalance, type AccountType } from "@tabeer/core";
import { api } from "../api";
import { useAuth } from "../auth";
import { Amount, ErrorBox, Modal, Tabs, today } from "../components/ui";
import { LedgerGrid } from "../components/LedgerGrid";

interface Acc { id: number; code: string; name: string; type: AccountType; subtype: string; isControl: number; isSystem: number; isActive: number; debit: number; credit: number }
interface TB { rows: { id: number; code: string; name: string; type: string; balanceDebit: number; balanceCredit: number }[]; totalDebit: number; totalCredit: number; balanced: boolean }

const TYPE_LABEL: Record<string, string> = { asset: "Assets", liability: "Liabilities", equity: "Equity", revenue: "Revenue", expense: "Expenses" };

export function Accounts() {
  const { can } = useAuth();
  const [tab, setTab] = useState<"coa" | "tb">("coa");
  const [accounts, setAccounts] = useState<Acc[]>([]);
  const [error, setError] = useState("");
  const [ledgerFor, setLedgerFor] = useState<Acc | null>(null);
  const [form, setForm] = useState({ code: "", name: "", subtype: "expense" });
  const [adding, setAdding] = useState(false);

  const load = useCallback(async () => {
    try { setAccounts((await api<{ accounts: Acc[] }>("/accounts")).accounts); } catch (e) { setError(e instanceof Error ? e.message : "Failed"); }
  }, []);
  useEffect(() => { void load(); }, [load]);

  const add = async (e: FormEvent) => {
    e.preventDefault(); setError("");
    try { await api("/accounts", { body: form }); setForm({ code: "", name: "", subtype: "expense" }); setAdding(false); await load(); }
    catch (err) { setError(err instanceof Error ? err.message : "Failed"); }
  };
  const toggle = async (a: Acc) => {
    setError("");
    try { await api(`/accounts/${a.id}`, { method: "PATCH", body: { isActive: !a.isActive } }); await load(); }
    catch (err) { setError(err instanceof Error ? err.message : "Failed"); }
  };

  return (
    <div>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h1 className="text-xl font-semibold text-navy-900">Chart of Accounts</h1>
        {can("coa.manage") && tab === "coa" && <button className="btn-primary" onClick={() => setAdding(true)}>Add account</button>}
      </div>
      <ErrorBox msg={error} />
      <div className="mt-3"><Tabs value={tab} onChange={setTab} items={[["coa", "Accounts"], ["tb", "Trial Balance"]]} /></div>

      {tab === "coa" && (
        <div className="card mt-4 overflow-x-auto">
          <table className="w-full min-w-[720px] border-collapse">
            <thead><tr><th className="th">Code</th><th className="th">Account</th><th className="th">Type</th><th className="th text-right">Balance</th><th className="th">Status</th><th className="th" /></tr></thead>
            <tbody>
              {accounts.map((a) => {
                const b = accountBalance(a.type, a.debit, a.credit);
                const normal = a.type === "asset" || a.type === "expense" ? "Dr" : "Cr";
                const side = b >= 0 ? normal : normal === "Dr" ? "Cr" : "Dr";
                return (
                  <tr key={a.id} className={a.isActive ? "" : "text-slate-400"}>
                    <td className="td num">{a.code}</td>
                    <td className="td"><button className="text-left text-royal-700 hover:underline" onClick={() => setLedgerFor(a)}>{a.name}</button>
                      {a.isControl ? <span className="ml-2 rounded bg-royal-100 px-1.5 py-0.5 text-[10px] font-semibold text-royal-700">CONTROL</span> : null}</td>
                    <td className="td">{TYPE_LABEL[a.type]}</td>
                    <td className="td text-right"><Amount v={Math.abs(b)} side={b === 0 ? undefined : (side as "Dr" | "Cr")} /></td>
                    <td className="td">{a.isActive ? "Active" : "Inactive"}</td>
                    <td className="td text-right">{can("coa.manage") && !a.isSystem && <button className="btn-ghost !py-1" onClick={() => void toggle(a)}>{a.isActive ? "Deactivate" : "Activate"}</button>}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
      {tab === "tb" && <TrialBalance />}

      {adding && (
        <Modal title="Add account" onClose={() => setAdding(false)}>
          <form onSubmit={add} className="space-y-3">
            <div><label className="label" htmlFor="ac">Code (4-6 digits)</label><input id="ac" className="input" required pattern="\d{4,6}" value={form.code} onChange={(e) => setForm({ ...form, code: e.target.value })} /></div>
            <div><label className="label" htmlFor="an">Name</label><input id="an" className="input" required value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} /></div>
            <div><label className="label" htmlFor="as">Category</label>
              <select id="as" className="input" value={form.subtype} onChange={(e) => setForm({ ...form, subtype: e.target.value })}>
                <option value="other_asset">Other asset</option><option value="other_liability">Other liability</option><option value="capital">Equity</option>
                <option value="revenue">Revenue</option><option value="expense">Expense</option>
              </select></div>
            <div className="flex justify-end gap-2"><button type="button" className="btn-ghost" onClick={() => setAdding(false)}>Cancel</button><button className="btn-primary">Save</button></div>
          </form>
        </Modal>
      )}
      {ledgerFor && <Modal title={`General Ledger — ${ledgerFor.code} ${ledgerFor.name}`} onClose={() => setLedgerFor(null)} full><LedgerGrid type="account" id={ledgerFor.id} /></Modal>}
    </div>
  );
}

function TrialBalance() {
  const [to, setTo] = useState(today()); const [from, setFrom] = useState("");
  const [tb, setTb] = useState<TB | null>(null); const [error, setError] = useState("");
  useEffect(() => {
    const q = new URLSearchParams({ to }); if (from) q.set("from", from);
    api<TB>(`/trial-balance?${q}`).then(setTb).catch((e) => setError(e.message));
  }, [from, to]);
  return (
    <div className="mt-4">
      <ErrorBox msg={error} />
      <div className="mb-3 flex flex-wrap gap-3">
        <div><label className="label" htmlFor="tf">From (optional)</label><input id="tf" type="date" className="input" value={from} onChange={(e) => setFrom(e.target.value)} /></div>
        <div><label className="label" htmlFor="tt">As of</label><input id="tt" type="date" className="input" value={to} onChange={(e) => setTo(e.target.value)} /></div>
      </div>
      {tb && (
        <div className="card overflow-x-auto">
          <table className="w-full min-w-[560px] border-collapse">
            <thead><tr><th className="th">Code</th><th className="th">Account</th><th className="th text-right">Debit</th><th className="th text-right">Credit</th></tr></thead>
            <tbody>
              {tb.rows.map((r) => (
                <tr key={r.id}><td className="td num">{r.code}</td><td className="td">{r.name}</td>
                  <td className="td text-right">{r.balanceDebit ? <Amount v={r.balanceDebit} /> : ""}</td><td className="td text-right">{r.balanceCredit ? <Amount v={r.balanceCredit} /> : ""}</td></tr>
              ))}
              <tr className="bg-slate-50 font-semibold"><td className="td" colSpan={2}>Total {tb.balanced ? <span className="ml-2 text-emerald-700">✓ balanced</span> : <span className="ml-2 text-red-700">OUT OF BALANCE</span>}</td>
                <td className="td text-right"><Amount v={tb.totalDebit} /></td><td className="td text-right"><Amount v={tb.totalCredit} /></td></tr>
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
