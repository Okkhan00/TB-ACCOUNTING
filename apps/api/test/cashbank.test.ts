import { describe, it, expect, beforeAll } from "vitest";
import { SELF } from "cloudflare:test";
import { env } from "cloudflare:workers";

const H = { "Content-Type": "application/json", "X-Requested-With": "tabeer" };
const PW = "Str0ngPassword!";
const call = (method: string, path: string, cookie: string, body?: unknown) =>
  SELF.fetch(`http://localhost${path}`, { method, headers: { ...H, Cookie: cookie }, body: body === undefined ? undefined : JSON.stringify(body) });
const post = (p: string, c: string, b: unknown) => call("POST", p, c, b);
const get = (p: string, c: string) => call("GET", p, c);
const E = env as unknown as { DB: D1Database; FILES: R2Bucket };
const DB = E.DB;

let admin = "", acct = "", staff = "";
let mainCash = 0, bank1 = 0, rev = 0, exp = 0;
let hbl = 0, wallet = 0, petty = 0, agent = 0, supplier = 0;

async function login(email: string) {
  const r = await SELF.fetch("http://localhost/api/auth/login", { method: "POST", headers: H, body: JSON.stringify({ email, password: PW }) });
  return (r.headers.get("set-cookie") ?? "").split(";")[0];
}
async function mkUser(role: string) {
  const email = `${role.toLowerCase()}@t.pk`;
  await post("/api/users", admin, { email, fullName: `${role} User`, role, password: PW });
  return login(email);
}
const bal = async (id: number) => (await DB.prepare("SELECT COALESCE(SUM(debit),0)-COALESCE(SUM(credit),0) AS n FROM journal_lines WHERE account_id=?").bind(id).first<any>()).n as number;
const totalMoney = async () => (await DB.prepare("SELECT COALESCE(SUM(jl.debit),0)-COALESCE(SUM(jl.credit),0) AS n FROM journal_lines jl JOIN chart_of_accounts a ON a.id=jl.account_id WHERE a.subtype IN ('cash','bank')").first<any>()).n as number;
const income = (cookie: string, body: object = {}) => post("/api/ie/income", cookie, { date: "2026-12-01", amount: 1000, categoryAccountId: rev, accountId: mainCash, method: "cash", ...body });
const transfer = (body: object, cookie = acct) => post("/api/cash-bank/transfer", cookie, { date: "2026-12-02", ...body });

beforeAll(async () => {
  await SELF.fetch("http://localhost/api/bootstrap", { method: "POST", headers: { ...H, "X-Bootstrap-Secret": "test-bootstrap-secret-0123456789" }, body: JSON.stringify({ email: "root@t.pk", fullName: "Root", password: PW }) });
  admin = await login("root@t.pk"); acct = await mkUser("ACCOUNTANT"); staff = await mkUser("STAFF");
  const l = await (await get("/api/lookups", admin)).json() as any;
  const by = (a: any[], n: string) => a.find((x) => x.name === n).id;
  mainCash = by(l.cashBank, "Main Cash"); bank1 = by(l.cashBank, "Bank Account 1"); rev = by(l.revenue, "Ticket Revenue"); exp = by(l.expense, "Rent".replace("Rent", "Office Rent"));
  agent = (await (await post("/api/agents", acct, { name: "Agent A" })).json() as any).id;
  supplier = (await (await post("/api/suppliers", acct, { name: "Supplier S", category: "hotel" })).json() as any).id;
});

