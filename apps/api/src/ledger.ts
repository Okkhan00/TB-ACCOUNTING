import { runningBalance } from "@tabeer/core";

export interface LedgerFilter {
  accountId?: number;
  partyType?: "agent" | "supplier" | "customer";
  partyId?: number;
  from?: string;
  to?: string;
}

export interface LedgerRow {
  lineId: number; entryId: number; entryNo: string; date: string; description: string; kind: string;
  referenceNo: string | null; paymentMethod: string | null; notes: string | null; status: string;
  accountId: number; accountCode: string; accountName: string; debit: number; credit: number; memo: string | null;
  balance: number; side: "Dr" | "Cr";
}

/** Generic ledger: all lines for an account and/or a party, with opening balance and running balance. */
export async function getLedger(db: D1Database, f: LedgerFilter) {
  const where: string[] = []; const binds: unknown[] = [];
  if (f.accountId) { where.push("jl.account_id = ?"); binds.push(f.accountId); }
  if (f.partyType && f.partyId) { where.push("jl.party_type = ? AND jl.party_id = ?"); binds.push(f.partyType, f.partyId); }
  if (!where.length) throw new Error("ledger needs an account or a party");
  const base = where.join(" AND ");

  let opening = 0;
  if (f.from) {
    const o = await db.prepare(
      `SELECT COALESCE(SUM(jl.debit),0) - COALESCE(SUM(jl.credit),0) AS net
         FROM journal_lines jl JOIN journal_entries je ON je.id = jl.entry_id WHERE ${base} AND je.entry_date < ?`,
    ).bind(...binds, f.from).first<{ net: number }>();
    opening = o!.net;
  }
  const rangeSql: string[] = []; const rb: unknown[] = [];
  if (f.from) { rangeSql.push("je.entry_date >= ?"); rb.push(f.from); }
  if (f.to) { rangeSql.push("je.entry_date <= ?"); rb.push(f.to); }
  const { results } = await db.prepare(
    `SELECT jl.id AS lineId, je.id AS entryId, je.entry_no AS entryNo, je.entry_date AS date, je.description, je.kind,
            je.reference_no AS referenceNo, je.payment_method AS paymentMethod, je.notes, je.status,
            jl.account_id AS accountId, a.code AS accountCode, a.name AS accountName, jl.debit, jl.credit, jl.memo
       FROM journal_lines jl JOIN journal_entries je ON je.id = jl.entry_id JOIN chart_of_accounts a ON a.id = jl.account_id
      WHERE ${base} ${rangeSql.length ? "AND " + rangeSql.join(" AND ") : ""}
      ORDER BY je.entry_date, je.id, jl.line_no LIMIT 20000`,
  ).bind(...binds, ...rb).all<Omit<LedgerRow, "balance" | "side">>();

  const rows = runningBalance(opening, results) as LedgerRow[];
  const totalDebit = results.reduce((s, r) => s + r.debit, 0);
  const totalCredit = results.reduce((s, r) => s + r.credit, 0);
  const closing = opening + totalDebit - totalCredit;
  return {
    opening: { amount: Math.abs(opening), side: (opening >= 0 ? "Dr" : "Cr") as "Dr" | "Cr" },
    rows, totalDebit, totalCredit,
    closing: { amount: Math.abs(closing), side: (closing >= 0 ? "Dr" : "Cr") as "Dr" | "Cr" },
  };
}
