import { describe, it, expect, beforeAll } from "vitest";
import { SELF } from "cloudflare:test";
import { env } from "cloudflare:workers";

const H = { "Content-Type": "application/json", "X-Requested-With": "tabeer" };
const PW = "Str0ngPassword!";
const call = (method: string, path: string, cookie: string, body?: unknown) =>
  SELF.fetch(`http://localhost${path}`, { method, headers: { ...H, Cookie: cookie }, body: body === undefined ? undefined : JSON.stringify(body) });
const post = (p: string, c: string, b: unknown) => call("POST", p, c, b);
const get = (p: string, c: string) => call("GET", p, c);
const DB = (env as unknown as { DB: D1Database }).DB;
const R = "from=2026-07-01&to=2026-12-31";

let admin = "", acct = "", staff = "";
let cash = 0, bank = 0, rev = 0, rev2 = 0, exp = 0, agent = 0, supplier = 0, customer = 0;

async function login(email: string) {
  const r = await SELF.fetch("http://localhost/api/auth/login", { method: "POST", headers: H, body: JSON.stringify({ email, password: PW }) });
  return (r.headers.get("set-cookie") ?? "").split(";")[0];
}
async function mkUser(role: string) {
  const email = `${role.toLowerCase()}@t.pk`;
  await post("/api/users", admin, { email, fullName: `${role} User`, role, password: PW });
  return login(email);
}
const report = async (id: string, extra = "") => (await (await get(`/api/reports/${id}?${R}${extra}`, acct)).json()) as any;
const sale = (b: object = {}) => post("/api/invoices", acct, { kind: "sales", partyType: "agent", partyId: agent, date: "2026-12-01", items: [{ description: "LHE-JED ticket", quantity: 2, unitPrice: 5000000, accountId: rev }, { description: "Visa", quantity: 1, unitPrice: 1500000, accountId: rev2 }], ...b });

beforeAll(async () => {
  await SELF.fetch("http://localhost/api/bootstrap", { method: "POST", headers: { ...H, "X-Bootstrap-Secret": "test-bootstrap-secret-0123456789" }, body: JSON.stringify({ email: "root@t.pk", fullName: "Root", password: PW }) });
  admin = await login("root@t.pk"); acct = await mkUser("ACCOUNTANT"); staff = await mkUser("STAFF");
  const l = await (await get("/api/lookups", admin)).json() as any;
  const by = (a: any[], n: string) => a.find((x: any) => x.name === n).id;
  cash = by(l.cashBank, "Main Cash"); bank = by(l.cashBank, "Bank Account 1"); rev = by(l.revenue, "Ticket Revenue"); exp = by(l.expense, "Office Rent");
  rev2 = l.revenue.find((x: any) => x.id !== rev).id;
  agent = (await (await post("/api/agents", acct, { name: "Agent A", creditLimit: 50000000 })).json() as any).id;
  supplier = (await (await post("/api/suppliers", acct, { name: "Supplier S", category: "hotel" })).json() as any).id;
  customer = (await (await get("/api/customers", acct)).json() as any).items[0].id;
});