describe("cash & bank accounts", () => {
  it("creates cash, bank and wallet accounts with codes, and opening balances as journals", async () => {
    const b = await post("/api/cash-bank", acct, { kind: "bank", name: "HBL Current", bankName: "HBL", accountNumber: "0123-4567", openingBalance: 10000000, openingDate: "2026-07-01" });
    expect(b.status).toBe(201); const jb = await b.json() as any; hbl = jb.accountId; expect(jb.code).toBe("1120");
    const w = await (await post("/api/cash-bank", acct, { kind: "wallet", name: "JazzCash" })).json() as any; wallet = w.accountId; expect(w.code).toBe("1121");
    const p = await (await post("/api/cash-bank", acct, { kind: "cash", name: "Petty Cash" })).json() as any; petty = p.accountId; expect(p.code).toBe("1030");
    expect(await bal(hbl)).toBe(10000000);
    expect(((await (await get("/api/trial-balance?to=2026-12-31", admin)).json()) as any).balanced).toBe(true);
  });
  it("rejects duplicates, bad input and staff", async () => {
    expect((await post("/api/cash-bank", acct, { kind: "bank", name: "hbl current" })).status).toBe(409);
    expect((await post("/api/cash-bank", acct, { kind: "bank", name: "X" })).status).toBe(400);
    expect((await post("/api/cash-bank", staff, { kind: "cash", name: "Staff Cash" })).status).toBe(403);
    expect((await get("/api/cash-bank", staff)).status).toBe(200);
  });
  it("lists accounts with live balances", async () => {
    const l = await (await get("/api/cash-bank", acct)).json() as any;
    expect(l.accounts.find((a: any) => a.accountId === hbl)).toMatchObject({ balance: 10000000, kind: "bank", bankName: "HBL" });
    expect(l.accounts.length).toBe(6);
  });
});

describe("transfers never create or destroy money", () => {
  beforeAll(async () => { expect((await income(acct, { amount: 50000000 })).status).toBe(201); });
  it("deposit / withdrawal / transfer classify correctly and conserve the total", async () => {
    const before = await totalMoney();
    const dep = await (await transfer({ fromAccountId: mainCash, toAccountId: hbl, amount: 20000000 })).json() as any;
    expect(dep.kind).toBe("deposit");
    const wd = await (await transfer({ fromAccountId: hbl, toAccountId: mainCash, amount: 5000000 })).json() as any;
    expect(wd.kind).toBe("withdrawal");
    const tr = await (await transfer({ fromAccountId: mainCash, toAccountId: petty, amount: 1000000 })).json() as any;
    expect(tr.kind).toBe("transfer");
    expect(await totalMoney()).toBe(before);
    expect(await bal(mainCash)).toBe(50000000 - 20000000 + 5000000 - 1000000);
    expect(await bal(hbl)).toBe(10000000 + 20000000 - 5000000);
    expect(await bal(petty)).toBe(1000000);
  });
  it("rejects same account, non cash/bank accounts, inactive accounts, bad amounts, staff", async () => {
    expect((await transfer({ fromAccountId: mainCash, toAccountId: mainCash, amount: 100 })).status).toBe(400);
    expect((await transfer({ fromAccountId: mainCash, toAccountId: rev, amount: 100 })).status).toBe(400);
    expect((await transfer({ fromAccountId: mainCash, toAccountId: wallet, amount: 0 })).status).toBe(400);
    expect((await transfer({ fromAccountId: mainCash, toAccountId: wallet, amount: 1.5 })).status).toBe(400);
    expect((await transfer({ fromAccountId: mainCash, toAccountId: wallet, amount: 100 }, staff)).status).toBe(403);
    expect((await call("PATCH", `/api/cash-bank/${wallet}`, acct, { isActive: false })).status).toBe(200);
    expect((await transfer({ fromAccountId: mainCash, toAccountId: wallet, amount: 100 })).status).toBe(400);
    expect((await call("PATCH", `/api/cash-bank/${wallet}`, acct, { isActive: true })).status).toBe(200);
  });
  it("blocks overdraft with a clear message, allows the exact balance", async () => {
    const have = await bal(petty);
    const r = await transfer({ fromAccountId: petty, toAccountId: wallet, amount: have + 1 });
    expect(r.status).toBe(409); expect(((await r.json()) as any).error).toMatch(/Insufficient balance/);
    expect((await transfer({ fromAccountId: petty, toAccountId: wallet, amount: have })).status).toBe(201);
    expect(await bal(petty)).toBe(0);
    expect((await call("PATCH", `/api/cash-bank/${hbl}`, acct, { isActive: false })).status).toBe(400);   // has a balance
    expect((await call("PATCH", `/api/cash-bank/${petty}`, acct, { isActive: false })).status).toBe(200);  // empty
  });
  it("two simultaneous transfers cannot both overdraw the account", async () => {
    const have = await bal(wallet);
    const results = await Promise.all([1, 2].map(() => transfer({ fromAccountId: wallet, toAccountId: mainCash, amount: Math.floor(have * 0.6) })));
    const codes = results.map((r) => r.status).sort();
    expect(codes).toEqual([201, 409]);
    expect(await bal(wallet)).toBeGreaterThanOrEqual(0);
  });
  it("idempotency key prevents a duplicate transfer", async () => {
    const body = { fromAccountId: mainCash, toAccountId: hbl, amount: 777, idempotencyKey: "transfer-key-0123456789" };
    const a = await transfer(body); const b = await transfer(body);
    expect([a.status, b.status]).toEqual([201, 200]);
    expect((await DB.prepare("SELECT COUNT(*) AS n FROM journal_entries WHERE idempotency_key='transfer-key-0123456789'").first<any>()).n).toBe(1);
  });
  it("reversing a transfer restores both balances; history lists it", async () => {
    const m0 = await bal(mainCash), h0 = await bal(hbl);
    const t = await (await transfer({ fromAccountId: mainCash, toAccountId: hbl, amount: 123400 })).json() as any;
    expect((await post(`/api/journal/${t.id}/reverse`, acct, { reason: "wrong account" })).status).toBe(201);
    expect(await bal(mainCash)).toBe(m0); expect(await bal(hbl)).toBe(h0);
    const list = await (await get("/api/cash-bank/transfers", acct)).json() as any;
    expect(list.transfers.find((x: any) => x.id === t.id)).toMatchObject({ status: "reversed", fromName: "Main Cash", toName: "HBL Current" });
    expect(((await (await get("/api/trial-balance?to=2026-12-31", admin)).json()) as any).balanced).toBe(true);
  });
});

