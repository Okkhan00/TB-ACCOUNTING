import { useEffect, useState, type FormEvent } from "react";
import { parsePKR, formatPKR, type PartyType } from "@tabeer/core";
import { api, ApiError } from "../api";
import { ErrorBox, Modal, today } from "./ui";

interface Acc { id: number; code: string; name: string }
interface Lookups { cashBank: Acc[]; revenue: Acc[]; expense: Acc[] }
type Kind = "charge" | "receive" | "pay";

const KINDS: Record<PartyType, { kind: Kind; label: string }[]> = {
  agent: [{ kind: "charge", label: "Sale / charge to agent" }, { kind: "receive", label: "Payment received from agent" }, { kind: "pay", label: "Payment / refund to agent" }],
  customer: [{ kind: "charge", label: "Sale to customer" }, { kind: "receive", label: "Payment received from customer" }, { kind: "pay", label: "Refund to customer" }],
  supplier: [{ kind: "charge", label: "Purchase / bill from supplier" }, { kind: "pay", label: "Payment made to supplier" }, { kind: "receive", label: "Refund received from supplier" }],
};
const newKey = () => crypto.randomUUID().replace(/-/g, "");

export function TransactionForm({ type, partyId, partyName, onClose, onDone, initialKind }: { type: PartyType; partyId: number; partyName: string; onClose: () => void; onDone: () => void; initialKind?: Kind }) {
  const [lk, setLk] = useState<Lookups | null>(null);
  const [kind, setKind] = useState<Kind>(initialKind ?? KINDS[type][0].kind);
  const [date, setDate] = useState(today());
  const [amount, setAmount] = useState("");
  const [accountId, setAccountId] = useState("");
  const [method, setMethod] = useState("cash");
  const [description, setDescription] = useState("");
  const [reference, setReference] = useState("");
  const [notes, setNotes] = useState("");
  const [error, setError] = useState(""); const [busy, setBusy] = useState(false);
  const [over, setOver] = useState<string | null>(null);
  const [key] = useState(newKey);

  useEffect(() => { api<Lookups>("/lookups").then(setLk).catch((e) => setError(e.message)); }, []);
  useEffect(() => { setAccountId(""); }, [kind]);

  const moneyAccounts = kind === "charge" ? (type === "supplier" ? lk?.expense : lk?.revenue) : lk?.cashBank;
  const accountLabel = kind === "charge" ? (type === "supplier" ? "Expense / cost account" : "Revenue account") : "Cash / bank account";

  const submit = async (e: FormEvent, override = false) => {
    e.preventDefault(); setError("");
    let paisa: number;
    try { paisa = parsePKR(amount); } catch { return setError("Enter the amount like 1250 or 1,250.50"); }
    if (paisa <= 0) return setError("Amount must be greater than zero");
    setBusy(true);
    try {
      await api(`/${type}s/${partyId}/transactions`, { body: {
        kind, date, amount: paisa, accountId: Number(accountId), description: description || undefined, referenceNo: reference || null,
        paymentMethod: kind === "charge" ? null : method, notes: notes || null, overrideCreditLimit: override || undefined, idempotencyKey: key,
      } });
      onDone();
    } catch (err) {
      if (err instanceof ApiError && err.status === 409 && /credit limit/i.test(err.message)) setOver("This sale would exceed the agent's credit limit. Post it anyway?");
      else setError(err instanceof Error ? err.message : "Failed");
    } finally { setBusy(false); }
  };

  return (
    <Modal title={`New transaction — ${partyName}`} onClose={onClose}>
      <form onSubmit={(e) => void submit(e)} className="space-y-3">
        <ErrorBox msg={error} />
        {over && (
          <div className="rounded-md border border-amber-300 bg-amber-50 p-3 text-sm text-amber-900">{over}
            <div className="mt-2 flex gap-2"><button type="button" className="btn-primary !py-1" disabled={busy} onClick={(e) => void submit(e, true)}>Post anyway</button><button type="button" className="btn-ghost !py-1" onClick={() => setOver(null)}>Cancel</button></div></div>
        )}
        <div><label className="label" htmlFor="tk">Transaction type</label>
          <select id="tk" className="input" value={kind} onChange={(e) => setKind(e.target.value as Kind)}>{KINDS[type].map((k) => <option key={k.kind} value={k.kind}>{k.label}</option>)}</select></div>
        <div className="grid grid-cols-2 gap-3">
          <div><label className="label" htmlFor="td">Date</label><input id="td" type="date" required className="input" value={date} onChange={(e) => setDate(e.target.value)} /></div>
          <div><label className="label" htmlFor="ta">Amount (PKR)</label><input id="ta" required inputMode="decimal" className="input text-right" placeholder="0.00" value={amount} onChange={(e) => setAmount(e.target.value)} /></div>
        </div>
        <div><label className="label" htmlFor="tac">{accountLabel}</label>
          <select id="tac" required className="input" value={accountId} onChange={(e) => setAccountId(e.target.value)}><option value="">Select…</option>{moneyAccounts?.map((a) => <option key={a.id} value={a.id}>{a.code} {a.name}</option>)}</select></div>
        {kind !== "charge" && (
          <div><label className="label" htmlFor="tm">Payment method</label>
            <select id="tm" className="input" value={method} onChange={(e) => setMethod(e.target.value)}><option value="cash">Cash</option><option value="bank_transfer">Bank transfer</option><option value="online">Online payment</option><option value="other">Other</option></select></div>
        )}
        <div><label className="label" htmlFor="tde">Description (optional)</label><input id="tde" className="input" maxLength={300} value={description} onChange={(e) => setDescription(e.target.value)} placeholder="e.g. Ticket LHE-JED, PNR ABC123" /></div>
        <div className="grid grid-cols-2 gap-3">
          <div><label className="label" htmlFor="tr">Reference no.</label><input id="tr" className="input" maxLength={60} value={reference} onChange={(e) => setReference(e.target.value)} /></div>
          <div><label className="label" htmlFor="tn">Notes</label><input id="tn" className="input" maxLength={1000} value={notes} onChange={(e) => setNotes(e.target.value)} /></div>
        </div>
        {amount && !Number.isNaN(Number(amount.replace(/,/g, ""))) && <p className="text-xs text-slate-500">You are posting PKR {(() => { try { return formatPKR(parsePKR(amount)); } catch { return "—"; } })()}</p>}
        <div className="flex justify-end gap-2"><button type="button" className="btn-ghost" onClick={onClose}>Cancel</button><button className="btn-primary" disabled={busy || !lk}>{busy ? "Posting…" : "Post transaction"}</button></div>
      </form>
    </Modal>
  );
}
