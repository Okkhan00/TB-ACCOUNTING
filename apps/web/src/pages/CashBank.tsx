import { useCallback, useEffect, useState, type FormEvent } from "react";
import { parsePKR, formatPKR } from "@tabeer/core";
import { api } from "../api";
import { useAuth } from "../auth";
import { Amount, ErrorBox, Modal, Tabs, today } from "../components/ui";
import { LedgerGrid } from "../components/LedgerGrid";

interface Acc { accountId: number; code: string; name: string; subtype: string; isActive: number; balance: number; bankName: string | null; accountNumber: string | null; kind: string }
interface Tr { id: number; entryNo: string; date: string; kind: string; description: string; amount: number; status: string; fromName: string; toName: string }
interface RLine { lineId: number; date: string; entryNo: string; description: string; status: string; debit: number; credit: number }
interface Rec { account: { id: number; name: string }; reconciledBalance: number; unreconciled: RLine[]; history: { id: number; statementDate: string; statementBalance: number; createdAt: string; by: string; lineCount: number; isLatest: number }[] }
type Tab = "accounts" | "book" | "transfers" | "reconcile";
const KIND: Record<string, string> = { deposit: "Deposit", withdrawal: "Withdrawal", transfer: "Transfer" };

export function CashBank() {
  const { can } = useAuth();
  const manage = can("cashbank.manage");
  const [tab, setTab] = useState<Tab>("accounts");
  const [accs, setAccs] = useState<Acc[]>([]); const [trs, setTrs] = useState<Tr[]>([]); const [sel, setSel] = useState<number | null>(null);
  const [error, setError] = useState(""); const [newAcc, setNewAcc] = useState(false); const [xfer, setXfer] = useState(false); const [tick, setTick] = useState(0);

  const load = useCallback(async () => {
    try {
      const a = (await api<{ accounts: Acc[] }>("/cash-bank")).accounts; setAccs(a); setSel((s) => s ?? a.find((x) => x.isActive)?.accountId ?? null);
      setTrs((await api<{ transfers: Tr[] }>("/cash-bank/transfers")).transfers); setError("");
    } catch (e) { setError(e instanceof Error ? e.message : "Failed"); }
  }, []);
  useEffect(() => { void load(); }, [load, tick]);

  const active = accs.filter((a) => a.isActive);
  const total = active.reduce((s, a) => s + a.balance, 0);
  const cur = accs.find((a) => a.accountId === sel);
  const picker = (
    <div className="mt-4 max-w-sm"><label className="label" htmlFor="cbs">Account</label>
      <select id="cbs" className="input" value={sel ?? ""} onChange={(e) => setSel(Number(e.target.value))}>{active.map((a) => <option key={a.accountId} value={a.accountId}>{a.name}</option>)}</select></div>
  );
  return (
    <div>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h1 className="text-xl font-semibold text-navy-900">Cash &amp; Bank</h1>
        {manage && <div className="flex gap-2"><button className="btn-primary" onClick={() => setXfer(true)}>Deposit / Withdraw / Transfer</button><button className="btn-ghost" onClick={() => setNewAcc(true)}>+ New account</button></div>}
      </div>
      <div className="mt-3"><Tabs value={tab} onChange={setTab} items={[["accounts", "Accounts"], ["book", "Cashbook / Bankbook"], ["transfers", "Transfers"], ["reconcile", "Reconciliation"]]} /></div>
      <ErrorBox msg={error} />

      {tab === "accounts" && (
        <div className="mt-4">
          <div className="card mb-4 p-4"><div className="label">Total cash &amp; bank</div><div className="text-2xl font-semibold text-navy-900"><Amount v={total} /></div></div>
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
            {accs.map((a) => (
              <div key={a.accountId} className={`card p-4 ${a.isActive ? "" : "opacity-60"}`}>
                <div className="flex items-start justify-between"><div><div className="font-semibold text-navy-900">{a.name}</div><div className="text-xs text-slate-500">{a.code} · {a.kind}{a.bankName ? ` · ${a.bankName}` : ""}{a.accountNumber ? ` · ${a.accountNumber}` : ""}</div></div>{!a.isActive && <span className="text-xs text-slate-500">Inactive</span>}</div>
                <div className="mt-3 text-xl font-semibold"><Amount v={a.balance} /></div>
                <div className="mt-3 flex gap-2"><button className="btn-ghost !py-1" onClick={() => { setSel(a.accountId); setTab("book"); }}>Book</button>
                  {manage && <button className="btn-ghost !py-1" onClick={async () => { try { await api(`/cash-bank/${a.accountId}`, { method: "PATCH", body: { isActive: !a.isActive } }); setTick((t) => t + 1); } catch (e) { setError(e instanceof Error ? e.message : "Failed"); } }}>{a.isActive ? "Deactivate" : "Activate"}</button>}</div>
              </div>
            ))}
          </div>
        </div>
      )}

      {tab === "book" && sel && <>{picker}<div className="mt-4"><LedgerGrid key={`${sel}-${tick}`} type="account" id={sel} refreshKey={tick} /></div></>}

      {tab === "transfers" && (
        <div className="card mt-4 overflow-x-auto"><table className="w-full text-sm">
          <thead className="bg-navy-900 text-left text-xs text-white"><tr><th className="px-3 py-2">Date</th><th className="px-3 py-2">No.</th><th className="px-3 py-2">Type</th><th className="px-3 py-2">From</th><th className="px-3 py-2">To</th><th className="px-3 py-2">Note</th><th className="px-3 py-2 text-right">Amount</th><th className="px-3 py-2">Status</th></tr></thead>
          <tbody>{trs.map((t) => <tr key={t.id} className={`border-b border-slate-100 ${t.status === "reversed" ? "text-slate-400 line-through" : ""}`}><td className="px-3 py-2 whitespace-nowrap">{t.date}</td><td className="px-3 py-2">{t.entryNo}</td><td className="px-3 py-2">{KIND[t.kind] ?? t.kind}</td><td className="px-3 py-2">{t.fromName}</td><td className="px-3 py-2">{t.toName}</td><td className="px-3 py-2">{t.description}</td><td className="px-3 py-2 text-right"><Amount v={t.amount} /></td><td className="px-3 py-2 capitalize">{t.status}</td></tr>)}
            {!trs.length && <tr><td colSpan={8} className="px-3 py-8 text-center text-slate-500">No transfers yet.</td></tr>}</tbody>
        </table></div>
      )}

      {tab === "reconcile" && sel && cur?.kind !== "cash" && <>{picker}<Reconcile accountId={sel} manage={manage} onChange={() => setTick((t) => t + 1)} /></>}
      {tab === "reconcile" && sel && cur?.kind === "cash" && <>{picker}<p className="mt-4 text-sm text-slate-600">Reconciliation is for bank and wallet accounts. Choose one above.</p></>}

      {newAcc && <NewAccount onClose={() => setNewAcc(false)} onDone={() => { setNewAcc(false); setTick((t) => t + 1); }} />}
      {xfer && <Transfer accs={active} onClose={() => setXfer(false)} onDone={() => { setXfer(false); setTick((t) => t + 1); }} />}
    </div>
  );
}

