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

let admin = ""; let acct = ""; let staff = ""; let adminRole = "";
const A: Record<string, number> = {};     // account id by code
let ag1 = 0, ag2 = 0, su1 = 0, su2 = 0;

async function login(email: string) {
  const r = await SELF.fetch("http://localhost/api/auth/login", { method: "POST", headers: H, body: JSON.stringify({ email, password: PW }) });
  return (r.headers.get("set-cookie") ?? "").split(";")[0];
}
async function mkUser(role: string) {
  const email = `${role.toLowerCase()}@t.pk`;
  expect((await post("/api/users", admin, { email, fullName: `${role} User`, role, password: PW })).status).toBe(201);
  return login(email);
}
const line = (code: string, debit: number, credit: number, party?: [string, number]) =>
  ({ accountId: A[code], debit, credit, ...(party ? { partyType: party[0], partyId: party[1] } : {}) });
const entry = (date: string, description: string, lines: unknown[], extra: object = {}) => ({ date, description, lines, ...extra });

async function bal(party: [string, number]) {
  // net debit-positive balance of a party, straight from the lines
  const r = await DB.prepare("SELECT COALESCE(SUM(debit),0)-COALESCE(SUM(credit),0) AS n FROM journal_lines WHERE party_type=? AND party_id=?").bind(...party).first<{ n: number }>();
  return r!.n;
}

beforeAll(async () => {
  await SELF.fetch("http://localhost/api/bootstrap", {
    method: "POST", headers: { ...H, "X-Bootstrap-Secret": "test-bootstrap-secret-0123456789" },
    body: JSON.stringify({ email: "root@t.pk", fullName: "Root", password: PW }),
  });
  admin = await login("root@t.pk");
  acct = await mkUser("ACCOUNTANT"); staff = await mkUser("STAFF"); adminRole = await mkUser("ADMIN");
  const { accounts } = await (await get("/api/accounts", admin)).json() as any;
  for (const a of accounts) A[a.code] = a.id;
  const ins = async (sql: string, ...b: unknown[]) => (await DB.prepare(sql).bind(...b).run()).meta.last_row_id;
  ag1 = await ins("INSERT INTO agents (code,name) VALUES ('AG-0001','Agent One')");
  ag2 = await ins("INSERT INTO agents (code,name) VALUES ('AG-0002','Agent Two')");
  su1 = await ins("INSERT INTO suppliers (code,name,category) VALUES ('SU-0001','Airline X','airline')");
  su2 = await ins("INSERT INTO suppliers (code,name,category) VALUES ('SU-0002','Hotel Y','hotel')");
});

describe("agent and supplier ledgers (scenarios 1-10)", () => {
  it("agent sales create independent receivables", async () => {
    expect((await post("/api/journal", acct, entry("2026-12-01", "Ticket sale Agent One", [line("1200", 100000, 0, ["agent", ag1]), line("4100", 0, 100000)]))).status).toBe(201);
    expect((await post("/api/journal", acct, entry("2026-12-02", "Ticket sale Agent Two", [line("1200", 250000, 0, ["agent", ag2]), line("4100", 0, 250000)]))).status).toBe(201);
    expect(await bal(["agent", ag1])).toBe(100000);
    expect(await bal(["agent", ag2])).toBe(250000);
  });
  it("receiving payment from an agent reduces only that agent's balance", async () => {
    const r = await post("/api/journal", acct, entry("2026-12-03", "Receipt Agent One", [line("1010", 40000, 0), line("1200", 0, 40000, ["agent", ag1])], { kind: "general", paymentMethod: "cash" }));
    expect(r.status).toBe(201);
    expect(await bal(["agent", ag1])).toBe(60000);
    expect(await bal(["agent", ag2])).toBe(250000);
    const l = await (await get(`/api/accounts/${A["1200"]}/ledger`, acct)).json() as any;
    expect(l.closing).toEqual({ amount: 310000, side: "Dr" });
  });
  it("suppliers: purchases and payment are independent", async () => {
    await post("/api/journal", acct, entry("2026-12-04", "Purchase Airline X", [line("5950", 80000, 0), line("2100", 0, 80000, ["supplier", su1])]));
    await post("/api/journal", acct, entry("2026-12-04", "Purchase Hotel Y", [line("5950", 30000, 0), line("2100", 0, 30000, ["supplier", su2])]));
    expect(await bal(["supplier", su1])).toBe(-80000);
    expect(await bal(["supplier", su2])).toBe(-30000);
    await post("/api/journal", acct, entry("2026-12-05", "Pay Airline X", [line("2100", 50000, 0, ["supplier", su1]), line("1010", 0, 50000)]));
    expect(await bal(["supplier", su1])).toBe(-30000);
    expect(await bal(["supplier", su2])).toBe(-30000);
  });
  it("cash to bank transfer moves money without creating any", async () => {
    await post("/api/journal", acct, entry("2026-12-06", "Deposit to bank", [line("1110", 20000, 0), line("1010", 0, 20000)], { kind: "adjustment" }));
    const tb = await (await get("/api/trial-balance?to=2026-12-31", admin)).json() as any;
    const row = (code: string) => tb.rows.find((r: any) => r.code === code);
    expect(row("1110").balanceDebit).toBe(20000);
    // cash: +40000 received, -50000 paid, -20000 deposited
    expect(row("1010").balanceCredit).toBe(30000);
  });
  it("income and expense feed the trial balance, which balances", async () => {
    await post("/api/journal", acct, entry("2026-12-07", "Commission", [line("1010", 15000, 0), line("4200", 0, 15000)]));
    await post("/api/journal", acct, entry("2026-12-08", "Rent", [line("5100", 12000, 0), line("1010", 0, 12000)]));
    const tb = await (await get("/api/trial-balance?to=2026-12-31", admin)).json() as any;
    expect(tb.balanced).toBe(true);
    expect(tb.totalDebit).toBe(tb.totalCredit);
    const rev = tb.rows.filter((r: any) => r.type === "revenue").reduce((s: number, r: any) => s + r.balanceCredit, 0);
    const exp = tb.rows.filter((r: any) => r.type === "expense").reduce((s: number, r: any) => s + r.balanceDebit, 0);
    expect(rev).toBe(100000 + 250000 + 15000);
    expect(exp).toBe(80000 + 30000 + 12000);
  });
});

