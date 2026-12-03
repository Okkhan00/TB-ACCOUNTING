import { Hono } from "hono";
import { financialYear } from "@tabeer/core";
import type { AppEnv } from "../env";
import { requireAuth, requirePerm } from "../auth";
import { isRealDate, todayUTC } from "../posting";

type Cell = string | number | boolean | null;
type Row = Record<string, Cell>;
interface Col { key: string; label: string; type: "text" | "date" | "money" | "balance"; width: number }
interface Report { id: string; title: string; subtitle: string; columns: Col[]; rows: Row[]; totals?: Record<string, number>; checks?: { label: string; ok: boolean }[]; truncated?: boolean }
interface P { from: string; to: string; accountId: number | null; q: string; db: D1Database }

const ROW_CAP = 5000;
const T = (key: string, label: string, width = 150): Col => ({ key, label, type: "text", width });
const D = (key: string, label: string): Col => ({ key, label, type: "date", width: 100 });
const M = (key: string, label: string): Col => ({ key, label, type: "money", width: 120 });
const B = (key: string, label: string): Col => ({ key, label, type: "balance", width: 130 });
const like = (q: string) => `%${q}%`;
const side = (n: number) => (n >= 0 ? n : -n);
void side;

/** Account balances from journal lines, with optional date window. */
async function accountTotals(db: D1Database, from: string | null, to: string, types: string[], q = "") {
  const { results } = await db.prepare(
    `SELECT a.id, a.code, a.name, a.type, COALESCE(SUM(jl.debit),0) AS debit, COALESCE(SUM(jl.credit),0) AS credit
       FROM chart_of_accounts a
       LEFT JOIN (SELECT l.* FROM journal_lines l JOIN journal_entries je ON je.id = l.entry_id WHERE je.entry_date <= ? ${from ? "AND je.entry_date >= ?" : ""}) jl ON jl.account_id = a.id
      WHERE a.type IN (${types.map(() => "?").join(",")}) ${q ? "AND (a.name LIKE ? OR a.code LIKE ?)" : ""}
      GROUP BY a.id HAVING debit <> 0 OR credit <> 0 ORDER BY a.code`,
  ).bind(...(from ? [to, from] : [to]), ...types, ...(q ? [like(q), like(q)] : [])).all<{ id: number; code: string; name: string; type: string; debit: number; credit: number }>();
  return results;
}

async function profitAndLoss(p: P): Promise<Report> {
  const rows = await accountTotals(p.db, p.from, p.to, ["revenue", "expense"], p.q);
  const out: Row[] = []; let rev = 0, exp = 0;
  out.push({ name: "REVENUE", _bold: true });
  for (const r of rows.filter((x) => x.type === "revenue")) { const v = r.credit - r.debit; rev += v; out.push({ code: r.code, name: r.name, amount: v }); }
  out.push({ name: "Total revenue", amount: rev, _bold: true });
  out.push({ name: "EXPENSES", _bold: true });
  for (const r of rows.filter((x) => x.type === "expense")) { const v = r.debit - r.credit; exp += v; out.push({ code: r.code, name: r.name, amount: v }); }
  out.push({ name: "Total expenses", amount: exp, _bold: true });
  out.push({ name: rev - exp >= 0 ? "NET PROFIT" : "NET LOSS", amount: rev - exp, _bold: true });
  return { id: "profit-loss", title: "Profit & Loss", subtitle: `${p.from} to ${p.to}`, columns: [T("code", "Code", 80), T("name", "Account", 320), M("amount", "Amount")], rows: out, totals: { revenue: rev, expenses: exp, net: rev - exp } };
}

