import { useCallback, useEffect, useState, type FormEvent } from "react";
import { parsePKR, formatPKR, METHOD_LABEL } from "@tabeer/core";
import { api } from "../api";
import { useAuth } from "../auth";
import { Amount, ErrorBox, Modal, Tabs, today } from "../components/ui";
import { invoicePdf, printInvoice, printJournalVoucher, type InvoiceDetail, type JournalDetail } from "../lib/invoice";

interface Inv { id: number; no: string; kind: "sales" | "purchase"; date: string; dueDate: string | null; partyName: string; partyType: string; total: number; paid: number; outstanding: number; status: string; payStatus: string }
interface List { items: Inv[]; count: number; total: number; outstanding: number }
interface Opt { id: number; code: string; name: string }
type Tab = "sales" | "purchase" | "journal";
const BADGE: Record<string, string> = { paid: "bg-emerald-100 text-emerald-800", partial: "bg-amber-100 text-amber-800", unpaid: "bg-slate-100 text-slate-700", void: "bg-red-100 text-red-700" };

export function Invoices() {
  const { can } = useAuth();
  const [tab, setTab] = useState<Tab>("sales");
  const [q, setQ] = useState(""); const [status, setStatus] = useState(""); const [from, setFrom] = useState(""); const [to, setTo] = useState("");
  const [list, setList] = useState<List | null>(null); const [jv, setJv] = useState<{ id: number; entryNo: string; date: string; description: string; total: number; status: string }[]>([]);
  const [error, setError] = useState(""); const [adding, setAdding] = useState(false); const [detail, setDetail] = useState<InvoiceDetail | null>(null);

  const load = useCallback(async () => {
    const p = new URLSearchParams(); if (q) p.set("q", q); if (from) p.set("from", from); if (to) p.set("to", to);
    try {
      if (tab === "journal") { p.set("kind", "general"); p.set("limit", "100"); setJv((await api<{ entries: typeof jv }>(`/journal?${p}`)).entries); }
      else { p.set("kind", tab); if (status) p.set("status", status); setList(await api<List>(`/invoices?${p}`)); }
      setError("");
    } catch (e) { setError(e instanceof Error ? e.message : "Failed"); }
  }, [tab, q, status, from, to]);
  useEffect(() => { const t = setTimeout(() => void load(), 200); return () => clearTimeout(t); }, [load]);
  useEffect(() => { setList(null); }, [tab]);

  const open = async (id: number) => { try { setDetail(await api<InvoiceDetail>(`/invoices/${id}`)); } catch (e) { setError(e instanceof Error ? e.message : "Failed"); } };
  const printJv = async (id: number) => { const j = await api<JournalDetail & { company: Record<string, string> }>(`/journal/${id}`); printJournalVoucher(j, j.company); };

  return (
    <div>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h1 className="text-xl font-semibold text-navy-900">Invoices &amp; Vouchers</h1>
        {can("invoices.create") && tab !== "journal" && <button className="btn-primary" onClick={() => setAdding(true)}>+ New {tab === "sales" ? "sales" : "purchase"} invoice</button>}
      </div>
      <div className="mt-3"><Tabs value={tab} onChange={setTab} items={[["sales", "Sales invoices"], ["purchase", "Purchase invoices"], ["journal", "Journal vouchers"]]} /></div>
      <ErrorBox msg={error} />
      <div className="mt-4 flex flex-wrap items-end gap-3">
        <div><label className="label" htmlFor="ivf">From</label><input id="ivf" type="date" className="input" value={from} onChange={(e) => setFrom(e.target.value)} /></div>
        <div><label className="label" htmlFor="ivt">To</label><input id="ivt" type="date" className="input" value={to} onChange={(e) => setTo(e.target.value)} /></div>
        {tab !== "journal" && <div><label className="label" htmlFor="ivs">Status</label><select id="ivs" className="input" value={status} onChange={(e) => setStatus(e.target.value)}><option value="">All</option><option value="unpaid">Unpaid</option><option value="partial">Partly paid</option><option value="paid">Paid</option><option value="void">Void</option></select></div>}
        <div className="min-w-48 flex-1"><label className="label" htmlFor="ivq">Search</label><input id="ivq" className="input" placeholder="Number or name" value={q} onChange={(e) => setQ(e.target.value)} /></div>
      </div>

      {tab !== "journal" && list && (
        <div className="card mt-4 overflow-x-auto"><table className="w-full text-sm">
          <thead className="bg-navy-900 text-left text-xs text-white"><tr><th className="px-3 py-2">Invoice</th><th className="px-3 py-2">Date</th><th className="px-3 py-2">{tab === "sales" ? "Customer / agent" : "Supplier"}</th><th className="px-3 py-2 text-right">Total</th><th className="px-3 py-2 text-right">Paid</th><th className="px-3 py-2 text-right">Outstanding</th><th className="px-3 py-2">Status</th><th className="px-3 py-2" /></tr></thead>
          <tbody>{list.items.map((i) => (
            <tr key={i.id} className={`border-b border-slate-100 ${i.status === "void" ? "text-slate-400" : ""}`}>
              <td className="whitespace-nowrap px-3 py-2 font-medium">{i.no}</td><td className="whitespace-nowrap px-3 py-2">{i.date}</td><td className="px-3 py-2">{i.partyName}</td>
              <td className="px-3 py-2 text-right"><Amount v={i.total} /></td><td className="px-3 py-2 text-right"><Amount v={i.paid} /></td><td className="px-3 py-2 text-right"><Amount v={i.outstanding} /></td>
              <td className="px-3 py-2"><span className={`rounded px-2 py-0.5 text-xs ${BADGE[i.payStatus]}`}>{i.payStatus}</span></td>
              <td className="px-3 py-2 text-right"><button className="btn-ghost !py-1" onClick={() => void open(i.id)}>Open</button></td>
            </tr>))}
            {!list.items.length && <tr><td colSpan={8} className="px-3 py-8 text-center text-slate-500">No invoices found.</td></tr>}</tbody>
          <tfoot><tr className="bg-slate-50 font-semibold"><td className="px-3 py-2" colSpan={3}>{list.count} invoice(s), excluding void</td><td className="px-3 py-2 text-right"><Amount v={list.total} /></td><td /><td className="px-3 py-2 text-right"><Amount v={list.outstanding} /></td><td colSpan={2} /></tr></tfoot>
        </table></div>
      )}
      {tab === "journal" && (
        <div className="card mt-4 overflow-x-auto"><table className="w-full text-sm">
          <thead className="bg-navy-900 text-left text-xs text-white"><tr><th className="px-3 py-2">Voucher</th><th className="px-3 py-2">Date</th><th className="px-3 py-2">Narration</th><th className="px-3 py-2 text-right">Amount</th><th className="px-3 py-2">Status</th><th className="px-3 py-2" /></tr></thead>
          <tbody>{jv.map((j) => <tr key={j.id} className="border-b border-slate-100"><td className="whitespace-nowrap px-3 py-2 font-medium">{j.entryNo}</td><td className="whitespace-nowrap px-3 py-2">{j.date}</td><td className="px-3 py-2">{j.description}</td><td className="px-3 py-2 text-right"><Amount v={j.total} /></td><td className="px-3 py-2 capitalize">{j.status}</td><td className="px-3 py-2 text-right"><button className="btn-ghost !py-1" onClick={() => void printJv(j.id)}>Print</button></td></tr>)}
            {!jv.length && <tr><td colSpan={6} className="px-3 py-8 text-center text-slate-500">No journal vouchers. Post one from Transactions &amp; Journal.</td></tr>}</tbody>
        </table></div>
      )}
      {adding && tab !== "journal" && <NewInvoice kind={tab} onClose={() => setAdding(false)} onDone={() => { setAdding(false); void load(); }} />}
      {detail && <Detail d={detail} canVoid={can("journal.reverse")} canPay={can(detail.invoice.kind === "sales" ? "receipts.create" : "payments.create")} onClose={() => setDetail(null)} onChanged={async () => { await load(); setDetail(await api<InvoiceDetail>(`/invoices/${detail.invoice.id}`)); }} />}
    </div>
  );
}

