import { useEffect, useState } from "react";
import { useSearchParams } from "react-router-dom";
import type { PartyType } from "@tabeer/core";
import { api } from "../api";
import { ErrorBox } from "../components/ui";
import { PartyLedger } from "../components/PartyLedger";
import type { Party } from "./Parties";

const TITLE: Record<PartyType, string> = { agent: "Agent Ledger", supplier: "Supplier Ledger", customer: "Customer Ledger" };

export function LedgerPage({ type }: { type: PartyType }) {
  const [params, setParams] = useSearchParams();
  const [items, setItems] = useState<Party[]>([]); const [error, setError] = useState("");
  const selected = Number(params.get("id")) || (type === "customer" ? items[0]?.id : 0);
  useEffect(() => { api<{ items: Party[] }>(`/${type}s?status=`).then((r) => setItems(r.items)).catch((e) => setError(e.message)); }, [type]);
  const party = items.find((i) => i.id === selected);
  return (
    <div>
      <h1 className="text-xl font-semibold text-navy-900">{TITLE[type]}</h1>
      <ErrorBox msg={error} />
      {type !== "customer" && (
        <div className="mt-4 max-w-md"><label className="label" htmlFor="lp">Select {type}</label>
          <select id="lp" className="input" value={selected || ""} onChange={(e) => setParams(e.target.value ? { id: e.target.value } : {})}>
            <option value="">Choose…</option>{items.map((i) => <option key={i.id} value={i.id}>{i.code} — {i.name}{i.status === "archived" ? " (archived)" : ""}</option>)}
          </select></div>
      )}
      {type === "customer" && <p className="mt-1 text-sm text-slate-600">All walk-in customers are recorded together in one ledger. Put the customer's name in each transaction's description.</p>}
      <div className="mt-4">{party ? <PartyLedger key={party.id} type={type} id={party.id} name={party.name} active={party.status === "active"} /> : type !== "customer" && <p className="text-sm text-slate-500">Choose {type === "agent" ? "an agent" : "a supplier"} to open their ledger.</p>}</div>
    </div>
  );
}
