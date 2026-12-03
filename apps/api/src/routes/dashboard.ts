import { Hono } from "hono";
import { financialYear } from "@tabeer/core";
import type { AppEnv } from "../env";
import { requireAuth, requirePerm } from "../auth";
import { isRealDate, todayUTC } from "../posting";

export const dashboardRoutes = new Hono<AppEnv>();
dashboardRoutes.use("*", requireAuth);

/** Every number here is a query over the journal / invoices. Nothing is stored or hard-coded. */
dashboardRoutes.get("/", requirePerm("dashboard.view"), async (c) => {
  const db = c.env.DB; const q = c.req.query(); const fy = financialYear(todayUTC());
  const from = q.from || fy.start; const to = q.to || todayUTC();
  if (!isRealDate(from) || !isRealDate(to)) return c.json({ error: "Invalid date (use YYYY-MM-DD)" }, 400);
  if (from > to) return c.json({ error: "Start date must not be after end date" }, 400);
  const one = async <T,>(sql: string, ...b: unknown[]) => (await db.prepare(sql).bind(...b).first<T>())!;
  const party = (type: string, sign: 1 | -1) => one<{ n: number }>(
    `SELECT COALESCE(SUM(${sign === 1 ? "l.debit - l.credit" : "l.credit - l.debit"}),0) AS n FROM journal_lines l JOIN journal_entries e ON e.id = l.entry_id WHERE l.party_type = ? AND e.entry_date <= ?`, type, to);
  const money = (st: string) => one<{ n: number }>(
    "SELECT COALESCE(SUM(l.debit - l.credit),0) AS n FROM journal_lines l JOIN journal_entries e ON e.id = l.entry_id JOIN chart_of_accounts a ON a.id = l.account_id WHERE a.subtype = ? AND e.entry_date <= ?", st, to);
  const pl = (type: string, expr: string) => one<{ n: number }>(
    `SELECT COALESCE(SUM(${expr}),0) AS n FROM journal_lines l JOIN journal_entries e ON e.id = l.entry_id JOIN chart_of_accounts a ON a.id = l.account_id WHERE a.type = ? AND e.entry_date BETWEEN ? AND ?`, type, from, to);
  const pending = (kind: string) => one<{ n: number }>(
    `SELECT COALESCE(SUM(i.total - (
        COALESCE((SELECT SUM(r.amount) FROM receipts r JOIN journal_entries e2 ON e2.id = r.journal_entry_id WHERE r.invoice_id = i.id AND e2.status = 'posted'),0)
      + COALESCE((SELECT SUM(p.amount) FROM payments p JOIN journal_entries e3 ON e3.id = p.journal_entry_id WHERE p.invoice_id = i.id AND e3.status = 'posted'),0))),0) AS n
       FROM invoices i JOIN journal_entries e ON e.id = i.journal_entry_id WHERE i.kind = ? AND e.status = 'posted' AND i.invoice_date <= ?`, kind, to);

  const [sales, agent, supplier, customer, cash, bank, income, expenses, pr, pp] = await Promise.all([
    one<{ n: number }>("SELECT COALESCE(SUM(total_amount),0) AS n FROM journal_entries WHERE kind = 'sale' AND status = 'posted' AND entry_date BETWEEN ? AND ?", from, to),
    party("agent", 1), party("supplier", -1), party("customer", 1), money("cash"), money("bank"),
    pl("revenue", "l.credit - l.debit"), pl("expense", "l.debit - l.credit"), pending("sales"), pending("purchase"),
  ]);

  const { results: monthRows } = await db.prepare(
    `SELECT substr(e.entry_date,1,7) AS month, a.type, SUM(CASE WHEN a.type='revenue' THEN l.credit - l.debit ELSE l.debit - l.credit END) AS amount
       FROM journal_lines l JOIN journal_entries e ON e.id = l.entry_id JOIN chart_of_accounts a ON a.id = l.account_id
      WHERE a.type IN ('revenue','expense') AND e.entry_date BETWEEN ? AND ? GROUP BY month, a.type ORDER BY month`,
  ).bind(from, to).all<{ month: string; type: string; amount: number }>();
  const months = [...new Set(monthRows.map((r) => r.month))].map((m) => {
    const inc = monthRows.find((r) => r.month === m && r.type === "revenue")?.amount ?? 0; const exp = monthRows.find((r) => r.month === m && r.type === "expense")?.amount ?? 0;
    return { month: m, income: inc, expenses: exp, net: inc - exp };
  });

  const { results: recent } = await db.prepare(
    "SELECT e.id, e.entry_no AS no, e.entry_date AS date, e.kind, e.description, e.total_amount AS amount, e.status FROM journal_entries e ORDER BY e.id DESC LIMIT 10").all();
  const { results: topAgents } = await db.prepare(
    `SELECT a.id, a.code, a.name, COALESCE(SUM(CASE WHEN e.kind='sale' AND e.status='posted' AND e.entry_date BETWEEN ? AND ? THEN l.debit ELSE 0 END),0) AS sales,
            COALESCE(SUM(l.debit - l.credit),0) AS outstanding
       FROM agents a JOIN journal_lines l ON l.party_type='agent' AND l.party_id = a.id JOIN journal_entries e ON e.id = l.entry_id AND e.entry_date <= ?
      GROUP BY a.id HAVING sales > 0 OR outstanding <> 0 ORDER BY sales DESC, outstanding DESC LIMIT 5`).bind(from, to, to).all();
  const { results: topSuppliers } = await db.prepare(
    `SELECT s.id, s.code, s.name, SUM(l.credit - l.debit) AS outstanding FROM suppliers s JOIN journal_lines l ON l.party_type='supplier' AND l.party_id = s.id
       JOIN journal_entries e ON e.id = l.entry_id AND e.entry_date <= ? GROUP BY s.id HAVING outstanding > 0 ORDER BY outstanding DESC LIMIT 5`).bind(to).all();
  const { results: daily } = await db.prepare(
    `SELECT entry_date AS date, COUNT(*) AS count, SUM(total_amount) AS amount FROM journal_entries
      WHERE status = 'posted' AND kind <> 'reversal' AND entry_date BETWEEN max(?, date(?, '-29 days')) AND ? GROUP BY entry_date ORDER BY entry_date`).bind(from, to, to).all();
  const { results: fys } = await db.prepare("SELECT label, start_date AS start, end_date AS end FROM accounting_periods ORDER BY start_date DESC").all();
  const fyList = [...new Map([...fys.map((f) => [(f as { label: string }).label, f]), [fy.label, { label: fy.label, start: fy.start, end: fy.end }]] as [string, unknown][]).values()];

  return c.json({
    from, to, financialYear: fy.label, financialYears: fyList,
    totals: { sales: sales.n, receivables: agent.n + customer.n, payables: supplier.n, agentOutstanding: agent.n, supplierOutstanding: supplier.n, customerOutstanding: customer.n,
      cashInHand: cash.n, bankBalance: bank.n, income: income.n, expenses: expenses.n, netProfit: income.n - expenses.n, pendingReceipts: pr.n, pendingPayments: pp.n },
    months, recent, topAgents, topSuppliers, daily,
  });
});
