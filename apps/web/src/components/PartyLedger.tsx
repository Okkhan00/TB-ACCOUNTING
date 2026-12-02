import { useState } from "react";
import type { PartyType } from "@tabeer/core";
import { useAuth } from "../auth";
import { LedgerGrid } from "./LedgerGrid";
import { TransactionForm } from "./TransactionForm";

/** Ledger grid for one agent / supplier / customer, with the "Add transaction" workflow. */
export function PartyLedger({ type, id, name, active = true, onChanged }: { type: PartyType; id: number; name: string; active?: boolean; onChanged?: () => void }) {
  const { can } = useAuth();
  const [open, setOpen] = useState(false); const [tick, setTick] = useState(0);
  const canAdd = active && (can("invoices.create") || can("receipts.create") || can("payments.create"));
  return (
    <>
      <LedgerGrid type={type} id={id} refreshKey={tick} allowReverse
        toolbarExtra={canAdd ? <button className="btn-primary" onClick={() => setOpen(true)}>+ Add transaction</button> : undefined} />
      {open && <TransactionForm type={type} partyId={id} partyName={name} onClose={() => setOpen(false)} onDone={() => { setOpen(false); setTick((t) => t + 1); onChanged?.(); }} />}
    </>
  );
}