async function balanceSheet(p: P): Promise<Report> {
  const rows = await accountTotals(p.db, null, p.to, ["asset", "liability", "equity", "revenue", "expense"]);
  const out: Row[] = []; let assets = 0, liab = 0, eq = 0, profit = 0;
  const part = (title: string, type: string, sign: 1 | -1) => {
    out.push({ name: title, _bold: true }); let t = 0;
    for (const r of rows.filter((x) => x.type === type)) { const v = sign * (r.debit - r.credit); t += v; out.push({ code: r.code, name: r.name, amount: v }); }
    out.push({ name: `Total ${title.toLowerCase()}`, amount: t, _bold: true }); return t;
  };
  assets = part("ASSETS", "asset", 1); liab = part("LIABILITIES", "liability", -1); eq = part("EQUITY", "equity", -1);
  profit = rows.filter((r) => r.type === "revenue").reduce((s, r) => s + r.credit - r.debit, 0) - rows.filter((r) => r.type === "expense").reduce((s, r) => s + r.debit - r.credit, 0);
  out.push({ name: "Profit / (loss) not yet closed to equity", amount: profit });
  out.push({ name: "Total liabilities + equity", amount: liab + eq + profit, _bold: true });
  return { id: "balance-sheet", title: "Balance Sheet", subtitle: `As at ${p.to}`, columns: [T("code", "Code", 80), T("name", "Account", 320), M("amount", "Amount")], rows: out,
    totals: { assets, liabilities: liab, equity: eq + profit }, checks: [{ label: "Assets = Liabilities + Equity", ok: assets === liab + eq + profit }] };
}

async function trialBalance(p: P): Promise<Report> {
  const rows = await accountTotals(p.db, p.from, p.to, ["asset", "liability", "equity", "revenue", "expense"], p.q);
  let dr = 0, cr = 0;
  const out: Row[] = rows.map((r) => { const n = r.debit - r.credit; const d = n > 0 ? n : 0, c = n < 0 ? -n : 0; dr += d; cr += c; return { code: r.code, name: r.name, type: r.type, debit: d, credit: c }; });
  out.push({ name: "TOTAL", debit: dr, credit: cr, _bold: true });
  return { id: "trial-balance", title: "Trial Balance", subtitle: `${p.from} to ${p.to}`, columns: [T("code", "Code", 80), T("name", "Account", 280), T("type", "Type", 90), M("debit", "Debit"), M("credit", "Credit")], rows: out, totals: { debit: dr, credit: cr }, checks: [{ label: "Total debit = total credit", ok: dr === cr }] };
}

/** Lines for one or more accounts with opening balance, used by ledgers / books / statements. */
async function bookLines(p: P, where: string, binds: unknown[], title: string, id: string): Promise<Report> {
  const open = (await p.db.prepare(`SELECT COALESCE(SUM(l.debit - l.credit),0) AS n FROM journal_lines l JOIN journal_entries je ON je.id = l.entry_id JOIN chart_of_accounts a ON a.id = l.account_id WHERE ${where} AND je.entry_date < ?`).bind(...binds, p.from).first<{ n: number }>())!.n;
  const { results } = await p.db.prepare(
    `SELECT je.entry_date AS date, je.entry_no AS no, je.description, a.code AS acode, a.name AS aname, l.debit, l.credit, je.status
       FROM journal_lines l JOIN journal_entries je ON je.id = l.entry_id JOIN chart_of_accounts a ON a.id = l.account_id
      WHERE ${where} AND je.entry_date >= ? AND je.entry_date <= ? ${p.q ? "AND (je.description LIKE ? OR je.entry_no LIKE ?)" : ""}
      ORDER BY je.entry_date, je.id, l.line_no LIMIT ${ROW_CAP + 1}`,
  ).bind(...binds, p.from, p.to, ...(p.q ? [like(p.q), like(p.q)] : [])).all<{ date: string; no: string; description: string; acode: string; aname: string; debit: number; credit: number; status: string }>();
  const truncated = results.length > ROW_CAP; const lines = results.slice(0, ROW_CAP);
  let run = open, dr = 0, cr = 0;
  const out: Row[] = [{ description: "Opening balance", balance: open, _bold: true }];
  for (const r of lines) { run += r.debit - r.credit; dr += r.debit; cr += r.credit; out.push({ date: r.date, no: r.no, account: `${r.acode} ${r.aname}`, description: r.description, debit: r.debit, credit: r.credit, balance: run }); }
  out.push({ description: "Totals / closing balance", debit: dr, credit: cr, balance: run, _bold: true });
  return { id, title, subtitle: `${p.from} to ${p.to}`, truncated, columns: [D("date", "Date"), T("no", "Entry", 130), T("account", "Account", 180), T("description", "Description", 300), M("debit", "Debit"), M("credit", "Credit"), B("balance", "Balance")],
    rows: out, totals: { opening: open, debit: dr, credit: cr, closing: run } };
}