function NewAccount({ onClose, onDone }: { onClose: () => void; onDone: () => void }) {
  const [kind, setKind] = useState("bank"); const [name, setName] = useState(""); const [bank, setBank] = useState(""); const [num, setNum] = useState("");
  const [open, setOpen] = useState(""); const [date, setDate] = useState(today()); const [error, setError] = useState(""); const [busy, setBusy] = useState(false);
  const submit = async (e: FormEvent) => {
    e.preventDefault(); setError(""); let ob = 0;
    if (open) { try { ob = parsePKR(open); } catch { return setError("Enter the opening balance like 50000 or 50,000.00"); } if (ob < 0) return setError("Opening balance cannot be negative"); }
    setBusy(true);
    try { await api("/cash-bank", { body: { kind, name, bankName: bank || undefined, accountNumber: num || undefined, openingBalance: ob, openingDate: date } }); onDone(); }
    catch (err) { setError(err instanceof Error ? err.message : "Failed"); } finally { setBusy(false); }
  };
  return (
    <Modal title="New cash / bank account" onClose={onClose}>
      <form onSubmit={(e) => void submit(e)} className="space-y-3"><ErrorBox msg={error} />
        <div className="grid grid-cols-2 gap-3">
          <div><label className="label" htmlFor="nak">Type</label><select id="nak" className="input" value={kind} onChange={(e) => setKind(e.target.value)}><option value="cash">Cash box</option><option value="bank">Bank account</option><option value="wallet">Mobile wallet</option></select></div>
          <div><label className="label" htmlFor="nan">Name</label><input id="nan" required minLength={2} className="input" value={name} onChange={(e) => setName(e.target.value)} /></div>
        </div>
        {kind !== "cash" && <div className="grid grid-cols-2 gap-3"><div><label className="label" htmlFor="nab">Bank / provider</label><input id="nab" className="input" value={bank} onChange={(e) => setBank(e.target.value)} /></div><div><label className="label" htmlFor="nanum">Account no.</label><input id="nanum" className="input" value={num} onChange={(e) => setNum(e.target.value)} /></div></div>}
        <div className="grid grid-cols-2 gap-3"><div><label className="label" htmlFor="nao">Opening balance (PKR)</label><input id="nao" inputMode="decimal" className="input text-right" placeholder="0.00" value={open} onChange={(e) => setOpen(e.target.value)} /></div><div><label className="label" htmlFor="nad">As of</label><input id="nad" type="date" className="input" value={date} onChange={(e) => setDate(e.target.value)} /></div></div>
        <div className="flex justify-end gap-2"><button type="button" className="btn-ghost" onClick={onClose}>Cancel</button><button className="btn-primary" disabled={busy}>{busy ? "Saving…" : "Create account"}</button></div>
      </form>
    </Modal>
  );
}

