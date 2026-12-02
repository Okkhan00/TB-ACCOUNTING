import { describe, it, expect, beforeAll } from "vitest";
import { SELF } from "cloudflare:test";
import { env } from "cloudflare:workers";

const H = { "Content-Type": "application/json", "X-Requested-With": "tabeer" };
const PW = "Str0ngPassword!";
const call = (method: string, path: string, cookie: string, body?: unknown) =>
  SELF.fetch(`http://localhost${path}`, { method, headers: { ...H, Cookie: cookie }, body: body === undefined ? undefined : JSON.stringify(body) });
const post = (p: string, c: string, b: unknown) => call("POST", p, c, b);
const get = (p: string, c: string) => call("GET", p, c);
const put = (p: string, c: string, b: unknown) => call("PUT", p, c, b);
const DB = (env as unknown as { DB: D1Database }).DB;

let admin = "", acct = "", staff = "";
let cash = 0, bank = 0, rev = 0, exp = 0;
let ag1 = 0, ag2 = 0, su1 = 0, su2 = 0, cu = 0;

async function login(email: string) {
  const r = await SELF.fetch("http://localhost/api/auth/login", { method: "POST", headers: H, body: JSON.stringify({ email, password: PW }) });
  return (r.headers.get("set-cookie") ?? "").split(";")[0];
}
async function mkUser(role: string) {
  const email = `${role.toLowerCase()}@t.pk`;
  await post("/api/users", admin, { email, fullName: `${role} User`, role, password: PW });
  return login(email);
}
const tx = (type: string, id: number, cookie: string, body: object) =>
  post(`/api/${type}s/${id}/transactions`, cookie, { date: "2026-12-01", ...body });
const balance = async (type: string, id: number) =>
  (await DB.prepare("SELECT COALESCE(SUM(debit),0)-COALESCE(SUM(credit),0) AS n FROM journal_lines WHERE party_type=? AND party_id=?").bind(type, id).first<{ n: number }>())!.n;

beforeAll(async () => {
  await SELF.fetch("http://localhost/api/bootstrap", { method: "POST", headers: { ...H, "X-Bootstrap-Secret": "test-bootstrap-secret-0123456789" }, body: JSON.stringify({ email: "root@t.pk", fullName: "Root", password: PW }) });
  admin = await login("root@t.pk"); acct = await mkUser("ACCOUNTANT"); staff = await mkUser("STAFF");
  const l = await (await get("/api/lookups", admin)).json() as any;
  const byName = (arr: any[], n: string) => arr.find((a) => a.name === n).id;
  cash = byName(l.cashBank, "Main Cash"); bank = byName(l.cashBank, "Bank Account 1");
  rev = byName(l.revenue, "Ticket Revenue"); exp = byName(l.expense, "Cost of Services (Supplier Purchases)");
});

