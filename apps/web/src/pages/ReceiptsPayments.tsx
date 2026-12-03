import { useCallback, useEffect, useState } from "react";
import { METHOD_LABEL, type PartyType } from "@tabeer/core";
import { api } from "../api";
import { useAuth } from "../auth";
import { Amount, ErrorBox, Modal, Tabs, today } from "../components/ui";
import { TransactionForm } from "../components/TransactionForm";
import { IEForm } from "../components/IEForm";
import { printVoucher, voucherPdf, type VoucherDetail, type VoucherKind } from "../lib/voucher";

interface Item { id: number; no: string; date: string; amount: number; method: string | null; partyType: string | null; partyId: number | null; partyName: string | null; partyCode: string | null;
  description: string | null; referenceNo: string | null; status: string; entryId: number; createdBy: string }
interface List { items: Item[]; count: number; total: number }
interface PartyOpt { id: number; code: string; name: string }

type Choice = { label: string; party: PartyType | null; kind: "receive" | "pay" };
const RECEIPT_CHOICES: Choice[] = [
  { label: "Payment from an agent", party: "agent", kind: "receive" },
  { label: "Payment from a customer", party: "customer", kind: "receive" },
  { label: "Refund from a supplier", party: "supplier", kind: "receive" },
  { label: "Other income (no party)", party: null, kind: "receive" },
];
const PAYMENT_CHOICES: Choice[] = [
  { label: "Payment to a supplier", party: "supplier", kind: "pay" },
  { label: "Refund / payment to an agent", party: "agent", kind: "pay" },
  { label: "Refund to a customer", party: "customer", kind: "pay" },
  { label: "Operational expense (no party)", party: null, kind: "pay" },
];