function Transfer({ accs, onClose, onDone }: { accs: Acc[]; onClose: () => void; onDone: () => void }) {
  const [from, setFrom] = useState(""); const [to, setTo] = useState(""); const [amount, setAmount] = useState(""); const [date, setDate] = useState(today());
  const [desc, setDesc] = useState(""); const [error, setError] = useState(""); const [busy, setBusy] = useState(false); const [key] = useState(() => crypto.randomUUID().replace(/-/g, ""));
  const src = accs.find((a) => a.accountId === Number(from)); const dst = accs.find((a) => a.accountId === Number(to));
  const kind = src && dst ? (src.subtype === "cash" && dst.subtype === "bank" ? "Deposit" : src.subtype === "bank" && dst.subtype === "cash" ? "Withdrawal" : "Transfer") : "";
  const submit = async (e: FormEvent) => {
    e.preventDefault(); setError(""); let p: number;
    try { p = parsePKR(amount); } catch { return setError("Enter the amount like 1250 or 1,250.50"); }
    if (p <= 0) return setError("Amount must be greater than zero");
    setBusy(true);
    try { await api("/cash-bank/transfer", { body: { fromAccountId: Number(from), toAccountId: Number(to), amount: p, date, description: desc || undefined, idempotencyKey: key } }); onDone(); }
    catch (err) { setError(err instanceof Error ? err.message : "Failed"); } finally { setBusy(false); }
  };
  return (
    <Modal title="Move money between accounts" onClose={onClose}>
      <form onSubmit={(e) => void submit(e)} className="space-y-3"><ErrorBox msg={error} />
        <div><label className="label" htmlFor="tf">From</label><select id="tf" required className="input" value={from} onChange={(e) => setFrom(e.target.value)}><option value="">Select…</option>{accs.map((a) => <option key={a.accountId} value={a.accountId}>{a.name} — {formatPKR(a.balance)}</option>)}</select></div>
        <div><label className="label" htmlFor="tt">To</label><select id="tt" required className="input" value={to} onChange={(e) => setTo(e.target.value)}><option value="">Select…</option>{accs.filter((a) => String(a.accountId) !== from).map((a) => <option key={a.accountId} value={a.accountId}>{a.name}</option>)}</select></div>
        {kind && <p className="text-xs text-slate-600">This will be recorded as a <b>{kind}</b>.</p>}
        <div className="grid grid-cols-2 gap-3"><div><label className="label" htmlFor="tam">Amount (PKR)</label><input id="tam" required inputMode="decimal" className="input text-right" value={amount} onChange={(e) => setAmount(e.target.value)} /></div><div><label className="label" htmlFor="tdt">Date</label><input id="tdt" type="date" required className="input" value={date} onChange={(e) => setDate(e.target.value)} /></div></div>
        <div><label className="label" htmlFor="tdd">Note</label><input id="tdd" className="input" value={desc} onChange={(e) => setDesc(e.target.value)} /></div>
        <div className="flex justify-end gap-2"><button type="button" className="btn-ghost" onClick={onClose}>Cancel</button><button className="btn-primary" disabled={busy}>{busy ? "Posting…" : "Post"}</button></div>
      </form>
    </Modal>
  );
}