describe("parties: create, codes, opening balances", () => {
  it("creates agents with automatic sequential codes", async () => {
    const a = await post("/api/agents", acct, { name: "Agent One", businessName: "One Travels", phone: "0300-1111111", creditLimit: 100000 });
    const b = await post("/api/agents", acct, { name: "Agent Two", openingBalance: 50000, openingSide: "Dr", openingDate: "2026-07-01" });
    expect(a.status).toBe(201); expect(b.status).toBe(201);
    const ja = await a.json() as any; const jb = await b.json() as any;
    expect(ja.code).toBe("AG-0001"); expect(jb.code).toBe("AG-0002");
    ag1 = ja.id; ag2 = jb.id;
  });
  it("opening balance becomes a real, balanced opening journal", async () => {
    expect(await balance("agent", ag2)).toBe(50000);
    const e = await DB.prepare("SELECT kind, total_amount, entry_date FROM journal_entries WHERE kind='opening'").first<any>();
    expect(e).toMatchObject({ kind: "opening", total_amount: 50000, entry_date: "2026-07-01" });
    const tb = await (await get("/api/trial-balance?to=2026-12-31", admin)).json() as any;
    expect(tb.balanced).toBe(true);
  });
  it("supplier opening balance defaults to a credit (we owe them)", async () => {
    const s1 = await (await post("/api/suppliers", acct, { name: "Airline X", category: "airline", openingBalance: 30000 })).json() as any;
    const s2 = await (await post("/api/suppliers", acct, { name: "Hotel Y", category: "hotel" })).json() as any;
    expect(s1.code).toBe("SU-0001"); su1 = s1.id; su2 = s2.id;
    expect(await balance("supplier", su1)).toBe(-30000);
  });
  it("walk-in customers are one pooled record", async () => {
    const l = await (await get("/api/customers", acct)).json() as any;
    expect(l.items.length).toBe(1);
    expect(l.items[0]).toMatchObject({ code: "CU-0001", name: "Walk-in Customers", isWalkinPool: 1 });
    cu = l.items[0].id;
    expect((await post("/api/customers", acct, { name: "Another" })).status).toBe(404);
  });
  it("validates input and enforces permissions", async () => {
    expect((await post("/api/agents", acct, { name: "X" })).status).toBe(400);
    expect((await post("/api/agents", acct, { name: "Good Name", email: "not-an-email" })).status).toBe(400);
    expect((await post("/api/suppliers", acct, { name: "No Category" })).status).toBe(400);
    expect((await post("/api/agents", staff, { name: "Staff Agent" })).status).toBe(403);
    expect((await get("/api/agents", staff)).status).toBe(200);
    expect((await get("/api/agents", "")).status).toBe(401);
  });
  it("failed opening journal leaves no orphan party", async () => {
    const before = (await DB.prepare("SELECT COUNT(*) AS n FROM agents").first<{ n: number }>())!.n;
    const r = await post("/api/agents", acct, { name: "Bad Date Agent", openingBalance: 100, openingDate: "2026-02-31" });
    expect(r.status).toBe(400);
    expect((await DB.prepare("SELECT COUNT(*) AS n FROM agents").first<{ n: number }>())!.n).toBe(before);
  });
  it("search and filters work", async () => {
    expect(((await (await get("/api/agents?q=Two", acct)).json()) as any).items.map((i: any) => i.code)).toEqual(["AG-0002"]);
    expect(((await (await get("/api/suppliers?category=hotel", acct)).json()) as any).items.length).toBe(1);
  });
});

describe("optimistic locking and archive", () => {
  it("rejects a stale edit and accepts a fresh one", async () => {
    const cur = (await (await get(`/api/agents/${ag1}`, acct)).json() as any).item;
    expect((await call("PATCH", `/api/agents/${ag1}`, acct, { phone: "111", version: cur.version })).status).toBe(200);
    expect((await call("PATCH", `/api/agents/${ag1}`, acct, { phone: "222", version: cur.version })).status).toBe(409);
    const after = (await (await get(`/api/agents/${ag1}`, acct)).json() as any).item;
    expect(after.phone).toBe("111"); expect(after.version).toBe(cur.version + 1);
  });
  it("archived parties cannot receive transactions; unarchive restores", async () => {
    expect((await post(`/api/agents/${ag2}/archive`, acct, {})).status).toBe(200);
    expect((await tx("agent", ag2, acct, { kind: "charge", amount: 100, accountId: rev })).status).toBe(400);
    expect((await post(`/api/agents/${ag2}/unarchive`, acct, {})).status).toBe(200);
    expect((await tx("agent", ag2, acct, { kind: "charge", amount: 100, accountId: rev })).status).toBe(201);
  });
  it("staff cannot archive or edit", async () => {
    expect((await post(`/api/agents/${ag1}/archive`, staff, {})).status).toBe(403);
    expect((await call("PATCH", `/api/agents/${ag1}`, staff, { phone: "9", version: 1 })).status).toBe(403);
  });
});