async function outstanding(p: P, type: "agent" | "supplier" | "customer"): Promise<Report> {
  const table = { agent: "agents", supplier: "suppliers", customer: "customers" }[type]; const sign = type === "supplier" ? -1 : 1;
  const { results } = await p.db.prepare(
    `SELECT p.id, p.code, p.name, p.phone,
        COALESCE((SELECT SUM(l.debit - l.credit) FROM journal_lines l JOIN journal_entries je ON je.id = l.entry_id WHERE l.party_type = ? AND l.party_id = p.id AND je.entry_date < ?),0) AS opening,
        COALESCE((SELECT SUM(l.debit) FROM journal_lines l JOIN journal_entries je ON je.id = l.entry_id WHERE l.party_type = ? AND l.party_id = p.id AND je.entry_date BETWEEN ? AND ?),0) AS debit,
        COALESCE((SELECT SUM(l.credit) FROM journal_lines l JOIN journal_entries je ON je.id = l.entry_id WHERE l.party_type = ? AND l.party_id = p.id AND je.entry_date BETWEEN ? AND ?),0) AS credit
       FROM ${table} p ${p.q ? "WHERE p.name LIKE ? OR p.code LIKE ?" : ""} ORDER BY p.name`,
  ).bind(type, p.from, type, p.from, p.to, type, p.from, p.to, ...(p.q ? [like(p.q), like(p.q)] : [])).all<{ code: string; name: string; phone: string | null; opening: number; debit: number; credit: number }>();
  let to = 0, td = 0, tc = 0, tcl = 0;
  const out: Row[] = [];
  for (const r of results) {
    const op = sign * r.opening, cl = sign * (r.opening + r.debit - r.credit);
    if (!op && !r.debit && !r.credit && !cl) continue;
    to += op; td += r.debit; tc += r.credit; tcl += cl;
    out.push({ code: r.code, name: r.name, phone: r.phone, opening: op, debit: r.debit, credit: r.credit, closing: cl });
  }
  out.push({ name: "TOTAL", opening: to, debit: td, credit: tc, closing: tcl, _bold: true });
  const label = { agent: "Agent", supplier: "Supplier", customer: "Customer" }[type];
  return { id: `${type}-outstanding`, title: `${label} Outstanding`, subtitle: `${p.from} to ${p.to} — ${type === "supplier" ? "amount we owe" : "amount owed to us"}`,
    columns: [T("code", "Code", 80), T("name", "Name", 220), T("phone", "Phone", 120), M("opening", "Opening"), M("debit", "Debit"), M("credit", "Credit"), M("closing", "Outstanding")], rows: out, totals: { opening: to, closing: tcl } };
}

async function daily(p: P): Promise<Report> {
  const { results } = await p.db.prepare(
    `SELECT je.entry_date AS date, je.entry_no AS no, je.kind, je.description, je.total_amount AS amount, je.status,
            (SELECT COALESCE(a.name, s.name, cu.name) FROM journal_lines l LEFT JOIN agents a ON l.party_type='agent' AND a.id=l.party_id LEFT JOIN suppliers s ON l.party_type='supplier' AND s.id=l.party_id
               LEFT JOIN customers cu ON l.party_type='customer' AND cu.id=l.party_id WHERE l.entry_id = je.id AND l.party_type IS NOT NULL LIMIT 1) AS party
       FROM journal_entries je WHERE je.entry_date BETWEEN ? AND ? ${p.q ? "AND (je.description LIKE ? OR je.entry_no LIKE ?)" : ""}
        ${p.accountId ? "AND EXISTS (SELECT 1 FROM journal_lines l WHERE l.entry_id = je.id AND l.account_id = ?)" : ""}
      ORDER BY je.entry_date, je.id LIMIT ${ROW_CAP + 1}`,
  ).bind(p.from, p.to, ...(p.q ? [like(p.q), like(p.q)] : []), ...(p.accountId ? [p.accountId] : [])).all<Row & { amount: number; status: string }>();
  const truncated = results.length > ROW_CAP; const rows = results.slice(0, ROW_CAP);
  const total = rows.filter((r) => r.status === "posted").reduce((s, r) => s + r.amount, 0);
  return { id: "daily-transactions", title: "Daily Transactions", subtitle: `${p.from} to ${p.to}`, truncated,
    columns: [D("date", "Date"), T("no", "Entry", 130), T("kind", "Type", 90), T("party", "Party", 160), T("description", "Description", 300), M("amount", "Amount"), T("status", "Status", 80)],
    rows: [...rows, { description: "Total of posted entries", amount: total, _bold: true }], totals: { total } };
}

