import { useCallback, useEffect, useState, type FormEvent } from "react";
import { Link } from "react-router-dom";
import { parsePKR, formatPKR, type PartyType } from "@tabeer/core";
import { api } from "../api";
import { useAuth } from "../auth";
import { Amount, ErrorBox, Modal, today } from "../components/ui";

export interface Party {
  id: number; code: string; name: string; phone: string | null; whatsapp: string | null; email: string | null; address: string | null; notes: string | null;
  status: "active" | "archived"; version: number; openingBalance: number; balance: number; totalDebit: number; totalCredit: number; lastActivity: string | null;
  businessName?: string | null; creditLimit?: number; category?: string; contactPerson?: string | null;
}
const CATS: Record<string, string> = { airline: "Airlines", hotel: "Hotels", ticket: "Ticket Suppliers", visa: "Visa Suppliers", transport: "Transport Providers", umrah: "Umrah Service Providers", other: "Other Suppliers" };
export const catLabel = (c?: string) => (c ? CATS[c] ?? c : "");

export function PartiesPage({ type }: { type: "agent" | "supplier" }) {
  const { can } = useAuth();
  const manage = can(type === "agent" ? "agents.manage" : "suppliers.manage");
  const base = `/${type}s`;
  const [items, setItems] = useState<Party[]>([]);
  const [q, setQ] = useState(""); const [status, setStatus] = useState("active"); const [cat, setCat] = useState("");
  const [error, setError] = useState(""); const [adding, setAdding] = useState(false);

  const load = useCallback(async () => {
    const p = new URLSearchParams(); if (q) p.set("q", q); if (status) p.set("status", status); if (cat) p.set("category", cat);
    try { setItems((await api<{ items: Party[] }>(`${base}?${p}`)).items); setError(""); } catch (e) { setError(e instanceof Error ? e.message : "Failed"); }
  }, [base, q, status, cat]);
  useEffect(() => { const t = setTimeout(() => void load(), 200); return () => clearTimeout(t); }, [load]);

  const outstanding = items.reduce((s, i) => s + i.balance, 0);
  return (
    <div>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h1 className="text-xl font-semibold text-navy-900">{type === "agent" ? "Agents" : "Suppliers"}</h1>
        {manage && <button className="btn-primary" onClick={() => setAdding(true)}>Add {type}</button>}
      </div>
      <ErrorBox msg={error} />
      <div className="mt-4 flex flex-wrap items-end gap-3">
        <div className="min-w-48 flex-1"><label className="label" htmlFor="pq">Search</label><input id="pq" className="input" placeholder="Name, code or phone" value={q} onChange={(e) => setQ(e.target.value)} /></div>
        {type === "supplier" && <div><label className="label" htmlFor="pc">Category</label><select id="pc" className="input !w-52" value={cat} onChange={(e) => setCat(e.target.value)}><option value="">All categories</option>{Object.entries(CATS).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select></div>}
        <div><label className="label" htmlFor="ps">Status</label><select id="ps" className="input !w-36" value={status} onChange={(e) => setStatus(e.target.value)}><option value="active">Active</option><option value="archived">Archived</option><option value="">All</option></select></div>
      </div>
      <div className="card mt-4 overflow-x-auto">
        <table className="w-full min-w-[760px] border-collapse">
          <thead><tr><th className="th">Code</th><th className="th">Name</th><th className="th">{type === "agent" ? "Business" : "Category"}</th><th className="th">Phone</th><th className="th text-right">{type === "agent" ? "Outstanding" : "Balance"}</th><th className="th">Last activity</th><th className="th">Status</th></tr></thead>
          <tbody>
            {items.map((p) => (
              <tr key={p.id} className="hover:bg-slate-50">
                <td className="td num">{p.code}</td>
                <td className="td"><Link className="font-medium text-royal-700 hover:underline" to={`${base}/${p.id}`}>{p.name}</Link></td>
                <td className="td">{type === "agent" ? p.businessName : catLabel(p.category)}</td><td className="td">{p.phone}</td>
                <td className="td text-right"><Amount v={Math.abs(p.balance)} side={p.balance === 0 ? undefined : p.balance > 0 ? "Dr" : "Cr"} /></td>
                <td className="td num">{p.lastActivity ?? "—"}</td>
                <td className="td">{p.status === "active" ? "Active" : <span className="text-slate-500">Archived</span>}</td>
              </tr>
            ))}
            {!items.length && <tr><td className="td text-slate-500" colSpan={7}>No {type}s found.</td></tr>}
          </tbody>
          {items.length > 0 && <tfoot><tr className="bg-slate-50 font-semibold"><td className="td" colSpan={4}>Net position ({items.length} {type}s)</td><td className="td text-right"><Amount v={Math.abs(outstanding)} side={outstanding === 0 ? undefined : outstanding > 0 ? "Dr" : "Cr"} /></td><td className="td" colSpan={2} /></tr></tfoot>}
        </table>
      </div>
      <p className="mt-2 text-xs text-slate-500">Dr = they owe us. Cr = we owe them.</p>
      {adding && <PartyForm type={type} onClose={() => setAdding(false)} onSaved={async () => { setAdding(false); await load(); }} />}
    </div>
  );
}

export function PartyForm({ type, party, onClose, onSaved }: { type: PartyType; party?: Party; onClose: () => void; onSaved: () => Promise<void> | void }) {
  const [f, setF] = useState({
    name: party?.name ?? "", businessName: party?.businessName ?? "", category: party?.category ?? "airline", contactPerson: party?.contactPerson ?? "",
    phone: party?.phone ?? "", whatsapp: party?.whatsapp ?? "", email: party?.email ?? "", address: party?.address ?? "", notes: party?.notes ?? "",
    creditLimit: party?.creditLimit ? formatPKR(party.creditLimit).replace(/,/g, "") : "", openingBalance: "", openingSide: type === "agent" ? "Dr" : "Cr", openingDate: today(),
  });
  const [error, setError] = useState(""); const [busy, setBusy] = useState(false);
  const set = (k: string, v: string) => setF({ ...f, [k]: v });

  const submit = async (e: FormEvent) => {
    e.preventDefault(); setError("");
    let credit = 0, open = 0;
    try { credit = f.creditLimit ? parsePKR(f.creditLimit) : 0; open = f.openingBalance ? parsePKR(f.openingBalance) : 0; } catch { return setError("Check the amounts (e.g. 25000 or 25,000.50)"); }
    if (credit < 0 || open < 0) return setError("Amounts cannot be negative");
    const common = { name: f.name, phone: f.phone, whatsapp: f.whatsapp, email: f.email, address: f.address, notes: f.notes };
    const body = type === "agent" ? { ...common, businessName: f.businessName, creditLimit: credit } : { ...common, category: f.category, contactPerson: f.contactPerson };
    setBusy(true);
    try {
      if (party) await api(`/${type}s/${party.id}`, { method: "PATCH", body: { ...body, version: party.version } });
      else await api(`/${type}s`, { body: { ...body, openingBalance: open, openingSide: f.openingSide, openingDate: f.openingDate } });
      await onSaved();
    } catch (err) { setError(err instanceof Error ? err.message : "Failed"); } finally { setBusy(false); }
  };
  const I = (id: string, label: string, k: keyof typeof f, extra: object = {}) => (
    <div><label className="label" htmlFor={id}>{label}</label><input id={id} className="input" value={f[k]} onChange={(e) => set(k, e.target.value)} {...extra} /></div>
  );
  return (
    <Modal title={party ? `Edit ${party.name}` : `Add ${type}`} onClose={onClose} wide>
      <form onSubmit={submit} className="space-y-3">
        <ErrorBox msg={error} />
        <div className="grid gap-3 sm:grid-cols-2">
          {I("pf-name", "Name *", "name", { required: true, minLength: 2 })}
          {type === "agent" ? I("pf-biz", "Business name", "businessName") : (
            <div><label className="label" htmlFor="pf-cat">Category *</label><select id="pf-cat" className="input" value={f.category} onChange={(e) => set("category", e.target.value)}>{Object.entries(CATS).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select></div>
          )}
          {type === "supplier" && I("pf-cp", "Contact person", "contactPerson")}
          {I("pf-ph", "Phone", "phone")}{I("pf-wa", "WhatsApp", "whatsapp")}{I("pf-em", "Email", "email", { type: "email" })}
        </div>
        {I("pf-ad", "Address", "address")}{I("pf-no", "Notes", "notes")}
        {type === "agent" && <div className="max-w-xs"><label className="label" htmlFor="pf-cl">Credit limit (PKR, 0 = none)</label><input id="pf-cl" inputMode="decimal" className="input text-right" value={f.creditLimit} onChange={(e) => set("creditLimit", e.target.value)} /></div>}
        {!party && (
          <fieldset className="rounded-md border border-slate-200 p-3">
            <legend className="px-1 text-xs font-semibold uppercase tracking-wide text-slate-600">Opening balance (optional)</legend>
            <div className="grid gap-3 sm:grid-cols-3">
              <div><label className="label" htmlFor="pf-ob">Amount (PKR)</label><input id="pf-ob" inputMode="decimal" className="input text-right" value={f.openingBalance} onChange={(e) => set("openingBalance", e.target.value)} /></div>
              <div><label className="label" htmlFor="pf-os">Side</label><select id="pf-os" className="input" value={f.openingSide} onChange={(e) => set("openingSide", e.target.value)}>
                <option value="Dr">{type === "agent" ? "They owe us (Dr)" : "We paid in advance (Dr)"}</option><option value="Cr">{type === "agent" ? "We owe them (Cr)" : "We owe them (Cr)"}</option></select></div>
              <div><label className="label" htmlFor="pf-od">As of date</label><input id="pf-od" type="date" className="input" value={f.openingDate} onChange={(e) => set("openingDate", e.target.value)} /></div>
            </div>
            <p className="mt-2 text-xs text-slate-500">Recorded as a proper opening journal entry against Opening Balance Equity.</p>
          </fieldset>
        )}
        <div className="flex justify-end gap-2"><button type="button" className="btn-ghost" onClick={onClose}>Cancel</button><button className="btn-primary" disabled={busy}>{busy ? "Saving…" : "Save"}</button></div>
      </form>
    </Modal>
  );
}