describe("reconciliation", () => {
  it("must balance to the statement; saved lines cannot be reused", async () => {
    const r = await (await get(`/api/cash-bank/${hbl}/reconciliation?asOf=2026-12-31`, acct)).json() as any;
    const opening = r.unreconciled.find((l: any) => l.description.startsWith("Opening balance"));
    expect(opening.debit).toBe(10000000);
    const bad = await post(`/api/cash-bank/${hbl}/reconcile`, acct, { statementDate: "2026-12-31", statementBalance: 9999999, lineIds: [opening.lineId] });
    expect(bad.status).toBe(400); expect(((await bad.json()) as any).difference).toBe(-1);
    const ok = await post(`/api/cash-bank/${hbl}/reconcile`, acct, { statementDate: "2026-12-31", statementBalance: 10000000, lineIds: [opening.lineId] });
    expect(ok.status).toBe(201);
    expect((await post(`/api/cash-bank/${hbl}/reconcile`, acct, { statementDate: "2026-12-31", statementBalance: 10000000, lineIds: [opening.lineId] })).status).toBe(409);
    const after = await (await get(`/api/cash-bank/${hbl}/reconciliation?asOf=2026-12-31`, acct)).json() as any;
    expect(after.reconciledBalance).toBe(10000000);
    expect(after.unreconciled.some((l: any) => l.lineId === opening.lineId)).toBe(false);
    expect(after.history[0]).toMatchObject({ lineCount: 1, isLatest: 1 });
  });
  it("rejects lines from another account or after the statement date; staff cannot reconcile", async () => {
    const r = await (await get(`/api/cash-bank/${hbl}/reconciliation?asOf=2026-12-31`, acct)).json() as any;
    const l = r.unreconciled[0];
    const cashLine = (await DB.prepare("SELECT id FROM journal_lines WHERE account_id=? LIMIT 1").bind(mainCash).first<any>()).id;
    expect((await post(`/api/cash-bank/${hbl}/reconcile`, acct, { statementDate: "2026-12-31", statementBalance: 1, lineIds: [cashLine] })).status).toBe(400);
    expect((await post(`/api/cash-bank/${hbl}/reconcile`, acct, { statementDate: "2026-01-01", statementBalance: 1, lineIds: [l.lineId] })).status).toBe(400);
    expect((await post(`/api/cash-bank/${hbl}/reconcile`, staff, { statementDate: "2026-12-31", statementBalance: 1, lineIds: [l.lineId] })).status).toBe(403);
  });
  it("only the latest reconciliation can be undone", async () => {
    const r = await (await get(`/api/cash-bank/${hbl}/reconciliation?asOf=2026-12-31`, acct)).json() as any;
    const first = r.history[0].id;
    const nxt = r.unreconciled[0];
    const net = nxt.debit - nxt.credit;
    expect((await post(`/api/cash-bank/${hbl}/reconcile`, acct, { statementDate: "2026-12-31", statementBalance: 10000000 + net, lineIds: [nxt.lineId] })).status).toBe(201);
    expect((await call("DELETE", `/api/cash-bank/reconciliations/${first}`, acct)).status).toBe(409);
    const h = ((await (await get(`/api/cash-bank/${hbl}/reconciliation?asOf=2026-12-31`, acct)).json()) as any).history;
    expect((await call("DELETE", `/api/cash-bank/reconciliations/${h[0].id}`, acct)).status).toBe(200);
    expect((await call("DELETE", `/api/cash-bank/reconciliations/${first}`, acct)).status).toBe(200);
  });
});