function Reconcile({ accountId, manage, onChange }: { accountId: number; manage: boolean; onChange: () => void }) {
  const [d, setD] = useState<Rec | null>(null); const [stDate, setStDate] = useState(today()); const [stBal, setStBal] = useState("");
  const [ticked, setTicked] = useState<Set<number>>(new Set()); const [error, setError] = useState(""); const [msg, setMsg] = useState("");
  const load = useCallback(async () => {
    try { setD(await api<Rec>(`/cash-bank/${accountId}/reconciliation?asOf=${stDate}`)); setError(""); } catch (e) { setError(e instanceof Error ? e.message : "Failed"); }
  }, [accountId, stDate]);
  useEffect(() => { setTicked(new Set()); void load(); }, [load]);

  let bal: number | null = null; try { bal = stBal ? parsePKR(stBal) : null; } catch { bal = null; }
  const tickedNet = (d?.unreconciled ?? []).filter((l) => ticked.has(l.lineId)).reduce((s, l) => s + l.debit - l.credit, 0);
  const diff = bal === null || !d ? null : bal - (d.reconciledBalance + tickedNet);
  const toggle = (id: number) => setTicked((s) => { const n = new Set(s); n.has(id) ? n.delete(id) : n.add(id); return n; });
  const save = async () => {
    setError(""); setMsg("");
    try { await api(`/cash-bank/${accountId}/reconcile`, { body: { statementDate: stDate, statementBalance: bal, lineIds: [...ticked] } }); setMsg("Reconciliation saved."); setStBal(""); await load(); onChange(); }
    catch (e) { setError(e instanceof Error ? e.message : "Failed"); }
  };
  const undo = async (id: number) => {
    try { await api(`/cash-bank/reconciliations/${id}`, { method: "DELETE" }); await load(); } catch (e) { setError(e instanceof Error ? e.message : "Failed"); }
  };
  if (!d) return <ErrorBox msg={error} />;
  return (
    <div className="mt-4 space-y-4">
      <ErrorBox msg={error} />{msg && <div className="rounded-md bg-emerald-50 px-3 py-2 text-sm text-emerald-800">{msg}</div>}
      <div className="card p-4">
        <div className="grid gap-3 sm:grid-cols-3">
          <div><label className="label" htmlFor="rsd">Statement date</label><input id="rsd" type="date" className="input" value={stDate} onChange={(e) => setStDate(e.target.value)} /></div>
          <div><label className="label" htmlFor="rsb">Statement closing balance</label><input id="rsb" inputMode="decimal" className="input text-right" value={stBal} onChange={(e) => setStBal(e.target.value)} /></div>
          <div><div className="label">Difference</div><div className={`text-lg font-semibold ${diff === 0 ? "text-emerald-700" : "text-amber-700"}`}>{diff === null ? "—" : formatPKR(diff)}</div></div>
        </div>
        <p className="mt-2 text-xs text-slate-500">Already reconciled: {formatPKR(d.reconciledBalance)}. Tick the items that appear on your statement until the difference is zero.</p>
      </div>
      <div className="card overflow-x-auto"><table className="w-full text-sm">
        <thead className="bg-navy-900 text-left text-xs text-white"><tr><th className="px-3 py-2 w-8" /><th className="px-3 py-2">Date</th><th className="px-3 py-2">Entry</th><th className="px-3 py-2">Description</th><th className="px-3 py-2 text-right">In</th><th className="px-3 py-2 text-right">Out</th></tr></thead>
        <tbody>{d.unreconciled.map((l) => <tr key={l.lineId} className="border-b border-slate-100"><td className="px-3 py-2"><input type="checkbox" aria-label={`Tick ${l.entryNo}`} checked={ticked.has(l.lineId)} disabled={!manage} onChange={() => toggle(l.lineId)} /></td><td className="px-3 py-2 whitespace-nowrap">{l.date}</td><td className="px-3 py-2">{l.entryNo}</td><td className="px-3 py-2">{l.description}</td><td className="px-3 py-2 text-right">{l.debit ? <Amount v={l.debit} /> : ""}</td><td className="px-3 py-2 text-right">{l.credit ? <Amount v={l.credit} /> : ""}</td></tr>)}
          {!d.unreconciled.length && <tr><td colSpan={6} className="px-3 py-6 text-center text-slate-500">Everything up to this date is reconciled.</td></tr>}</tbody>
      </table></div>
      {manage && <div className="flex justify-end"><button className="btn-primary" disabled={diff !== 0 || !ticked.size} onClick={() => void save()}>Save reconciliation</button></div>}
      <h2 className="font-semibold text-navy-900">History</h2>
      <div className="card overflow-x-auto"><table className="w-full text-sm"><thead className="bg-slate-50 text-left text-xs"><tr><th className="px-3 py-2">Statement date</th><th className="px-3 py-2 text-right">Balance</th><th className="px-3 py-2">Items</th><th className="px-3 py-2">By</th><th className="px-3 py-2" /></tr></thead>
        <tbody>{d.history.map((h) => <tr key={h.id} className="border-b border-slate-100"><td className="px-3 py-2">{h.statementDate}</td><td className="px-3 py-2 text-right"><Amount v={h.statementBalance} /></td><td className="px-3 py-2">{h.lineCount}</td><td className="px-3 py-2">{h.by}</td><td className="px-3 py-2 text-right">{manage && h.isLatest ? <button className="btn-danger !py-1" onClick={() => void undo(h.id)}>Undo</button> : null}</td></tr>)}
          {!d.history.length && <tr><td colSpan={5} className="px-3 py-4 text-center text-slate-500">No reconciliations yet.</td></tr>}</tbody></table></div>
    </div>
  );
}