describe("party transactions and independence", () => {
  it("sales to two agents stay independent; receipt reduces only that agent", async () => {
    const b1 = await balance("agent", ag1), b2 = await balance("agent", ag2);
    expect((await tx("agent", ag1, acct, { kind: "charge", amount: 20000, accountId: rev })).status).toBe(201);
    expect((await tx("agent", ag2, acct, { kind: "charge", amount: 70000, accountId: rev })).status).toBe(201);
    expect(await balance("agent", ag1)).toBe(b1 + 20000);
    expect(await balance("agent", ag2)).toBe(b2 + 70000);
    const r = await tx("agent", ag1, acct, { kind: "receive", amount: 5000, accountId: cash, paymentMethod: "cash" });
    expect(r.status).toBe(201);
    expect(await balance("agent", ag1)).toBe(b1 + 15000);
    expect(await balance("agent", ag2)).toBe(b2 + 70000);
    const j = await r.json() as any;
    const rec = await DB.prepare("SELECT receipt_no, amount, party_id FROM receipts WHERE journal_entry_id=?").bind(j.id).first<any>();
    expect(rec).toMatchObject({ receipt_no: j.entryNo, amount: 5000, party_id: ag1 });
    expect(j.entryNo).toMatch(/^RV-2026-27-\d{5}$/);
  });
  it("suppliers: bill and payment independent; payment writes a payments row", async () => {
    const s2 = await balance("supplier", su2);
    expect((await tx("supplier", su1, acct, { kind: "charge", amount: 80000, accountId: exp })).status).toBe(201);
    expect(await balance("supplier", su1)).toBe(-110000);
    const p = await tx("supplier", su1, acct, { kind: "pay", amount: 50000, accountId: bank, paymentMethod: "bank_transfer" });
    expect(p.status).toBe(201);
    expect(await balance("supplier", su1)).toBe(-60000);
    expect(await balance("supplier", su2)).toBe(s2);
    const j = await p.json() as any;
    expect((await DB.prepare("SELECT payment_no FROM payments WHERE journal_entry_id=?").bind(j.id).first<any>()).payment_no).toBe(j.entryNo);
  });
  it("walk-in customer sale and receipt", async () => {
    expect((await tx("customer", cu, staff, { kind: "charge", amount: 12000, accountId: rev })).status).toBe(201);
    expect((await tx("customer", cu, staff, { kind: "receive", amount: 12000, accountId: cash, paymentMethod: "cash" })).status).toBe(201);
    expect(await balance("customer", cu)).toBe(0);
  });
  it("rejects wrong account kinds and missing payment method", async () => {
    expect((await tx("agent", ag1, acct, { kind: "charge", amount: 100, accountId: cash })).status).toBe(400);
    expect((await tx("agent", ag1, acct, { kind: "receive", amount: 100, accountId: rev, paymentMethod: "cash" })).status).toBe(400);
    expect((await tx("supplier", su1, acct, { kind: "charge", amount: 100, accountId: rev })).status).toBe(400);
    expect((await tx("agent", ag1, acct, { kind: "receive", amount: 100, accountId: cash })).status).toBe(400);
    expect((await tx("agent", ag1, acct, { kind: "charge", amount: 0, accountId: rev })).status).toBe(400);
    expect((await tx("agent", ag1, acct, { kind: "charge", amount: 1.5, accountId: rev })).status).toBe(400);
  });
  it("role permissions: staff may sell and receive, not pay", async () => {
    expect((await tx("agent", ag1, staff, { kind: "charge", amount: 100, accountId: rev })).status).toBe(201);
    expect((await tx("agent", ag1, staff, { kind: "receive", amount: 100, accountId: cash, paymentMethod: "cash" })).status).toBe(201);
    expect((await tx("supplier", su1, staff, { kind: "pay", amount: 100, accountId: cash, paymentMethod: "cash" })).status).toBe(403);
  });
  it("credit limit blocks, staff cannot override, a manager can", async () => {
    await post("/api/agents", acct, { name: "Limited Agent", creditLimit: 100000 }).then(async (r) => { (globalThis as any).lim = (await r.json() as any).id; });
    const id = (globalThis as any).lim as number;
    expect((await tx("agent", id, acct, { kind: "charge", amount: 90000, accountId: rev })).status).toBe(201);
    const over = await tx("agent", id, acct, { kind: "charge", amount: 20000, accountId: rev });
    expect(over.status).toBe(409); expect(((await over.json()) as any).code).toBe("CREDIT_LIMIT");
    expect((await tx("agent", id, staff, { kind: "charge", amount: 20000, accountId: rev, overrideCreditLimit: true })).status).toBe(403);
    expect((await tx("agent", id, acct, { kind: "charge", amount: 20000, accountId: rev, overrideCreditLimit: true })).status).toBe(201);
  });
  it("double submit with the same key posts once", async () => {
    const body = { kind: "charge", amount: 777, accountId: rev, idempotencyKey: "party-idem-0123456789ab" };
    const a = await tx("agent", ag1, acct, body); const b = await tx("agent", ag1, acct, body);
    expect(a.status).toBe(201); expect(b.status).toBe(200);
    expect((await DB.prepare("SELECT COUNT(*) AS n FROM journal_entries WHERE idempotency_key='party-idem-0123456789ab'").first<any>()).n).toBe(1);
  });
  it("sub-ledgers always add up to their control accounts, and the trial balance balances", async () => {
    const sum = async (code: string) => (await DB.prepare(
      "SELECT COALESCE(SUM(jl.debit),0)-COALESCE(SUM(jl.credit),0) AS n FROM journal_lines jl JOIN chart_of_accounts a ON a.id=jl.account_id WHERE a.code=?").bind(code).first<any>()).n;
    const agents = (await DB.prepare("SELECT COALESCE(SUM(debit),0)-COALESCE(SUM(credit),0) AS n FROM journal_lines WHERE party_type='agent'").first<any>()).n;
    const sup = (await DB.prepare("SELECT COALESCE(SUM(debit),0)-COALESCE(SUM(credit),0) AS n FROM journal_lines WHERE party_type='supplier'").first<any>()).n;
    expect(agents).toBe(await sum("1200"));
    expect(sup).toBe(await sum("2100"));
    expect(((await (await get("/api/trial-balance?to=2026-12-31", admin)).json()) as any).balanced).toBe(true);
  });
});