describe("invoices", () => {
  let inv = 0, no = "";
  it("sales invoice posts one balanced entry, numbered SI-…, total = sum of lines", async () => {
    const r = await sale({ notes: "Group of 2" });
    expect(r.status).toBe(201); const j = await r.json() as any; inv = j.id; no = j.no;
    expect(no).toMatch(/^SI-2026-27-\d{5}$/); expect(j.total).toBe(11500000);
    const d = await (await get(`/api/invoices/${inv}`, acct)).json() as any;
    expect(d.invoice).toMatchObject({ total: 11500000, paid: 0, outstanding: 11500000, payStatus: "unpaid", partyName: "Agent A", kind: "sales" });
    expect(d.items.length).toBe(2); expect(d.items[0]).toMatchObject({ quantity: 2, amount: 10000000 });
    const bal = (await DB.prepare("SELECT SUM(debit-credit) AS n FROM journal_lines WHERE party_type='agent' AND party_id=?").bind(agent).first<any>()).n;
    expect(bal).toBe(11500000);
  });
  it("partial then full payment updates paid / status; overpayment rejected; receipt linked", async () => {
    const pay = (amount: number, extra = {}) => post(`/api/invoices/${inv}/payments`, acct, { date: "2026-12-02", amount, accountId: cash, method: "cash", ...extra });
    expect((await pay(4000000)).status).toBe(201);
    let d = await (await get(`/api/invoices/${inv}`, acct)).json() as any;
    expect(d.invoice).toMatchObject({ paid: 4000000, outstanding: 7500000, payStatus: "partial" });
    expect(d.payments[0].no).toMatch(/^RV-/);
    expect((await pay(7500001)).status).toBe(400);
    expect((await pay(7500000)).status).toBe(201);
    d = await (await get(`/api/invoices/${inv}`, acct)).json() as any;
    expect(d.invoice).toMatchObject({ outstanding: 0, payStatus: "paid" });
    expect((await pay(1)).status).toBe(400);
  });
  it("cannot void while payments exist; void after reversing payments; voided shows 0 outstanding", async () => {
    expect((await post(`/api/invoices/${inv}/void`, acct, { reason: "mistake" })).status).toBe(409);
    const d = await (await get(`/api/invoices/${inv}`, acct)).json() as any;
    expect(d.payments.length).toBe(2);
    const entries = (await DB.prepare("SELECT journal_entry_id AS id FROM receipts WHERE invoice_id=?").bind(inv).all<any>()).results;
    for (const e of entries) expect((await post(`/api/journal/${e.id}/reverse`, acct, { reason: "undo" })).status).toBe(201);
    expect(((await (await get(`/api/invoices/${inv}`, acct)).json()) as any).invoice.paid).toBe(0);
    expect((await post(`/api/invoices/${inv}/void`, acct, { reason: "issued by mistake" })).status).toBe(201);
    const v = ((await (await get(`/api/invoices/${inv}`, acct)).json()) as any).invoice;
    expect(v).toMatchObject({ status: "void", outstanding: 0, payStatus: "void" });
    expect((await post(`/api/invoices/${inv}/void`, acct, { reason: "again" })).status).toBe(409);
    expect((await post(`/api/invoices/${inv}/payments`, acct, { date: "2026-12-02", amount: 1, accountId: cash, method: "cash" })).status).toBe(409);
    expect((await DB.prepare("SELECT SUM(debit-credit) AS n FROM journal_lines WHERE party_type='agent' AND party_id=?").bind(agent).first<any>()).n).toBe(0);
  });
  it("purchase invoice uses supplier and expense accounts; payment is a PV", async () => {
    const r = await post("/api/invoices", acct, { kind: "purchase", partyType: "supplier", partyId: supplier, date: "2026-12-03", dueDate: "2026-12-30", items: [{ description: "Hotel Makkah", quantity: 1, unitPrice: 8000000, accountId: exp }] });
    expect(r.status).toBe(201); const j = await r.json() as any; expect(j.no).toMatch(/^PI-/);
    const p = await post(`/api/invoices/${j.id}/payments`, acct, { date: "2026-12-04", amount: 3000000, accountId: bank, method: "bank_transfer" });
    expect(p.status).toBe(201);
    expect(((await p.json()) as any).entryNo).toMatch(/^PV-/);
    expect((await DB.prepare("SELECT SUM(credit-debit) AS n FROM journal_lines WHERE party_type='supplier' AND party_id=?").bind(supplier).first<any>()).n).toBe(5000000);
  });
  it("validates party kind, accounts, dates, totals, idempotency, credit limit and permissions", async () => {
    expect((await sale({ partyType: "supplier", partyId: supplier })).status).toBe(400);
    expect((await sale({ items: [{ description: "x", quantity: 1, unitPrice: 100, accountId: exp }] })).status).toBe(400);
    expect((await sale({ items: [{ description: "x", quantity: 1, unitPrice: 0, accountId: rev }] })).status).toBe(400);
    expect((await sale({ items: [] })).status).toBe(400);
    expect((await sale({ items: [{ description: "x", quantity: 1.5, unitPrice: 100, accountId: rev }] })).status).toBe(400);
    expect((await sale({ date: "2026-13-40" })).status).toBe(400);
    expect((await sale({ dueDate: "2026-11-01" })).status).toBe(400);
    expect((await sale({ partyId: 99999 })).status).toBe(404);
    const key = "invoice-key-0123456789ab";
    const a = await sale({ idempotencyKey: key }); const b = await sale({ idempotencyKey: key });
    expect([a.status, b.status]).toEqual([201, 200]);
    expect((await DB.prepare("SELECT COUNT(*) AS n FROM invoices WHERE journal_entry_id = (SELECT id FROM journal_entries WHERE idempotency_key=?)").bind(key).first<any>()).n).toBe(1);
    const big = await sale({ items: [{ description: "Umrah package", quantity: 1, unitPrice: 99999999999, accountId: rev }] });
    expect(big.status).toBe(409); expect(((await big.json()) as any).code).toBe("CREDIT_LIMIT");
    expect((await sale({}, ) ).status).toBe(201);
    const cu = await post("/api/invoices", staff, { kind: "sales", partyType: "customer", partyId: customer, date: "2026-12-05", items: [{ description: "Walk-in ticket", quantity: 1, unitPrice: 25000, accountId: rev }] });
    expect(cu.status).toBe(201);   // staff may create invoices
    expect((await post(`/api/invoices/${((await cu.json()) as any).id}/void`, staff, { reason: "no way" })).status).toBe(403);
    expect((await get("/api/invoices", "")).status).toBe(401);
  });
  it("lists with filters; totals exclude void", async () => {
    const all = await (await get("/api/invoices", acct)).json() as any;
    expect(all.items.some((i: any) => i.status === "void")).toBe(true);
    expect(all.total).toBe(all.items.filter((i: any) => i.status !== "void").reduce((s: number, i: any) => s + i.total, 0));
    expect(((await (await get("/api/invoices?kind=purchase", acct)).json()) as any).items.every((i: any) => i.kind === "purchase")).toBe(true);
    expect(((await (await get("/api/invoices?status=void", acct)).json()) as any).items.length).toBe(1);
    expect(((await (await get("/api/invoices?q=Supplier", acct)).json()) as any).items.length).toBe(1);
  });
  it("the books stay balanced", async () => {
    expect(((await (await get("/api/trial-balance?to=2026-12-31", admin)).json()) as any).balanced).toBe(true);
  });
});