describe("validation and integrity", () => {
  const ok = () => [line("1010", 500, 0), line("4900", 0, 500)];
  it("rejects unbalanced, one-sided, negative, fractional, short journals", async () => {
    for (const lines of [
      [line("1010", 500, 0), line("4900", 0, 499)],
      [{ accountId: A["1010"], debit: 5, credit: 5 }, line("4900", 0, 0)],
      [line("1010", -5, 0), line("4900", 0, -5)],
      [line("1010", 1.5, 0), line("4900", 0, 1.5)],
      [line("1010", 500, 0)],
    ]) expect((await post("/api/journal", acct, entry("2026-12-10", "bad", lines))).status).toBe(400);
  });
  it("control accounts need a party; party only on matching control account", async () => {
    expect((await post("/api/journal", acct, entry("2026-12-10", "no party", [line("1200", 500, 0), line("4900", 0, 500)]))).status).toBe(400);
    expect((await post("/api/journal", acct, entry("2026-12-10", "party on cash", [line("1010", 500, 0, ["agent", ag1]), line("4900", 0, 500)]))).status).toBe(400);
    expect((await post("/api/journal", acct, entry("2026-12-10", "agent on supplier acct", [line("2100", 500, 0, ["agent", ag1]), line("4900", 0, 500)]))).status).toBe(400);
    expect((await post("/api/journal", acct, entry("2026-12-10", "missing party", [line("1200", 500, 0, ["agent", 9999]), line("4900", 0, 500)]))).status).toBe(400);
  });
  it("rejects archived party and inactive account", async () => {
    await DB.prepare("UPDATE agents SET status='archived' WHERE id=?").bind(ag2).run();
    expect((await post("/api/journal", acct, entry("2026-12-10", "archived", [line("1200", 500, 0, ["agent", ag2]), line("4900", 0, 500)]))).status).toBe(400);
    await DB.prepare("UPDATE agents SET status='active' WHERE id=?").bind(ag2).run();
    const created = await (await post("/api/accounts", admin, { code: "5990", name: "Temp Expense", subtype: "expense" })).json() as any;
    expect((await call("PATCH", `/api/accounts/${created.id}`, admin, { isActive: false })).status).toBe(200);
    expect((await post("/api/journal", acct, entry("2026-12-10", "inactive", [{ accountId: created.id, debit: 500, credit: 0 }, line("1010", 0, 500)]))).status).toBe(400);
  });
  it("a valid date with the same lines is accepted (so the date test below is meaningful)", async () => {
    expect((await post("/api/journal", acct, entry("2026-12-10", "control", ok()))).status).toBe(201);
  });
  it("rejects invalid dates", async () => {
    expect((await post("/api/journal", acct, entry("2026-02-31", "bad date", ok()))).status).toBe(400);
    expect((await post("/api/journal", acct, entry("12/10/2026", "bad date", ok()))).status).toBe(400);
  });
  it("database refuses direct edits and deletes of posted lines/entries", async () => {
    await expect(DB.prepare("UPDATE journal_lines SET debit = 1 WHERE id = 1").run()).rejects.toThrow(/immutable/);
    await expect(DB.prepare("DELETE FROM journal_lines WHERE id = 1").run()).rejects.toThrow(/immutable/);
    await expect(DB.prepare("DELETE FROM journal_entries WHERE id = 1").run()).rejects.toThrow(/cannot be deleted/);
    await expect(DB.prepare("UPDATE journal_entries SET total_amount = 1 WHERE id = 1").run()).rejects.toThrow(/immutable/);
    await expect(DB.prepare("DELETE FROM audit_logs").run()).rejects.toThrow(/append-only/);
  });
  it("every stored entry balances (database-wide check)", async () => {
    const bad = await DB.prepare("SELECT entry_id FROM journal_lines GROUP BY entry_id HAVING SUM(debit) <> SUM(credit)").all();
    expect(bad.results.length).toBe(0);
  });
});