export function ReceiptsPayments() {
  const { can } = useAuth();
  const [tab, setTab] = useState<VoucherKind>(can("receipts.view") ? "receipt" : "payment");
  const [f, setF] = useState({ from: "", to: "", partyType: "", method: "", q: "" });
  const [data, setData] = useState<List | null>(null); const [error, setError] = useState("");
  const [detail, setDetail] = useState<VoucherDetail | null>(null);
  const [choose, setChoose] = useState(false); const [choice, setChoice] = useState<Choice | null>(null); const [party, setParty] = useState<PartyOpt | null>(null);
  const [parties, setParties] = useState<PartyOpt[]>([]); const [partyId, setPartyId] = useState("");
  const [rev, setRev] = useState<Item | null>(null); const [reason, setReason] = useState(""); const [revErr, setRevErr] = useState("");

  const base = tab === "receipt" ? "/receipts" : "/payments";
  const load = useCallback(async () => {
    const p = new URLSearchParams(); Object.entries(f).forEach(([k, v]) => v && p.set(k, v));
    try { setData(await api<List>(`${base}?${p}`)); setError(""); } catch (e) { setError(e instanceof Error ? e.message : "Failed"); }
  }, [base, f]);
  useEffect(() => { const t = setTimeout(() => void load(), 200); return () => clearTimeout(t); }, [load]);
  useEffect(() => { setData(null); }, [tab]);

  useEffect(() => {
    if (!choice?.party) { setParties([]); return; }
    api<{ items: PartyOpt[] }>(`/${choice.party}s?status=active`).then((r) => setParties(r.items)).catch((e) => setError(e.message));
  }, [choice]);

  const open = async (it: Item) => { try { setDetail(await api<VoucherDetail>(`${base}/${it.id}`)); } catch (e) { setError(e instanceof Error ? e.message : "Failed"); } };
  const canCreate = can(tab === "receipt" ? "receipts.create" : "payments.create");
  const choices = tab === "receipt" ? RECEIPT_CHOICES : PAYMENT_CHOICES;
  const done = () => { setChoose(false); setChoice(null); setParty(null); setPartyId(""); void load(); };
  const doReverse = async () => {
    if (!rev) return; setRevErr("");
    try { await api(`/journal/${rev.entryId}/reverse`, { body: { reason } }); setRev(null); setReason(""); void load(); } catch (e) { setRevErr(e instanceof Error ? e.message : "Failed"); }
  };
  const PT: Record<string, string> = { agent: "Agent", supplier: "Supplier", customer: "Customer" };

  return (
    <div>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h1 className="text-xl font-semibold text-navy-900">Receipts &amp; Payments</h1>
        {canCreate && <button className="btn-primary" onClick={() => setChoose(true)}>+ New {tab === "receipt" ? "receipt" : "payment"}</button>}
      </div>
      <div className="mt-3"><Tabs value={tab} onChange={setTab} items={[...(can("receipts.view") ? [["receipt", "Receipts"] as [VoucherKind, string]] : []), ...(can("payments.view") ? [["payment", "Payments"] as [VoucherKind, string]] : [])]} /></div>
      <ErrorBox msg={error} />
      <div className="mt-4 flex flex-wrap items-end gap-3">
        <div><label className="label" htmlFor="rf">From</label><input id="rf" type="date" className="input" value={f.from} onChange={(e) => setF({ ...f, from: e.target.value })} /></div>
        <div><label className="label" htmlFor="rt">To</label><input id="rt" type="date" className="input" value={f.to} onChange={(e) => setF({ ...f, to: e.target.value })} /></div>
        <div><label className="label" htmlFor="rp">Party</label><select id="rp" className="input" value={f.partyType} onChange={(e) => setF({ ...f, partyType: e.target.value })}><option value="">All</option><option value="agent">Agents</option><option value="supplier">Suppliers</option><option value="customer">Customers</option><option value="other">Other (no party)</option></select></div>
        <div><label className="label" htmlFor="rm">Method</label><select id="rm" className="input" value={f.method} onChange={(e) => setF({ ...f, method: e.target.value })}><option value="">All</option>{Object.entries(METHOD_LABEL).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select></div>
        <div className="min-w-48 flex-1"><label className="label" htmlFor="rq">Search</label><input id="rq" className="input" placeholder="Voucher no, party, description" value={f.q} onChange={(e) => setF({ ...f, q: e.target.value })} /></div>
      </div>
      <div className="card mt-4 overflow-x-auto">
        <table className="w-full text-sm">
          <thead className="bg-navy-900 text-left text-xs text-white"><tr><th className="px-3 py-2">Voucher</th><th className="px-3 py-2">Date</th><th className="px-3 py-2">{tab === "receipt" ? "Received from" : "Paid to"}</th><th className="px-3 py-2">Method</th><th className="px-3 py-2">Description</th><th className="px-3 py-2 text-right">Amount</th><th className="px-3 py-2">Status</th><th className="px-3 py-2" /></tr></thead>
          <tbody>
            {data?.items.map((it) => (
              <tr key={it.id} className={`border-b border-slate-100 ${it.status === "reversed" ? "text-slate-400 line-through" : ""}`}>
                <td className="whitespace-nowrap px-3 py-2 font-medium">{it.no}</td><td className="px-3 py-2 whitespace-nowrap">{it.date}</td>
                <td className="px-3 py-2">{it.partyName ? <>{it.partyName} <span className="text-xs text-slate-500">{PT[it.partyType ?? ""]}</span></> : <span className="text-slate-500">Other</span>}</td>
                <td className="px-3 py-2">{it.method ? METHOD_LABEL[it.method] ?? it.method : "—"}</td><td className="px-3 py-2">{it.description}</td>
                <td className="px-3 py-2 text-right"><Amount v={it.amount} /></td><td className="px-3 py-2 capitalize">{it.status}</td>
                <td className="whitespace-nowrap px-3 py-2 text-right"><button className="btn-ghost !py-1" onClick={() => void open(it)}>View</button>{it.status === "posted" && can("journal.reverse") && <button className="btn-danger ml-1 !py-1" onClick={() => { setRev(it); setReason(""); setRevErr(""); }}>Reverse</button>}</td>
              </tr>
            ))}
            {data && !data.items.length && <tr><td colSpan={8} className="px-3 py-8 text-center text-slate-500">No {tab === "receipt" ? "receipts" : "payments"} found.</td></tr>}
          </tbody>
          {data && <tfoot><tr className="bg-slate-50 font-semibold"><td className="px-3 py-2" colSpan={5}>{data.count} voucher(s) — total of posted vouchers</td><td className="px-3 py-2 text-right"><Amount v={data.total} /></td><td colSpan={2} /></tr></tfoot>}
        </table>
      </div>

      {choose && !choice && (
        <Modal title={tab === "receipt" ? "New receipt — who is paying?" : "New payment — who is being paid?"} onClose={() => setChoose(false)}>
          <div className="grid gap-2">{choices.map((c) => <button key={c.label} className="btn-ghost justify-start" onClick={() => setChoice(c)}>{c.label}</button>)}</div>
        </Modal>
      )}
      {choice && !choice.party && <IEForm kind={choice.kind === "receive" ? "income" : "expense"} onClose={done} onDone={done} />}
      {choice?.party && !party && (
        <Modal title={choice.label} onClose={done}>
          <label className="label" htmlFor="pp">Select {choice.party}</label>
          <select id="pp" className="input" value={partyId} onChange={(e) => setPartyId(e.target.value)}><option value="">Select…</option>{parties.map((p) => <option key={p.id} value={p.id}>{p.code} — {p.name}</option>)}</select>
          <div className="mt-4 flex justify-end gap-2"><button className="btn-ghost" onClick={done}>Cancel</button><button className="btn-primary" disabled={!partyId} onClick={() => setParty(parties.find((p) => p.id === Number(partyId)) ?? null)}>Continue</button></div>
        </Modal>
      )}
      {choice?.party && party && <TransactionForm type={choice.party} partyId={party.id} partyName={party.name} initialKind={choice.kind} onClose={done} onDone={done} />}

      {detail && (
        <Modal title={`${tab === "receipt" ? "Receipt" : "Payment"} voucher ${detail.voucher.no}`} onClose={() => setDetail(null)}>
          <dl className="grid grid-cols-3 gap-y-2 text-sm">
            <dt className="text-slate-500">Date</dt><dd className="col-span-2">{detail.voucher.date}</dd>
            <dt className="text-slate-500">{tab === "receipt" ? "Received from" : "Paid to"}</dt><dd className="col-span-2">{detail.voucher.partyName ?? "Other"}</dd>
            <dt className="text-slate-500">Cash / bank</dt><dd className="col-span-2">{detail.moneyAccount}</dd>
            <dt className="text-slate-500">Account</dt><dd className="col-span-2">{detail.otherAccount}</dd>
            <dt className="text-slate-500">Method</dt><dd className="col-span-2">{detail.voucher.method ? METHOD_LABEL[detail.voucher.method] : "—"}</dd>
            <dt className="text-slate-500">Description</dt><dd className="col-span-2">{detail.voucher.description ?? "—"}</dd>
            <dt className="text-slate-500">Amount</dt><dd className="col-span-2 text-lg font-semibold"><Amount v={detail.voucher.amount} /></dd>
            <dt className="text-slate-500">Status</dt><dd className="col-span-2 capitalize">{detail.voucher.status}</dd>
          </dl>
          <div className="mt-4 flex justify-end gap-2"><button className="btn-ghost" onClick={() => void voucherPdf(detail, tab)}>Download PDF</button><button className="btn-primary" onClick={() => printVoucher(detail, tab)}>Print</button></div>
        </Modal>
      )}
      {rev && (
        <Modal title={`Reverse ${rev.no}`} onClose={() => setRev(null)}>
          <p className="mb-3 text-sm text-slate-600">This posts an opposite entry. The original stays in the books, marked reversed.</p>
          <ErrorBox msg={revErr} />
          <label className="label" htmlFor="rr">Reason (required)</label><input id="rr" className="input" value={reason} onChange={(e) => setReason(e.target.value)} />
          <div className="mt-4 flex justify-end gap-2"><button className="btn-ghost" onClick={() => setRev(null)}>Cancel</button><button className="btn-danger" disabled={reason.trim().length < 3} onClick={() => void doReverse()}>Reverse</button></div>
        </Modal>
      )}
    </div>
  );
}
void today;