describe("financial reports reconcile with the books", () => {
  beforeAll(async () => {
    await post("/api/ie/expenses", acct, { date: "2026-12-06", amount: 123400, categoryAccountId: exp, accountId: cash, method: "cash", description: "Rent top-up" });
    await post("/api/ie/income", acct, { date: "2026-11-15", amount: 55500, categoryAccountId: rev, accountId: bank, method: "bank_transfer", description: "Commission" });
    await post("/api/cash-bank/transfer", acct, { date: "2026-12-07", fromAccountId: cash, toAccountId: bank, amount: 10000 });
  });
  it("lists exactly 15 reports; needs reports.view; unknown id is 404", async () => {
    expect(((await (await get("/api/reports", acct)).json()) as any).reports.length).toBe(15);
    expect((await get("/api/reports", staff)).status).toBe(403);
    expect((await get("/api/reports/nope", acct)).status).toBe(404);
    expect((await get("/api/reports/trial-balance?from=2026-12-31&to=2026-01-01", acct)).status).toBe(400);
    expect((await get("/api/reports/trial-balance?from=bad", acct)).status).toBe(400);
  });
  it("every report runs and returns consistent columns", async () => {
    const ids = ((await (await get("/api/reports", acct)).json()) as any).reports.map((r: any) => r.id);
    for (const id of ids) {
      const extra = id === "account-statement" ? `&accountId=${cash}` : "";
      const r = await get(`/api/reports/${id}?${R}${extra}`, acct);
      expect(r.status, id).toBe(200);
      const j = await r.json() as any;
      expect(j.columns.length, id).toBeGreaterThan(2);
      expect(j.rows.length, id).toBeGreaterThan(0);
    }
    expect((await get(`/api/reports/account-statement?${R}`, acct)).status).toBe(400);
  });
  it("trial balance balances; P&L net equals revenue minus expenses; balance sheet balances", async () => {
    const tb = await report("trial-balance");
    expect(tb.totals.debit).toBe(tb.totals.credit); expect(tb.checks[0].ok).toBe(true);
    const pl = await report("profit-loss");
    expect(pl.totals.net).toBe(pl.totals.revenue - pl.totals.expenses);
    const dbNet = (await DB.prepare("SELECT COALESCE(SUM(CASE WHEN a.type='revenue' THEN l.credit-l.debit WHEN a.type='expense' THEN l.credit-l.debit END),0) AS n FROM journal_lines l JOIN chart_of_accounts a ON a.id=l.account_id WHERE a.type IN ('revenue','expense')").first<any>()).n;
    expect(pl.totals.net).toBe(dbNet);
    const bs = await report("balance-sheet");
    expect(bs.checks[0].ok).toBe(true); expect(bs.totals.assets).toBe(bs.totals.liabilities + bs.totals.equity);
  });
  it("outstanding reports match party balances and control accounts", async () => {
    const ag = await report("agent-outstanding");
    const total = ag.rows.at(-1).closing;
    const ctl = (await DB.prepare("SELECT COALESCE(SUM(debit-credit),0) AS n FROM journal_lines WHERE party_type='agent'").first<any>()).n;
    expect(total).toBe(ctl);
    const su = await report("supplier-outstanding");
    expect(su.rows.find((r: any) => r.name === "Supplier S").closing).toBe(5000000);
    const cu = await report("customer-outstanding");
    expect(cu.rows.at(-1).closing).toBe(25000);
    expect((await report("agent-outstanding", "&q=zzz")).rows.length).toBe(1);
  });
  it("cashbook / bankbook / account statement closing balances equal the ledger", async () => {
    const cb = await report("cashbook"); const bb = await report("bankbook");
    const sum = async (st: string) => (await DB.prepare("SELECT COALESCE(SUM(l.debit-l.credit),0) AS n FROM journal_lines l JOIN chart_of_accounts a ON a.id=l.account_id WHERE a.subtype=?").bind(st).first<any>()).n;
    expect(cb.totals.closing).toBe(await sum("cash")); expect(bb.totals.closing).toBe(await sum("bank"));
    const st = await report("account-statement", `&accountId=${bank}`);
    expect(st.totals.closing).toBe((await DB.prepare("SELECT COALESCE(SUM(debit-credit),0) AS n FROM journal_lines WHERE account_id=?").bind(bank).first<any>()).n);
    const gl = await report("general-ledger", `&accountId=${cash}`);
    expect(gl.totals.closing).toBe((await DB.prepare("SELECT COALESCE(SUM(debit-credit),0) AS n FROM journal_lines WHERE account_id=?").bind(cash).first<any>()).n);
  });
  it("opening balance respects the start date", async () => {
    const st = await get(`/api/reports/account-statement?from=2026-12-07&to=2026-12-31&accountId=${bank}`, acct);
    const j = await st.json() as any;
    expect(j.totals.opening).toBe(55500 - 3000000);   // income received, supplier paid from this account before the start date
    expect(j.totals.opening + j.totals.debit - j.totals.credit).toBe(j.totals.closing);
  });
  it("monthly, receipts, payments and daily reports match their sources", async () => {
    const mi = await report("monthly-income");
    expect(mi.rows.some((r: any) => r.month === "2026-11")).toBe(true);
    const me = await report("monthly-expenses"); expect(me.totals.total).toBe((await report("profit-loss")).totals.expenses);
    const rc = await report("receipts");
    const dbRc = (await DB.prepare("SELECT COALESCE(SUM(r.amount),0) AS n FROM receipts r JOIN journal_entries e ON e.id=r.journal_entry_id WHERE e.status='posted'").first<any>()).n;
    expect(rc.totals.total).toBe(dbRc);
    const py = await report("payments");
    expect(py.totals.total).toBe((await DB.prepare("SELECT COALESCE(SUM(p.amount),0) AS n FROM payments p JOIN journal_entries e ON e.id=p.journal_entry_id WHERE e.status='posted'").first<any>()).n);
    const dl = await report("daily-transactions");
    expect(dl.rows.length).toBeGreaterThan(5);
    expect((await report("daily-transactions", "&q=Rent top-up")).rows.length).toBe(2);
    const narrow = await get("/api/reports/daily-transactions?from=2026-12-06&to=2026-12-06", acct);
    expect(((await narrow.json()) as any).rows.filter((r: any) => r.no).length).toBe(1);
  });
});