interface Line { description: string; quantity: string; unitPrice: string; accountId: string }
function NewInvoice({ kind, onClose, onDone }: { kind: "sales" | "purchase"; onClose: () => void; onDone: () => void }) {
  const [parties, setParties] = useState<(Opt & { type: string })[]>([]); const [accs, setAccs] = useState<Opt[]>([]);
  const [party, setParty] = useState(""); const [date, setDate] = useState(today()); const [due, setDue] = useState(""); const [notes, setNotes] = useState("");
  const [lines, setLines] = useState<Line[]>([{ description: "", quantity: "1", unitPrice: "", accountId: "" }]);
  const [error, setError] = useState(""); const [busy, setBusy] = useState(false); const [over, setOver] = useState(false); const [key] = useState(() => crypto.randomUUID().replace(/-/g, ""));
  useEffect(() => {
    (async () => {
      const lk = await api<{ revenue: Opt[]; expense: Opt[] }>("/lookups"); setAccs(kind === "sales" ? lk.revenue : lk.expense);
      const types = kind === "sales" ? ["agent", "customer"] : ["supplier"]; const all: (Opt & { type: string })[] = [];
      for (const t of types) all.push(...(await api<{ items: Opt[] }>(`/${t}s?status=active`)).items.map((x) => ({ ...x, type: t })));
      setParties(all);
    })().catch((e) => setError(e.message));
  }, [kind]);
  const set = (i: number, k: keyof Line, v: string) => setLines((l) => l.map((x, n) => (n === i ? { ...x, [k]: v } : x)));
  const amt = (l: Line) => { try { return l.unitPrice ? parsePKR(l.unitPrice) * (Number(l.quantity) || 0) : 0; } catch { return 0; } };
  const total = lines.reduce((s, l) => s + amt(l), 0);

  const submit = async (e: FormEvent, override = false) => {
    e.preventDefault(); setError("");
    const p = parties.find((x) => `${x.type}:${x.id}` === party); if (!p) return setError("Choose who this invoice is for");
    let items; try { items = lines.map((l) => ({ description: l.description, quantity: Number(l.quantity), unitPrice: parsePKR(l.unitPrice), accountId: Number(l.accountId) })); } catch { return setError("Check the prices — use numbers like 1250 or 1,250.50"); }
    if (items.some((i) => !Number.isInteger(i.quantity) || i.quantity < 1)) return setError("Quantity must be a whole number, at least 1");
    setBusy(true);
    try { await api("/invoices", { body: { kind, partyType: p.type, partyId: p.id, date, dueDate: due || null, items, notes: notes || null, overrideCreditLimit: override || undefined, idempotencyKey: key } }); onDone(); }
    catch (err) { const m = err instanceof Error ? err.message : "Failed"; if (/credit limit/i.test(m)) setOver(true); else setError(m); } finally { setBusy(false); }
  };
  return (
    <Modal title={kind === "sales" ? "New sales invoice" : "New purchase invoice"} onClose={onClose} wide>
      <form onSubmit={(e) => void submit(e)} className="space-y-3"><ErrorBox msg={error} />
        {over && <div className="rounded-md border border-amber-300 bg-amber-50 p-3 text-sm text-amber-900">This invoice would exceed the agent's credit limit. Post it anyway?
          <div className="mt-2 flex gap-2"><button type="button" className="btn-primary !py-1" disabled={busy} onClick={(e) => void submit(e, true)}>Post anyway</button><button type="button" className="btn-ghost !py-1" onClick={() => setOver(false)}>Cancel</button></div></div>}
        <div className="grid gap-3 sm:grid-cols-3">
          <div className="sm:col-span-1"><label className="label" htmlFor="nip">{kind === "sales" ? "Customer / agent" : "Supplier"}</label>
            <select id="nip" required className="input" value={party} onChange={(e) => setParty(e.target.value)}><option value="">Select…</option>{parties.map((p) => <option key={`${p.type}:${p.id}`} value={`${p.type}:${p.id}`}>{p.code} — {p.name}</option>)}</select></div>
          <div><label className="label" htmlFor="nid">Invoice date</label><input id="nid" type="date" required className="input" value={date} onChange={(e) => setDate(e.target.value)} /></div>
          <div><label className="label" htmlFor="nidu">Due date</label><input id="nidu" type="date" className="input" value={due} onChange={(e) => setDue(e.target.value)} /></div>
        </div>
        <div className="space-y-2">
          {lines.map((l, i) => (
            <div key={i} className="grid grid-cols-12 items-end gap-2">
              <div className="col-span-12 sm:col-span-4"><label className="label" htmlFor={`ld${i}`}>Description</label><input id={`ld${i}`} required className="input" maxLength={200} value={l.description} onChange={(e) => set(i, "description", e.target.value)} /></div>
              <div className="col-span-4 sm:col-span-2"><label className="label" htmlFor={`lq${i}`}>Qty</label><input id={`lq${i}`} required inputMode="numeric" className="input text-right" value={l.quantity} onChange={(e) => set(i, "quantity", e.target.value)} /></div>
              <div className="col-span-8 sm:col-span-2"><label className="label" htmlFor={`lp${i}`}>Unit price</label><input id={`lp${i}`} required inputMode="decimal" className="input text-right" value={l.unitPrice} onChange={(e) => set(i, "unitPrice", e.target.value)} /></div>
              <div className="col-span-9 sm:col-span-3"><label className="label" htmlFor={`la${i}`}>{kind === "sales" ? "Revenue account" : "Expense account"}</label><select id={`la${i}`} required className="input" value={l.accountId} onChange={(e) => set(i, "accountId", e.target.value)}><option value="">Select…</option>{accs.map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}</select></div>
              <div className="col-span-3 sm:col-span-1"><button type="button" className="btn-ghost w-full !px-0" aria-label="Remove line" disabled={lines.length === 1} onClick={() => setLines((x) => x.filter((_, n) => n !== i))}>✕</button></div>
            </div>
          ))}
          <button type="button" className="btn-ghost" disabled={lines.length >= 50} onClick={() => setLines((l) => [...l, { description: "", quantity: "1", unitPrice: "", accountId: l.at(-1)?.accountId ?? "" }])}>+ Add line</button>
        </div>
        <div><label className="label" htmlFor="nin">Notes</label><input id="nin" className="input" maxLength={1000} value={notes} onChange={(e) => setNotes(e.target.value)} /></div>
        <div className="flex items-center justify-between"><div className="text-lg font-semibold">Total: PKR {formatPKR(total)}</div>
          <div className="flex gap-2"><button type="button" className="btn-ghost" onClick={onClose}>Cancel</button><button className="btn-primary" disabled={busy || total <= 0}>{busy ? "Posting…" : "Create invoice"}</button></div></div>
      </form>
    </Modal>
  );
}