describe("receipts, payments, income and expenses", () => {
  it("income creates a posted entry, an income row and an RV receipt voucher", async () => {
    const r = await income(acct, { amount: 250000, description: "Visa service fee" });
    expect(r.status).toBe(201);
    const j = await r.json() as any;
    expect(j.entryNo).toMatch(/^IN-2026-27-\d{5}$/);
    const rec = await DB.prepare("SELECT receipt_no, amount, party_type FROM receipts WHERE journal_entry_id=?").bind(j.id).first<any>();
    expect(rec.receipt_no).toMatch(/^RV-2026-27-\d{5}$/); expect(rec.party_type).toBeNull(); expect(rec.amount).toBe(250000);
    expect((await DB.prepare("SELECT amount FROM income WHERE journal_entry_id=?").bind(j.id).first<any>()).amount).toBe(250000);
  });
  it("voucher numbers stay unique across party receipts and income receipts", async () => {
    await post(`/api/agents/${agent}/transactions`, acct, { kind: "charge", date: "2026-12-01", amount: 90000, accountId: rev });
    await post(`/api/agents/${agent}/transactions`, acct, { kind: "receive", date: "2026-12-01", amount: 30000, accountId: mainCash, paymentMethod: "cash" });
    await income(acct, { amount: 111 });
    const nos = (await DB.prepare("SELECT receipt_no FROM receipts").all<any>()).results.map((r) => r.receipt_no);
    expect(new Set(nos).size).toBe(nos.length);
    const seq = nos.map((n: string) => Number(n.slice(-5))).sort((a: number, b: number) => a - b);
    expect(seq).toEqual(seq.map((_: number, i: number) => i + 1));   // gap-free
  });
  it("expense creates a PV payment voucher and reduces cash", async () => {
    const before = await bal(mainCash);
    const r = await post("/api/ie/expenses", acct, { date: "2026-12-03", amount: 40000, categoryAccountId: exp, accountId: mainCash, method: "cash", description: "December rent" });
    expect(r.status).toBe(201);
    expect(await bal(mainCash)).toBe(before - 40000);
    expect((await DB.prepare("SELECT payment_no FROM payments WHERE amount=40000").first<any>()).payment_no).toMatch(/^PV-2026-27-\d{5}$/);
  });
  it("supplier payment appears in payments with the party name", async () => {
    await post(`/api/suppliers/${supplier}/transactions`, acct, { kind: "charge", date: "2026-12-01", amount: 70000, accountId: (await (await get("/api/lookups", admin)).json() as any).expense[0].id });
    await post(`/api/suppliers/${supplier}/transactions`, acct, { kind: "pay", date: "2026-12-04", amount: 70000, accountId: bank1, paymentMethod: "bank_transfer" });
    const l = await (await get("/api/payments?partyType=supplier", acct)).json() as any;
    expect(l.items.length).toBe(1);
    expect(l.items[0]).toMatchObject({ partyName: "Supplier S", amount: 70000, method: "bank_transfer", status: "posted" });
  });
  it("lists filter by type, date, method and search; totals exclude reversed", async () => {
    const all = await (await get("/api/receipts", acct)).json() as any;
    const other = await (await get("/api/receipts?partyType=other", acct)).json() as any;
    const ag = await (await get("/api/receipts?partyType=agent", acct)).json() as any;
    expect(other.items.every((i: any) => i.partyId === null)).toBe(true);
    expect(ag.items.length).toBe(1); expect(ag.items[0].partyName).toBe("Agent A");
    expect(all.count).toBe(other.count + ag.count);
    expect((await (await get("/api/receipts?q=Visa", acct)).json() as any).items.length).toBe(1);
    expect((await (await get("/api/receipts?from=2026-12-02", acct)).json() as any).items.length).toBe(0);
    const victim = other.items[0];
    const before = (await (await get("/api/receipts", acct)).json() as any).total;
    await post(`/api/journal/${victim.entryId}/reverse`, acct, { reason: "entered twice" });
    const after = await (await get("/api/receipts", acct)).json() as any;
    expect(after.total).toBe(before - victim.amount);
    expect(after.items.find((i: any) => i.id === victim.id).status).toBe("reversed");
  });
  it("voucher detail has everything the printout needs", async () => {
    const l = await (await get("/api/receipts?partyType=agent", acct)).json() as any;
    const v = await (await get(`/api/receipts/${l.items[0].id}`, acct)).json() as any;
    expect(v.voucher).toMatchObject({ partyName: "Agent A", amount: 30000, method: "cash" });
    expect(v.moneyAccount).toBe("Main Cash"); expect(v.otherAccount).toMatch(/Receivable/);
    expect(v.company.company_name).toBe("TABEER TRAVEL & TOURS");
    expect((await get("/api/receipts/99999", acct)).status).toBe(404);
  });
  it("validates categories and accounts", async () => {
    expect((await income(acct, { categoryAccountId: exp })).status).toBe(400);
    expect((await post("/api/ie/expenses", acct, { date: "2026-12-03", amount: 5, categoryAccountId: rev, accountId: mainCash, method: "cash" })).status).toBe(400);
    expect((await income(acct, { accountId: rev })).status).toBe(400);
    expect((await income(acct, { amount: 0 })).status).toBe(400);
    expect((await income(acct, { method: "barter" })).status).toBe(400);
    expect((await income(staff)).status).toBe(403);
  });
  it("custom categories get the next code, reject duplicates and staff, and work in entries", async () => {
    const c1 = await (await post("/api/ie/categories", acct, { kind: "income", name: "Hotel Booking Commission" })).json() as any;
    const c2 = await (await post("/api/ie/categories", acct, { kind: "expense", name: "Staff Tea" })).json() as any;
    expect(c1.code).toBe("4600"); expect(c2.code).toBe("6000");
    expect((await post("/api/ie/categories", acct, { kind: "expense", name: "staff tea" })).status).toBe(409);
    expect((await post("/api/ie/categories", staff, { kind: "expense", name: "Nope Nope" })).status).toBe(403);
    expect((await income(acct, { categoryAccountId: c1.id, amount: 5000 })).status).toBe(201);
    expect((await post("/api/ie/expenses", acct, { date: "2026-12-05", amount: 300, categoryAccountId: c2.id, accountId: mainCash, method: "cash" })).status).toBe(201);
  });
  it("summary matches the books and the trial balance", async () => {
    const s = await (await get("/api/ie/summary?from=2026-12-01&to=2026-12-31", acct)).json() as any;
    const rows = (await (await get("/api/trial-balance?from=2026-12-01&to=2026-12-31", admin)).json() as any).rows;
    const revTb = rows.filter((r: any) => r.type === "revenue").reduce((a: number, r: any) => a + r.balanceCredit - r.balanceDebit, 0);
    const expTb = rows.filter((r: any) => r.type === "expense").reduce((a: number, r: any) => a + r.balanceDebit - r.balanceCredit, 0);
    // Trial-balance revenue also includes agent sales; income summary covers income entries only.
    expect(s.income.total).toBeLessThanOrEqual(revTb);
    // Expense entries only: rent 40,000 + tea 300 (the 70,000 supplier charge is a purchase, not an expense entry).
    expect(s.expenses.total).toBe(40300);
    expect(s.net).toBe(s.income.total - s.expenses.total);
    expect(s.income.months[0].month).toBe("2026-12");
    expect(expTb).toBeGreaterThanOrEqual(s.expenses.total);
    expect((await get("/api/ie/summary", "")).status).toBe(401);
  });
});