async function monthly(p: P, kind: "revenue" | "expense"): Promise<Report> {
  const sign = kind === "revenue" ? "credit - l.debit" : "debit - l.credit";
  const { results } = await p.db.prepare(
    `SELECT substr(je.entry_date,1,7) AS month, a.code, a.name, SUM(l.${sign}) AS amount
       FROM journal_lines l JOIN journal_entries je ON je.id = l.entry_id JOIN chart_of_accounts a ON a.id = l.account_id
      WHERE a.type = ? AND je.entry_date BETWEEN ? AND ? ${p.q ? "AND a.name LIKE ?" : ""} ${p.accountId ? "AND a.id = ?" : ""}
      GROUP BY month, a.id HAVING amount <> 0 ORDER BY month, a.code`,
  ).bind(kind, p.from, p.to, ...(p.q ? [like(p.q)] : []), ...(p.accountId ? [p.accountId] : [])).all<{ month: string; code: string; name: string; amount: number }>();
  const out: Row[] = []; let cur = ""; let sub = 0, grand = 0;
  const flush = () => { if (cur) out.push({ month: cur, name: "Month total", amount: sub, _bold: true }); };
  for (const r of results) { if (r.month !== cur) { flush(); cur = r.month; sub = 0; } sub += r.amount; grand += r.amount; out.push({ month: r.month, code: r.code, name: r.name, amount: r.amount }); }
  flush(); out.push({ name: "GRAND TOTAL", amount: grand, _bold: true });
  const t = kind === "revenue" ? "Monthly Income" : "Monthly Expenses";
  return { id: kind === "revenue" ? "monthly-income" : "monthly-expenses", title: t, subtitle: `${p.from} to ${p.to}`, columns: [T("month", "Month", 90), T("code", "Code", 80), T("name", "Account", 300), M("amount", "Amount")], rows: out, totals: { total: grand } };
}

async function vouchers(p: P, kind: "receipt" | "payment"): Promise<Report> {
  const tbl = kind === "receipt" ? "receipts" : "payments"; const no = kind === "receipt" ? "receipt_no" : "payment_no";
  const { results } = await p.db.prepare(
    `SELECT v.${no} AS no, je.entry_date AS date, COALESCE(a.name, s.name, cu.name, 'Other') AS party, v.method, je.description, v.amount, je.status
       FROM ${tbl} v JOIN journal_entries je ON je.id = v.journal_entry_id
       LEFT JOIN agents a ON v.party_type='agent' AND a.id=v.party_id LEFT JOIN suppliers s ON v.party_type='supplier' AND s.id=v.party_id LEFT JOIN customers cu ON v.party_type='customer' AND cu.id=v.party_id
      WHERE je.entry_date BETWEEN ? AND ? ${p.q ? "AND (v." + no + " LIKE ? OR je.description LIKE ? OR COALESCE(a.name, s.name, cu.name, '') LIKE ?)" : ""}
        ${p.accountId ? "AND EXISTS (SELECT 1 FROM journal_lines l WHERE l.entry_id = je.id AND l.account_id = ?)" : ""}
      ORDER BY je.entry_date, v.id LIMIT ${ROW_CAP + 1}`,
  ).bind(p.from, p.to, ...(p.q ? [like(p.q), like(p.q), like(p.q)] : []), ...(p.accountId ? [p.accountId] : [])).all<Row & { amount: number; status: string }>();
  const truncated = results.length > ROW_CAP; const rows = results.slice(0, ROW_CAP);
  const total = rows.filter((r) => r.status === "posted").reduce((s, r) => s + r.amount, 0);
  const label = kind === "receipt" ? "Receipts Report" : "Payments Report";
  return { id: `${kind}s-report`, title: label, subtitle: `${p.from} to ${p.to}`, truncated, columns: [T("no", "Voucher", 140), D("date", "Date"), T("party", kind === "receipt" ? "Received from" : "Paid to", 180), T("method", "Method", 110), T("description", "Description", 280), M("amount", "Amount"), T("status", "Status", 80)],
    rows: [...rows, { description: "Total of posted vouchers", amount: total, _bold: true }], totals: { total } };
}