describe("idempotency and numbering", () => {
  it("the same idempotency key creates only one entry", async () => {
    const key = "idem-key-0123456789abcdef";
    const body = entry("2026-12-11", "Double click", [line("1010", 700, 0), line("4900", 0, 700)], { idempotencyKey: key });
    const a = await post("/api/journal", acct, body); const b = await post("/api/journal", acct, body);
    expect(a.status).toBe(201); expect(b.status).toBe(200);
    const ja = await a.json() as any; const jb = await b.json() as any;
    expect(jb.duplicate).toBe(true); expect(jb.id).toBe(ja.id);
    const n = await DB.prepare("SELECT COUNT(*) AS n FROM journal_entries WHERE idempotency_key = ?").bind(key).first<{ n: number }>();
    expect(n!.n).toBe(1);
  });
  it("parallel posts get unique, gap-free numbers and all balance", async () => {
    const before = await DB.prepare("SELECT last_value FROM number_sequences WHERE kind='JV'").first<{ last_value: number }>();
    const rs = await Promise.all(Array.from({ length: 12 }, (_, i) =>
      post("/api/journal", acct, entry("2026-12-12", `parallel ${i}`, [line("1010", 100 + i, 0), line("4900", 0, 100 + i)]))));
    expect(rs.every((r) => r.status === 201)).toBe(true);
    const nos = (await Promise.all(rs.map((r) => r.json()))).map((j: any) => j.entryNo as string);
    expect(new Set(nos).size).toBe(12);
    const after = await DB.prepare("SELECT last_value FROM number_sequences WHERE kind='JV'").first<{ last_value: number }>();
    expect(after!.last_value - before!.last_value).toBe(12);
  });
});

describe("reversal and correction", () => {
  it("reversal nets the effect to zero, preserves history, and cannot be repeated", async () => {
    const r = await (await post("/api/journal", acct, entry("2026-12-13", "Wrong sale", [line("1200", 9000, 0, ["agent", ag1]), line("4100", 0, 9000)]))).json() as any;
    const before = await bal(["agent", ag1]);
    const rev = await post(`/api/journal/${r.id}/reverse`, acct, { reason: "Entered against wrong agent" });
    expect(rev.status).toBe(201);
    expect(await bal(["agent", ag1])).toBe(before - 9000);
    const d = await (await get(`/api/journal/${r.id}`, acct)).json() as any;
    expect(d.entry.status).toBe("reversed");
    expect(d.entry.reversed_by_entry_id).toBeTruthy();
    expect(d.corrections.length).toBe(1);
    expect(d.lines[0].debit).toBe(9000); // original lines untouched
    expect((await post(`/api/journal/${r.id}/reverse`, acct, { reason: "again" })).status).toBe(409);
    const revId = ((await rev.json()) as any).reversalId;
    expect((await post(`/api/journal/${revId}/reverse`, acct, { reason: "undo the undo" })).status).toBe(400);
  });
  it("correction replaces an entry atomically and links all three entries", async () => {
    const r = await (await post("/api/journal", acct, entry("2026-12-14", "Sale 5000 typo", [line("1200", 5000, 0, ["agent", ag2]), line("4100", 0, 5000)]))).json() as any;
    const before2 = await bal(["agent", ag2]);
    const c = await post(`/api/journal/${r.id}/correct`, acct, {
      reason: "Amount typo", replacement: entry("2026-12-14", "Sale 500", [line("1200", 500, 0, ["agent", ag2]), line("4100", 0, 500)]),
    });
    expect(c.status).toBe(201);
    const j = await c.json() as any;
    expect(j.replacementId).toBeTruthy();
    expect(await bal(["agent", ag2])).toBe(before2 - 5000 + 500);
    const row = await DB.prepare("SELECT status, replaced_by_entry_id FROM journal_entries WHERE id=?").bind(r.id).first<any>();
    expect(row.status).toBe("reversed"); expect(row.replaced_by_entry_id).toBe(j.replacementId);
  });
  it("a failing replacement rolls back the whole correction", async () => {
    const r = await (await post("/api/journal", acct, entry("2026-12-14", "Keep me", [line("1010", 300, 0), line("4900", 0, 300)]))).json() as any;
    const bad = await post(`/api/journal/${r.id}/correct`, acct, { reason: "bad replacement", replacement: entry("2026-12-14", "unbalanced", [line("1010", 300, 0), line("4900", 0, 1)]) });
    expect(bad.status).toBe(400);
    const row = await DB.prepare("SELECT status FROM journal_entries WHERE id=?").bind(r.id).first<any>();
    expect(row.status).toBe("posted");
  });
  it("trial balance still balances after reversals", async () => {
    const tb = await (await get("/api/trial-balance?to=2026-12-31", admin)).json() as any;
    expect(tb.balanced).toBe(true);
  });
});