describe("attachments", () => {
  let entryId = 0;
  const pdf = () => new Blob([new TextEncoder().encode("%PDF-1.4\n1 0 obj<<>>endobj\n%%EOF")], { type: "application/pdf" });
  const upload = (cookie: string, id: number, blob: Blob, name = "bill.pdf") => {
    const fd = new FormData(); fd.append("file", blob, name);
    return SELF.fetch(`http://localhost/api/attachments/entry/${id}`, { method: "POST", headers: { "X-Requested-With": "tabeer", Cookie: cookie }, body: fd });
  };
  beforeAll(async () => { entryId = ((await (await income(acct, { amount: 999 })).json()) as any).id; });
  it("stores a PDF in R2 and returns it unchanged as a download", async () => {
    const r = await upload(acct, entryId, pdf());
    expect(r.status).toBe(201); const id = ((await r.json()) as any).id;
    const list = await (await get(`/api/attachments/entry/${entryId}`, acct)).json() as any;
    expect(list.attachments[0]).toMatchObject({ fileName: "bill.pdf", mimeType: "application/pdf" });
    const dl = await get(`/api/attachments/${id}`, acct);
    expect(dl.status).toBe(200);
    expect(dl.headers.get("content-type")).toBe("application/pdf");
    expect(dl.headers.get("content-disposition")).toMatch(/attachment/);
    expect(dl.headers.get("x-content-type-options")).toBe("nosniff");
    expect(await dl.text()).toContain("%PDF-1.4");
    const key = (await DB.prepare("SELECT r2_key FROM attachments WHERE id=?").bind(id).first<any>()).r2_key;
    expect(await E.FILES.head(key)).not.toBeNull();
  });
  it("judges the file by its content, not its name or declared type", async () => {
    expect((await upload(acct, entryId, new Blob(["<script>alert(1)</script>"], { type: "application/pdf" }), "evil.pdf")).status).toBe(400);
    expect((await upload(acct, entryId, new Blob(["MZ\x90\x00"], { type: "image/png" }), "a.png")).status).toBe(400);
    expect((await upload(acct, entryId, new Blob([new Uint8Array([0x89, 0x50, 0x4e, 0x47, 13, 10, 26, 10])], { type: "text/plain" }), "../../x.png")).status).toBe(201);
    const names = ((await (await get(`/api/attachments/entry/${entryId}`, acct)).json()) as any).attachments.map((a: any) => a.fileName);
    expect(names.every((n: string) => !n.includes("/"))).toBe(true);
  });
  it("enforces size, count, existence and auth", async () => {
    expect((await upload(acct, entryId, new Blob([new Uint8Array(5 * 1024 * 1024 + 1)]), "big.pdf")).status).toBe(413);
    expect((await upload(acct, 999999, pdf())).status).toBe(404);
    expect((await upload("", entryId, pdf())).status).toBe(401);
    for (let i = 0; i < 3; i++) await upload(acct, entryId, pdf());
    expect((await upload(acct, entryId, pdf())).status).toBe(400);   // already 5
    expect((await get("/api/attachments/999999", acct)).status).toBe(404);
    expect((await get("/api/attachments/1", "")).status).toBe(401);
  });
});