function Detail({ d, canVoid, canPay, onClose, onChanged }: { d: InvoiceDetail; canVoid: boolean; canPay: boolean; onClose: () => void; onChanged: () => Promise<void> }) {
  const i = d.invoice; const [error, setError] = useState(""); const [pay, setPay] = useState(false); const [voiding, setVoiding] = useState(false); const [reason, setReason] = useState("");
  const [amount, setAmount] = useState(""); const [method, setMethod] = useState("cash"); const [acc, setAcc] = useState(""); const [date, setDate] = useState(today());
  const [cash, setCash] = useState<Opt[]>([]); const [key] = useState(() => crypto.randomUUID().replace(/-/g, ""));
  useEffect(() => { if (pay) api<{ cashBank: Opt[] }>("/lookups").then((l) => setCash(l.cashBank)).catch((e) => setError(e.message)); }, [pay]);
  const doPay = async (e: FormEvent) => {
    e.preventDefault(); setError(""); let p: number; try { p = parsePKR(amount); } catch { return setError("Enter the amount like 1250 or 1,250.50"); }
    try { await api(`/invoices/${i.id}/payments`, { body: { date, amount: p, accountId: Number(acc), method, idempotencyKey: key } }); setPay(false); setAmount(""); await onChanged(); } catch (err) { setError(err instanceof Error ? err.message : "Failed"); }
  };
  const doVoid = async () => { try { await api(`/invoices/${i.id}/void`, { body: { reason } }); setVoiding(false); await onChanged(); } catch (err) { setError(err instanceof Error ? err.message : "Failed"); } };
  return (
    <Modal title={`${i.kind === "sales" ? "Sales" : "Purchase"} invoice ${i.no}`} onClose={onClose} wide>
      <ErrorBox msg={error} />
      <div className="grid gap-1 text-sm sm:grid-cols-2"><div><span className="text-slate-500">Party:</span> {i.partyName} ({i.partyCode})</div><div><span className="text-slate-500">Date:</span> {i.date}{i.dueDate ? ` · due ${i.dueDate}` : ""}</div></div>
      <table className="mt-3 w-full text-sm"><thead className="bg-slate-50 text-left text-xs"><tr><th className="px-2 py-1">Description</th><th className="px-2 py-1 text-right">Qty</th><th className="px-2 py-1 text-right">Unit price</th><th className="px-2 py-1 text-right">Amount</th></tr></thead>
        <tbody>{d.items.map((x, n) => <tr key={n} className="border-b border-slate-100"><td className="px-2 py-1">{x.description}</td><td className="px-2 py-1 text-right">{x.quantity}</td><td className="px-2 py-1 text-right"><Amount v={x.unitPrice} /></td><td className="px-2 py-1 text-right"><Amount v={x.amount} /></td></tr>)}</tbody></table>
      <div className="ml-auto mt-3 w-full max-w-xs space-y-1 text-sm"><div className="flex justify-between"><span>Total</span><Amount v={i.total} /></div><div className="flex justify-between"><span>Paid</span><Amount v={i.paid} /></div><div className="flex justify-between border-t pt-1 font-semibold"><span>Outstanding</span><Amount v={i.outstanding} /></div>
        <div className="text-right"><span className={`rounded px-2 py-0.5 text-xs ${BADGE[i.payStatus]}`}>{i.payStatus}</span></div></div>
      {d.payments.length > 0 && <><h3 className="label mt-4">Payments</h3><ul className="text-sm">{d.payments.map((p) => <li key={p.no} className={p.status === "reversed" ? "text-slate-400 line-through" : ""}>{p.no} · {p.date} · {p.method ? METHOD_LABEL[p.method] : ""} · <Amount v={p.amount} /></li>)}</ul></>}
      {pay && (
        <form onSubmit={(e) => void doPay(e)} className="mt-4 grid gap-3 rounded-md border border-slate-200 p-3 sm:grid-cols-4">
          <div><label className="label" htmlFor="pa">Amount</label><input id="pa" required inputMode="decimal" className="input text-right" placeholder={formatPKR(i.outstanding)} value={amount} onChange={(e) => setAmount(e.target.value)} /></div>
          <div><label className="label" htmlFor="pd">Date</label><input id="pd" type="date" required className="input" value={date} onChange={(e) => setDate(e.target.value)} /></div>
          <div><label className="label" htmlFor="pm">Method</label><select id="pm" className="input" value={method} onChange={(e) => setMethod(e.target.value)}>{Object.entries(METHOD_LABEL).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select></div>
          <div><label className="label" htmlFor="pc">{i.kind === "sales" ? "Paid into" : "Paid from"}</label><select id="pc" required className="input" value={acc} onChange={(e) => setAcc(e.target.value)}><option value="">Select…</option>{cash.map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}</select></div>
          <div className="flex justify-end gap-2 sm:col-span-4"><button type="button" className="btn-ghost" onClick={() => setPay(false)}>Cancel</button><button className="btn-primary">Record payment</button></div>
        </form>
      )}
      {voiding && <div className="mt-4 rounded-md border border-red-200 p-3"><label className="label" htmlFor="vr">Reason for voiding (required)</label><input id="vr" className="input" value={reason} onChange={(e) => setReason(e.target.value)} />
        <div className="mt-2 flex justify-end gap-2"><button className="btn-ghost" onClick={() => setVoiding(false)}>Cancel</button><button className="btn-danger" disabled={reason.trim().length < 3} onClick={() => void doVoid()}>Void invoice</button></div></div>}
      <div className="mt-4 flex flex-wrap justify-end gap-2">
        {canPay && i.status !== "void" && i.outstanding > 0 && <button className="btn-primary" onClick={() => setPay(true)}>Record payment</button>}
        {canVoid && i.status !== "void" && <button className="btn-danger" onClick={() => setVoiding(true)}>Void</button>}
        <button className="btn-ghost" onClick={() => void invoicePdf(d)}>Download PDF</button><button className="btn-ghost" onClick={() => printInvoice(d)}>Print</button>
      </div>
    </Modal>
  );
}