describe("accounting periods", () => {
  it("closed period blocks posting and reversal into it; super admin can reopen", async () => {
    const p = await (await get("/api/periods", admin)).json() as any;
    const id = p.periods.find((x: any) => x.label === "FY2026-27").id;
    const tmp = await (await post("/api/journal", acct, entry("2026-12-15", "before close", [line("1010", 100, 0), line("4900", 0, 100)]))).json() as any;
    expect((await post(`/api/periods/${id}/close`, adminRole, {})).status).toBe(200);
    expect((await post("/api/journal", acct, entry("2026-12-16", "after close", [line("1010", 100, 0), line("4900", 0, 100)]))).status).toBe(409);
    expect((await post(`/api/journal/${tmp.id}/reverse`, acct, { reason: "period closed", date: "2026-12-16" })).status).toBe(409);
    expect((await post(`/api/periods/${id}/reopen`, adminRole, {})).status).toBe(403);
    expect((await post(`/api/periods/${id}/reopen`, admin, {})).status).toBe(200);
    expect((await post("/api/journal", acct, entry("2026-12-16", "after reopen", [line("1010", 100, 0), line("4900", 0, 100)]))).status).toBe(201);
  });
  it("a date in a new financial year auto-creates that open period (Jul-Jun)", async () => {
    expect((await post("/api/journal", acct, entry("2027-07-02", "next fy", [line("1010", 100, 0), line("4900", 0, 100)]))).status).toBe(201);
    const p = await (await get("/api/periods", admin)).json() as any;
    expect(p.periods.some((x: any) => x.label === "FY2027-28" && x.startDate === "2027-07-01")).toBe(true);
  });
});

describe("permissions", () => {
  const mk = () => entry("2026-12-20", "perm test", [line("1010", 100, 0), line("4900", 0, 100)]);
  it("staff cannot post, view journal, view accounts, or see the trial balance", async () => {
    expect((await post("/api/journal", staff, mk())).status).toBe(403);
    expect((await get("/api/journal", staff)).status).toBe(403);
    expect((await get("/api/accounts", staff)).status).toBe(403);
    expect((await get("/api/trial-balance", staff)).status).toBe(403);
  });
  it("accountant can post and reverse but not manage accounts or close periods", async () => {
    expect((await post("/api/journal", acct, mk())).status).toBe(201);
    expect((await post("/api/accounts", acct, { code: "5991", name: "Nope", subtype: "expense" })).status).toBe(403);
    expect((await post("/api/periods/1/close", acct, {})).status).toBe(403);
  });
  it("unauthenticated access is rejected", async () => {
    expect((await get("/api/journal", "")).status).toBe(401);
    expect((await get("/api/trial-balance", "")).status).toBe(401);
  });
  it("actions are audited", async () => {
    const n = await DB.prepare("SELECT COUNT(*) AS n FROM audit_logs WHERE action IN ('journal_posted','journal_reversed','journal_corrected','period_closed')").first<{ n: number }>();
    expect(n!.n).toBeGreaterThan(10);
  });
});