describe("ledger engine API", () => {
  it("returns opening, rows, totals, closing and the 10 default columns", async () => {
    const l = await (await get(`/api/ledgers/agent/${ag2}`, acct)).json() as any;
    expect(l.columns.map((c: any) => c.key)).toEqual(["sr", "date", "reference", "description", "type", "debit", "credit", "balance", "method", "remarks"]);
    expect(l.rows.every((r: any) => r.accountCode === "1200")).toBe(true);
    expect(l.rows[0]).toMatchObject({ kind: "opening", debit: 50000 });
    const last = l.rows[l.rows.length - 1];
    expect(l.closing).toEqual({ amount: last.balance, side: last.side });
    expect(l.closing.amount).toBe(await balance("agent", ag2));
  });
  it("date filter produces the correct opening balance", async () => {
    const l = await (await get(`/api/ledgers/agent/${ag2}?from=2026-12-01`, acct)).json() as any;
    expect(l.opening).toEqual({ amount: 50000, side: "Dr" });
    expect(l.rows.every((r: any) => r.date >= "2026-12-01")).toBe(true);
  });
  it("agent ledger contains only that agent; account ledger works for cash", async () => {
    const l1 = await (await get(`/api/ledgers/agent/${ag1}`, acct)).json() as any;
    const ids = new Set(l1.rows.map((r: any) => r.description));
    expect([...ids].some((d: any) => /Agent Two/.test(d))).toBe(false);
    const c = await (await get(`/api/ledgers/account/${cash}`, acct)).json() as any;
    expect(c.rows.length).toBeGreaterThan(0);
  });
  it("staff may view ledgers but cannot customise them", async () => {
    expect((await get(`/api/ledgers/agent/${ag1}`, staff)).status).toBe(200);
    expect((await post(`/api/ledgers/agent/${ag1}/columns`, staff, { label: "Ticket No" })).status).toBe(403);
    expect((await put(`/api/ledgers/agent/${ag1}/cells`, staff, { cells: [{ lineId: 1, column: "remarks", value: "x" }] })).status).toBe(403);
  });
  it("column widths, visibility and custom columns persist per ledger", async () => {
    expect((await put(`/api/ledgers/agent/${ag1}/columns`, acct, { columns: [{ key: "description", width: 420 }, { key: "method", hidden: true }] })).status).toBe(200);
    const created = await post(`/api/ledgers/agent/${ag1}/columns`, acct, { label: "Ticket No" });
    expect(created.status).toBe(201);
    const l1 = await (await get(`/api/ledgers/agent/${ag1}`, acct)).json() as any;
    expect(l1.columns.find((c: any) => c.key === "description").width).toBe(420);
    expect(l1.columns.find((c: any) => c.key === "method").hidden).toBe(true);
    expect(l1.columns.some((c: any) => c.label === "Ticket No" && c.isCustom)).toBe(true);
    const l2 = await (await get(`/api/ledgers/agent/${ag2}`, acct)).json() as any;
    expect(l2.columns.find((c: any) => c.key === "description").width).toBe(300);
    expect(l2.columns.some((c: any) => c.isCustom)).toBe(false);
    expect((await put(`/api/ledgers/agent/${ag1}/columns`, acct, { columns: [{ key: "nope", width: 100 }] })).status).toBe(400);
    expect((await put(`/api/ledgers/agent/${ag1}/columns`, acct, { columns: [{ key: "date", width: 5 }] })).status).toBe(400);
  });
  it("remarks and custom cells save, are per-ledger, and never touch the accounting record", async () => {
    const l1 = await (await get(`/api/ledgers/agent/${ag1}`, acct)).json() as any;
    const line = l1.rows[0]; const custom = l1.columns.find((c: any) => c.isCustom);
    const snapshot = await DB.prepare("SELECT debit, credit, account_id FROM journal_lines WHERE id=?").bind(line.lineId).first<any>();
    const totalsBefore = await DB.prepare("SELECT SUM(debit) AS d, SUM(credit) AS c FROM journal_lines").first<any>();
    const r = await put(`/api/ledgers/agent/${ag1}/cells`, acct, { cells: [{ lineId: line.lineId, column: "remarks", value: "Confirmed by phone" }, { lineId: line.lineId, column: custom.key, value: "TKT-9981" }] });
    expect(r.status).toBe(200);
    const again = await (await get(`/api/ledgers/agent/${ag1}`, acct)).json() as any;
    expect(again.cells[line.lineId]).toEqual({ remarks: "Confirmed by phone", [custom.key]: "TKT-9981" });
    expect(await DB.prepare("SELECT debit, credit, account_id FROM journal_lines WHERE id=?").bind(line.lineId).first()).toEqual(snapshot);
    expect(await DB.prepare("SELECT SUM(debit) AS d, SUM(credit) AS c FROM journal_lines").first()).toEqual(totalsBefore);
    // The cash ledger shows the same journal entry's other line without this agent-ledger remark.
    const cashL = await (await get(`/api/ledgers/account/${cash}`, acct)).json() as any;
    expect(Object.values(cashL.cells).some((c: any) => c.remarks === "Confirmed by phone")).toBe(false);
  });
  it("rejects edits of financial columns, foreign rows and unknown columns", async () => {
    const l1 = await (await get(`/api/ledgers/agent/${ag1}`, acct)).json() as any;
    const l2 = await (await get(`/api/ledgers/agent/${ag2}`, acct)).json() as any;
    const own = l1.rows[0].lineId, foreign = l2.rows[0].lineId;
    for (const column of ["debit", "credit", "date", "description", "balance", "reference"])
      expect((await put(`/api/ledgers/agent/${ag1}/cells`, acct, { cells: [{ lineId: own, column, value: "1" }] })).status).toBe(400);
    expect((await put(`/api/ledgers/agent/${ag1}/cells`, acct, { cells: [{ lineId: foreign, column: "remarks", value: "x" }] })).status).toBe(400);
    expect((await put(`/api/ledgers/agent/${ag1}/cells`, acct, { cells: [{ lineId: own, column: "c_unknown", value: "x" }] })).status).toBe(400);
  });
  it("deleting a custom column removes its values only", async () => {
    const l1 = await (await get(`/api/ledgers/agent/${ag1}`, acct)).json() as any;
    const custom = l1.columns.find((c: any) => c.isCustom);
    expect((await call("DELETE", `/api/ledgers/columns/${custom.id}`, acct)).status).toBe(200);
    const after = await (await get(`/api/ledgers/agent/${ag1}`, acct)).json() as any;
    expect(after.columns.some((c: any) => c.isCustom)).toBe(false);
    expect(Object.values(after.cells).some((c: any) => c[custom.key])).toBe(false);
    expect(after.cells[l1.rows[0].lineId].remarks).toBe("Confirmed by phone");
    expect((await call("DELETE", `/api/ledgers/columns/${l1.columns.find((c: any) => c.key === "remarks").id}`, acct)).status).toBe(404);
  });
});
