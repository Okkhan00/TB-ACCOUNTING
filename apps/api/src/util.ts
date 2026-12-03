export async function accountIdByCode(db: D1Database, code: string): Promise<number> {
  const r = await db.prepare("SELECT id FROM chart_of_accounts WHERE code = ?").bind(code).first<{ id: number }>();
  if (!r) throw new Error(`System account ${code} is missing`);
  return r.id;
}

export interface CashBankAcc { id: number; code: string; name: string; subtype: "cash" | "bank"; is_active: number }
export async function getCashBank(db: D1Database, id: number): Promise<CashBankAcc | null> {
  return db.prepare("SELECT id, code, name, subtype, is_active FROM chart_of_accounts WHERE id = ? AND subtype IN ('cash','bank')").bind(id).first<CashBankAcc>();
}
export async function accountBalance(db: D1Database, accountId: number): Promise<number> {
  const r = await db.prepare("SELECT COALESCE(SUM(debit),0) - COALESCE(SUM(credit),0) AS n FROM journal_lines WHERE account_id = ?").bind(accountId).first<{ n: number }>();
  return r!.n;
}
/** Next free numeric account code inside [lo, hi]. */
export async function nextCode(db: D1Database, lo: number, hi: number): Promise<string | null> {
  const r = await db.prepare("SELECT MAX(CAST(code AS INTEGER)) AS m FROM chart_of_accounts WHERE CAST(code AS INTEGER) BETWEEN ? AND ?").bind(lo, hi).first<{ m: number | null }>();
  const n = r!.m === null ? lo : r!.m + 1;
  return n > hi ? null : String(n);
}
export const fyOf = (label: string) => label.replace(/^FY/, "");
