import { useCallback, useEffect, useState, type FormEvent } from "react";
import { accountBalance, type AccountType } from "@tabeer/core";
import { api } from "../api";
import { useAuth } from "../auth";
import { Amount, ErrorBox, Modal, Tabs, today } from "../components/ui";

interface Acc { id: number; code: string; name: string; type: AccountType; subtype: string; isControl: number; isSystem: number; isActive: number; debit: number; credit: number }
interface LRow { lineId: number; entryNo: string; date: string; description: string; kind: string; referenceNo: string | null; paymentMethod: string | null; status: string; debit: number; credit: number; balance: number; side: "Dr" | "Cr"; memo: string | null }
interface Ledger { account: { code: string; name: string }; opening: { amount: number; side: "Dr" | "Cr" }; rows: LRow[]; totalDebit: number; totalCredit: number; closing: { amount: number; side: "Dr" | "Cr" } }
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
      {ledgerFor && <LedgerModal acc={ledgerFor} onClose={() => setLedgerFor(null)} />}
    </div>
  );
}

function LedgerModal({ acc, onClose }: { acc: Acc; onClose: () => void }) {
  const [from, setFrom] = useState(""); const [to, setTo] = useState("");
  const [data, setData] = useState<Ledger | null>(null); const [error, setError] = useState("");
  useEffect(() => {
    const q = new URLSearchParams(); if (from) q.set("from", from); if (to) q.set("to", to);
    api<Ledger>(`/accounts/${acc.id}/ledger?${q}`).then(setData).catch((e) => setError(e.message));
  }, [acc.id, from, to]);
  return (
    <Modal title={`General Ledger — ${acc.code} ${acc.name}`} onClose={onClose} wide>
      <ErrorBox msg={error} />
      <div className="mb-3 flex flex-wrap gap-3">
        <div><label className="label" htmlFor="lf">From</label><input id="lf" type="date" className="input" value={from} onChange={(e) => setFrom(e.target.value)} /></div>
        <div><label className="label" htmlFor="lt">To</label><input id="lt" type="date" className="input" value={to} onChange={(e) => setTo(e.target.value)} /></div>
      </div>
      {data && (
        <div className="max-h-[55vh] overflow-auto rounded border border-slate-200">
          <table className="w-full min-w-[760px] border-collapse">
            <thead><tr><th className="th">Date</th><th className="th">Entry</th><th className="th">Description</th><th className="th text-right">Debit</th><th className="th text-right">Credit</th><th className="th text-right">Balance</th></tr></thead>
            <tbody>
              <tr className="bg-slate-50 font-medium"><td className="td" colSpan={5}>Opening balance</td><td className="td text-right"><Amount v={data.opening.amount} side={data.opening.side} /></td></tr>
              {data.rows.map((r) => (
                <tr key={r.lineId} className={r.status === "reversed" ? "text-slate-400 line-through decoration-slate-300" : ""}>
                  <td className="td num">{r.date}</td><td className="td num">{r.entryNo}</td><td className="td">{r.description}</td>
                  <td className="td text-right"><Amount v={r.debit} /></td><td className="td text-right"><Amount v={r.credit} /></td>
                  <td className="td text-right"><Amount v={r.balance} side={r.side} /></td>
                </tr>
              ))}
              <tr className="bg-slate-50 font-semibold"><td className="td" colSpan={3}>Totals / closing balance</td>
                <td className="td text-right"><Amount v={data.totalDebit} /></td><td className="td text-right"><Amount v={data.totalCredit} /></td>
                <td className="td text-right"><Amount v={data.closing.amount} side={data.closing.side} /></td></tr>
            </tbody>
          </table>
        </div>
      )}
    </Modal>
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
