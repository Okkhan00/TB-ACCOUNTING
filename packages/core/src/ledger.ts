/** Default ledger columns shared by API and UI. Custom columns are added per ledger. */
export interface LedgerColumnDef { key: string; label: string; width: number; align?: "right" }

export const DEFAULT_LEDGER_COLUMNS: readonly LedgerColumnDef[] = [
  { key: "sr", label: "Sr No.", width: 64 },
  { key: "date", label: "Date", width: 118 },
  { key: "reference", label: "Reference No.", width: 220 },
  { key: "description", label: "Description", width: 300 },
  { key: "type", label: "Transaction Type", width: 150 },
  { key: "debit", label: "Debit", width: 120, align: "right" },
  { key: "credit", label: "Credit", width: 120, align: "right" },
  { key: "balance", label: "Running Balance", width: 150, align: "right" },
  { key: "method", label: "Payment Method", width: 140 },
  { key: "remarks", label: "Remarks", width: 220 },
];
export const DEFAULT_LEDGER_KEYS = DEFAULT_LEDGER_COLUMNS.map((c) => c.key);

export const PARTY_TYPES = ["agent", "supplier", "customer"] as const;
export type PartyType = (typeof PARTY_TYPES)[number];
export const LEDGER_TYPES = [...PARTY_TYPES, "account"] as const;
export type LedgerType = (typeof LEDGER_TYPES)[number];

export const METHOD_LABEL: Record<string, string> = {
  cash: "Cash", bank_transfer: "Bank Transfer", online: "Online Payment", other: "Other",
};
export const KIND_LABEL: Record<string, string> = {
  general: "Journal", opening: "Opening Balance", receipt: "Receipt", payment: "Payment", transfer: "Transfer",
  deposit: "Deposit", withdrawal: "Withdrawal", income: "Income", expense: "Expense", sale: "Sale",
  purchase: "Purchase", adjustment: "Adjustment", reversal: "Reversal",
};
