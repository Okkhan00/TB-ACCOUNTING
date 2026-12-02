import { useCallback, useEffect, useState } from "react";
import { Link, useParams } from "react-router-dom";
import { formatPKR } from "@tabeer/core";
import { api } from "../api";
import { useAuth } from "../auth";
import { Amount, ErrorBox, Tabs } from "../components/ui";
import { PartyLedger } from "../components/PartyLedger";
import { PartyForm, catLabel, type Party } from "./Parties";

export function PartyProfile({ type }: { type: "agent" | "supplier" }) {
  const { id } = useParams(); const pid = Number(id);
  const { can } = useAuth();
  const manage = can(type === "agent" ? "agents.manage" : "suppliers.manage");
  const [p, setP] = useState<Party | null>(null); const [error, setError] = useState("");
  const [tab, setTab] = useState<"ledger" | "details">("ledger"); const [editing, setEditing] = useState(false);

  const load = useCallback(async () => {
    try { setP((await api<{ item: Party }>(`/${type}s/${pid}`)).item); setError(""); } catch (e) { setError(e instanceof Error ? e.message : "Failed"); }
  }, [type, pid]);
  useEffect(() => { void load(); }, [load]);

  const toggleArchive = async () => {
    if (!p) return;
    if (p.status === "active" && !window.confirm(`Archive ${p.name}? Their history is kept, but no new transactions can be added.`)) return;
    try { await api(`/${type}s/${p.id}/${p.status === "active" ? "archive" : "unarchive"}`, { body: {} }); await load(); } catch (e) { setError(e instanceof Error ? e.message : "Failed"); }
  };
  if (!p) return <div>{error ? <ErrorBox msg={error} /> : <span className="text-sm text-slate-500">Loading…</span>}</div>;

  const bal = p.balance; const side = bal === 0 ? undefined : bal > 0 ? "Dr" : "Cr";
  const limit = p.creditLimit ?? 0;
  return (
    <div>
      <div className="mb-1 text-sm"><Link className="text-royal-700 hover:underline" to={`/${type}s`}>← {type === "agent" ? "Agents" : "Suppliers"}</Link></div>
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="text-xl font-semibold text-navy-900">{p.name} <span className="ml-2 text-sm font-normal text-slate-500">{p.code}</span>
            {p.status === "archived" && <span className="ml-2 rounded bg-slate-200 px-2 py-0.5 text-xs font-semibold text-slate-700">ARCHIVED</span>}</h1>
          <div className="text-sm text-slate-600">{[type === "agent" ? p.businessName : catLabel(p.category), p.phone, p.email].filter(Boolean).join(" · ")}</div>
        </div>
        {manage && <div className="flex gap-2"><button className="btn-ghost" onClick={() => setEditing(true)}>Edit profile</button><button className={p.status === "active" ? "btn-danger" : "btn-ghost"} onClick={() => void toggleArchive()}>{p.status === "active" ? "Archive" : "Unarchive"}</button></div>}
      </div>
      <ErrorBox msg={error} />
      <div className="mt-4 grid grid-cols-2 gap-2 sm:gap-3 lg:grid-cols-4">
        <Card label={type === "agent" ? "Outstanding balance" : "Balance"} strong><Amount v={Math.abs(bal)} side={side} /><div className="text-xs font-normal text-slate-500">{bal === 0 ? "Settled" : type === "agent" ? (bal > 0 ? "Agent owes us" : "We owe the agent") : (bal < 0 ? "We owe the supplier" : "Supplier owes us")}</div></Card>
        {type === "agent" && <Card label="Credit limit">{limit ? <>{formatPKR(limit)}<div className="text-xs font-normal text-slate-500">Available: {formatPKR(Math.max(0, limit - Math.max(0, bal)))}</div></> : "No limit"}</Card>}
        <Card label="Total debit"><Amount v={p.totalDebit} /></Card>
        <Card label="Total credit"><Amount v={p.totalCredit} /></Card>
      </div>
      <div className="mt-4"><Tabs value={tab} onChange={setTab} items={[["ledger", "Ledger & transactions"], ["details", "Details"]]} /></div>
      <div className="mt-4">
        {tab === "ledger" && <PartyLedger type={type} id={p.id} name={p.name} active={p.status === "active"} onChanged={() => void load()} />}
        {tab === "details" && (
          <dl className="card grid gap-x-8 gap-y-3 p-5 text-sm sm:grid-cols-2">
            {([["Code", p.code], ["Phone", p.phone], ["WhatsApp", p.whatsapp], ["Email", p.email], ["Address", p.address], type === "supplier" ? ["Contact person", p.contactPerson] : ["Business", p.businessName], ["Notes", p.notes], ["Created", (p as Party & { createdAt?: string }).createdAt]] as [string, string | null | undefined][]).map(([k, v]) => (
              <div key={k}><dt className="text-xs font-semibold uppercase tracking-wide text-slate-500">{k}</dt><dd>{v || "—"}</dd></div>
            ))}
          </dl>
        )}
      </div>
      {editing && <PartyForm type={type} party={p} onClose={() => setEditing(false)} onSaved={async () => { setEditing(false); await load(); }} />}
    </div>
  );
}
function Card({ label, children, strong }: { label: string; children: React.ReactNode; strong?: boolean }) {
  return <div className={`rounded-lg border px-3 py-2 sm:px-4 sm:py-3 ${strong ? "border-royal-500/40 bg-royal-100/50" : "border-slate-200 bg-white"}`}><div className="text-xs font-semibold uppercase tracking-wide text-slate-500">{label}</div><div className="num mt-1 text-base font-semibold text-navy-900 sm:text-lg">{children}</div></div>;
}