const BUILDERS: Record<string, (p: P) => Promise<Report>> = {
  "profit-loss": profitAndLoss, "balance-sheet": balanceSheet, "trial-balance": trialBalance,
  "general-ledger": (p) => bookLines(p, p.accountId ? "l.account_id = ?" : "1 = 1", p.accountId ? [p.accountId] : [], "General Ledger", "general-ledger"),
  "agent-outstanding": (p) => outstanding(p, "agent"), "supplier-outstanding": (p) => outstanding(p, "supplier"), "customer-outstanding": (p) => outstanding(p, "customer"),
  cashbook: (p) => bookLines(p, `a.subtype = 'cash' ${p.accountId ? "AND a.id = ?" : ""}`, p.accountId ? [p.accountId] : [], "Cashbook", "cashbook"),
  bankbook: (p) => bookLines(p, `a.subtype = 'bank' ${p.accountId ? "AND a.id = ?" : ""}`, p.accountId ? [p.accountId] : [], "Bankbook", "bankbook"),
  "daily-transactions": daily, "monthly-income": (p) => monthly(p, "revenue"), "monthly-expenses": (p) => monthly(p, "expense"),
  receipts: (p) => vouchers(p, "receipt"), payments: (p) => vouchers(p, "payment"),
  "account-statement": (p) => bookLines(p, "l.account_id = ?", [p.accountId ?? 0], "Account Statement", "account-statement"),
};
export const REPORT_LIST = [
  ["profit-loss", "Profit & Loss"], ["balance-sheet", "Balance Sheet"], ["trial-balance", "Trial Balance"], ["general-ledger", "General Ledger"],
  ["agent-outstanding", "Agent Outstanding"], ["supplier-outstanding", "Supplier Outstanding"], ["customer-outstanding", "Customer Outstanding"],
  ["cashbook", "Cashbook"], ["bankbook", "Bankbook"], ["daily-transactions", "Daily Transactions"], ["monthly-income", "Monthly Income"],
  ["monthly-expenses", "Monthly Expenses"], ["receipts", "Receipts Report"], ["payments", "Payments Report"], ["account-statement", "Account Statements"],
] as const;

export const reportRoutes = new Hono<AppEnv>();
reportRoutes.use("*", requireAuth);
reportRoutes.get("/", requirePerm("reports.view"), (c) => c.json({ reports: REPORT_LIST.map(([id, title]) => ({ id, title })) }));
reportRoutes.get("/:id", requirePerm("reports.view"), async (c) => {
  const build = BUILDERS[c.req.param("id")];
  if (!build) return c.json({ error: "Unknown report" }, 404);
  const q = c.req.query(); const fy = financialYear(todayUTC());
  const from = q.from || fy.start; const to = q.to || todayUTC();
  if (!isRealDate(from) || !isRealDate(to)) return c.json({ error: "Invalid date (use YYYY-MM-DD)" }, 400);
  if (from > to) return c.json({ error: "Start date must not be after end date" }, 400);
  const accountId = q.accountId ? Number(q.accountId) : null;
  if (q.accountId && !Number.isInteger(accountId)) return c.json({ error: "Invalid account" }, 400);
  if (c.req.param("id") === "account-statement" && !accountId) return c.json({ error: "Choose an account for the statement" }, 400);
  return c.json(await build({ from, to, accountId, q: (q.q ?? "").slice(0, 100), db: c.env.DB }));
});
