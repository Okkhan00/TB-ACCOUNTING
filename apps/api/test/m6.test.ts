import { describe, it, expect, beforeAll } from "vitest";
import { SELF } from "cloudflare:test";
import { env } from "cloudflare:workers";
import { restoreStatements, validateBackup } from "../../../scripts/restore-lib.mjs";
import { BACKUP_TABLES, unknownTables, sha256Bytes } from "../src/backup";

const H = { "Content-Type": "application/json", "X-Requested-With": "tabeer" };
const PW = "Str0ngPassword!";
const call = (method: string, path: string, cookie: string, body?: unknown) =>
  SELF.fetch(`http://localhost${path}`, { method, headers: { ...H, Cookie: cookie }, body: body === undefined ? undefined : JSON.stringify(body) });
const post = (p: string, c: string, b: unknown) => call("POST", p, c, b);
const get = (p: string, c: string) => call("GET", p, c);
const E = env as unknown as { DB: D1Database; RESTORE_DB: D1Database; FILES: R2Bucket };
let root = "", admin = "", acct = "", staff = "";
let cash = 0, bank = 0, rev = 0, exp = 0, agent = 0, supplier = 0;

async function login(email: string) {
  const r = await SELF.fetch("http://localhost/api/auth/login", { method: "POST", headers: H, body: JSON.stringify({ email, password: PW }) });
  return (r.headers.get("set-cookie") ?? "").split(";")[0];
}
async function mk(role: string) { const email = `${role.toLowerCase()}@t.pk`; await post("/api/users", root, { email, fullName: `${role} User`, role, password: PW }); return login(email); }

beforeAll(async () => {
  await SELF.fetch("http://localhost/api/bootstrap", { method: "POST", headers: { ...H, "X-Bootstrap-Secret": "test-bootstrap-secret-0123456789" }, body: JSON.stringify({ email: "root@t.pk", fullName: "Root", password: PW }) });
  root = await login("root@t.pk"); admin = await mk("ADMIN"); acct = await mk("ACCOUNTANT"); staff = await mk("STAFF");
  const l = await (await get("/api/lookups", root)).json() as any; const by = (a: any[], n: string) => a.find((x: any) => x.name === n).id;
  cash = by(l.cashBank, "Main Cash"); bank = by(l.cashBank, "Bank Account 1"); rev = by(l.revenue, "Ticket Revenue"); exp = by(l.expense, "Office Rent");
  agent = (await (await post("/api/agents", acct, { name: "Agent A", creditLimit: 99999999999 })).json() as any).id;
  supplier = (await (await post("/api/suppliers", acct, { name: "Supplier S", category: "hotel" })).json() as any).id;
  // A realistic spread of data
  const inv = await (await post("/api/invoices", acct, { kind: "sales", partyType: "agent", partyId: agent, date: "2026-12-01", items: [{ description: "Ticket", quantity: 2, unitPrice: 5000000, accountId: rev }] })).json() as any;
  await post(`/api/invoices/${inv.id}/payments`, acct, { date: "2026-12-02", amount: 4000000, accountId: cash, method: "cash" });
  const pi = await (await post("/api/invoices", acct, { kind: "purchase", partyType: "supplier", partyId: supplier, date: "2026-12-02", items: [{ description: "Hotel", quantity: 1, unitPrice: 3000000, accountId: exp }] })).json() as any;
  void pi;
  await post("/api/ie/income", acct, { date: "2026-11-20", amount: 250000, categoryAccountId: rev, accountId: bank, method: "bank_transfer", description: "Commission" });
  const ex = await (await post("/api/ie/expenses", acct, { date: "2026-12-03", amount: 100000, categoryAccountId: exp, accountId: cash, method: "cash", description: "Rent" })).json() as any;
  await post("/api/cash-bank/transfer", acct, { date: "2026-12-04", fromAccountId: cash, toAccountId: bank, amount: 500000 });
  await post(`/api/journal/${ex.id}/reverse`, acct, { reason: "entered by mistake" });
  const fd = new FormData(); fd.append("file", new Blob([new TextEncoder().encode("%PDF-1.4\n%%EOF")], { type: "application/pdf" }), "a.pdf");
  await SELF.fetch(`http://localhost/api/attachments/entry/${inv.entryId ?? ex.id}`, { method: "POST", headers: { "X-Requested-With": "tabeer", Cookie: acct }, body: fd });
});

describe("dashboard", () => {
  const R = "from=2026-07-01&to=2026-12-31";
  it("every figure matches the books", async () => {
    const d = await (await get(`/api/dashboard?${R}`, acct)).json() as any; const t = d.totals;
    const sum = async (sql: string) => (await E.DB.prepare(sql).first<any>()).n as number;
    expect(t.sales).toBe(10000000);
    expect(t.agentOutstanding).toBe(6000000); expect(t.supplierOutstanding).toBe(3000000); expect(t.customerOutstanding).toBe(0);
    expect(t.receivables).toBe(6000000); expect(t.payables).toBe(3000000);
    expect(t.cashInHand).toBe(await sum("SELECT SUM(l.debit-l.credit) AS n FROM journal_lines l JOIN chart_of_accounts a ON a.id=l.account_id WHERE a.subtype='cash'"));
    expect(t.bankBalance).toBe(500000 + 250000);
    expect(t.income).toBe(10000000 + 250000);
    expect(t.expenses).toBe(3000000);               // the 100,000 rent entry was reversed
    expect(t.netProfit).toBe(t.income - t.expenses);
    expect(t.pendingReceipts).toBe(6000000); expect(t.pendingPayments).toBe(3000000);
    expect(d.months.find((m: any) => m.month === "2026-12").income).toBe(10000000);
    expect(d.months.reduce((s: number, m: any) => s + m.net, 0)).toBe(t.netProfit);
    expect(d.topAgents[0]).toMatchObject({ name: "Agent A", sales: 10000000, outstanding: 6000000 });
    expect(d.topSuppliers[0]).toMatchObject({ name: "Supplier S", outstanding: 3000000 });
    expect(d.recent.length).toBe((await E.DB.prepare("SELECT MIN(10, COUNT(*)) AS n FROM journal_entries").first<any>()).n); expect(d.daily.length).toBeGreaterThanOrEqual(2);
  });
  it("date range changes the figures; as-of balances ignore later entries", async () => {
    const d = await (await get("/api/dashboard?from=2026-12-02&to=2026-12-02", acct)).json() as any;
    expect(d.totals.sales).toBe(0); expect(d.totals.agentOutstanding).toBe(6000000);
    const early = await (await get("/api/dashboard?from=2026-07-01&to=2026-11-30", acct)).json() as any;
    expect(early.totals.agentOutstanding).toBe(0); expect(early.totals.income).toBe(250000);
  });
  it("validates input and needs login; staff can view", async () => {
    expect((await get("/api/dashboard?from=2026-12-31&to=2026-01-01", acct)).status).toBe(400);
    expect((await get("/api/dashboard?from=nope", acct)).status).toBe(400);
    expect((await get("/api/dashboard", "")).status).toBe(401);
    expect((await get("/api/dashboard", staff)).status).toBe(200);
  });
});

describe("settings", () => {
  it("admin can view but not change; super admin can change; invalid rejected; reflected on documents", async () => {
    expect((await get("/api/settings", admin)).status).toBe(200);
    expect((await call("PUT", "/api/settings", admin, { company_name: "Hacked" })).status).toBe(403);
    expect((await get("/api/settings", acct)).status).toBe(403);
    expect((await call("PUT", "/api/settings", root, { company_name: "X" })).status).toBe(400);
    expect((await call("PUT", "/api/settings", root, { company_name: "TABEER TRAVEL & TOURS", company_email: "not-an-email" })).status).toBe(400);
    expect((await call("PUT", "/api/settings", root, { company_name: "TABEER TRAVEL & TOURS", company_address: "Mall Road, Lahore", company_phone: "042-111", company_email: "info@tabeer.pk" })).status).toBe(200);
    const s = await (await get("/api/settings", root)).json() as any;
    expect(s.settings.company_address).toBe("Mall Road, Lahore");
    const inv = (await DB().prepare("SELECT id FROM invoices LIMIT 1").first<any>()).id;
    expect(((await (await get(`/api/invoices/${inv}`, acct)).json()) as any).company.company_phone).toBe("042-111");
  });
});
const DB = () => E.DB;

describe("audit trail", () => {
  it("records who did what, filterable; staff cannot see it", async () => {
    expect((await get("/api/audit", staff)).status).toBe(403);
    const all = await (await get("/api/audit", acct)).json() as any;
    expect(all.items.length).toBeGreaterThan(5);
    const posted = await (await get("/api/audit?action=journal_posted", acct)).json() as any;
    expect(posted.items.every((i: any) => i.action === "journal_posted")).toBe(true);
    expect(posted.items[0].userName).toBe("ACCOUNTANT User");
    const rev = await (await get("/api/audit?action=journal_reversed", acct)).json() as any;
    expect(rev.items.length).toBe(1); expect(JSON.parse(rev.items[0].details).reason).toBe("entered by mistake");
    expect(((await (await get("/api/audit?q=settings", acct)).json()) as any).items.some((i: any) => i.action === "settings_updated")).toBe(true);
  });
  it("pages with a cursor", async () => {
    const p1 = await (await get("/api/audit", acct)).json() as any;
    if (p1.nextBefore) { const p2 = await (await get(`/api/audit?before=${p1.nextBefore}`, acct)).json() as any; expect(p2.items[0].id).toBeLessThan(p1.nextBefore); }
    const small = await (await get("/api/audit?before=3", acct)).json() as any; expect(small.items.every((i: any) => i.id < 3)).toBe(true);
  });
  it("corrections and login history are listed; the audit table cannot be edited", async () => {
    const c = await (await get("/api/audit/corrections", acct)).json() as any;
    expect(c.corrections[0]).toMatchObject({ reason: "entered by mistake", by: "ACCOUNTANT User" });
    expect(((await (await get("/api/audit/logins", acct)).json()) as any).history.length).toBeGreaterThan(3);
    await expect(E.DB.prepare("UPDATE audit_logs SET action='x' WHERE id=1").run()).rejects.toThrow(/append-only/);
    await expect(E.DB.prepare("DELETE FROM audit_logs").run()).rejects.toThrow(/append-only/);
  });
});

describe("backup and restore", () => {
  let id = 0, sha = "", file: any;
  it("only a super admin can use backups", async () => {
    for (const c of [admin, acct, staff]) { expect((await get("/api/backups", c)).status).toBe(403); expect((await post("/api/backups", c, {})).status).toBe(403); }
    expect((await get("/api/backups", "")).status).toBe(401);
  });
  it("covers every table in the schema", async () => {
    expect(await unknownTables(E.DB)).toEqual([]);
    const { results } = await E.DB.prepare("SELECT name FROM sqlite_master WHERE type='table'").all<{ name: string }>();
    for (const t of BACKUP_TABLES) expect(results.map((r) => r.name)).toContain(t);
  });
  it("creates a private, checksummed, self-verified backup in R2", async () => {
    const r = await post("/api/backups", root, {}); expect(r.status).toBe(201);
    const j = await r.json() as any; id = j.id; sha = j.sha256;
    expect(j.verified).toBe(true); expect(j.checks.every((c: any) => c.ok)).toBe(true); expect(j.checks.length).toBeGreaterThanOrEqual(7);
    const list = await (await get("/api/backups", root)).json() as any;
    expect(list.backups[0]).toMatchObject({ id, sha256: sha, createdBy: "Root" }); expect(list.backups[0].verifiedAt).toBeTruthy();
    expect(list.backups[0].rowCounts.journal_entries).toBeGreaterThan(5);
  });
  it("download returns exactly the stored bytes, never cached; each download is audited; secrets excluded", async () => {
    const d = await get(`/api/backups/${id}/download`, root);
    expect(d.status).toBe(200); expect(d.headers.get("cache-control")).toBe("no-store"); expect(d.headers.get("content-disposition")).toMatch(/attachment; filename="tabeer-backup-/);
    const bytes = new Uint8Array(await d.arrayBuffer());
    expect(await sha256Bytes(bytes)).toBe(sha);
    file = JSON.parse(new TextDecoder().decode(bytes));
    expect(Object.keys(file.tables)).not.toContain("sessions"); expect(Object.keys(file.tables)).not.toContain("password_resets");
    expect(JSON.stringify(file)).not.toContain("tb_session");
    expect((await get("/api/backups/99999/download", root)).status).toBe(404);
    expect(((await (await get("/api/audit?action=backup_downloaded", root)).json()) as any).items.length).toBe(1);
  });
  it("no public route serves backup files", async () => {
    for (const path of ["/backups/", "/api/files/backups/x.json", "/api/attachments/backups"]) { const r = await SELF.fetch(`http://localhost${path}`); expect([401, 404, 200]).toContain(r.status); if (r.status === 200) expect(await r.text()).not.toContain("tabeer-backup"); }
  });
  it("verification catches a damaged file", async () => {
    const key = (await E.DB.prepare("SELECT r2_key FROM backups WHERE id=?").bind(id).first<any>()).r2_key;
    const good = await (await E.FILES.get(key))!.arrayBuffer();
    const bad = new Uint8Array(good.slice(0)); bad[bad.length - 5] = bad[bad.length - 5] ^ 0xff;
    await E.FILES.put(key, bad);
    const v = await (await post(`/api/backups/${id}/verify`, root, {})).json() as any;
    expect(v.ok).toBe(false); expect(v.checks.find((c: any) => /Checksum/.test(c.label)).ok).toBe(false);
    await E.FILES.put(key, good);
    expect(((await (await post(`/api/backups/${id}/verify`, root, {})).json()) as any).ok).toBe(true);
    expect((await post("/api/backups/99999/verify", root, {})).status).toBe(404);
  });
  it("verification notices a missing attachment file", async () => {
    const att = (await E.DB.prepare("SELECT r2_key FROM attachments LIMIT 1").first<any>()).r2_key;
    const obj = await (await E.FILES.get(att))!.arrayBuffer(); await E.FILES.delete(att);
    const v = await (await post(`/api/backups/${id}/verify`, root, {})).json() as any;
    expect(v.ok).toBe(false); expect(v.checks.find((c: any) => /attachment/.test(c.label)).ok).toBe(false);
    await E.FILES.put(att, obj);
  });
  it("RESTORE: rebuilding a fresh database from the backup reproduces every table exactly", async () => {
    const stmts: string[] = restoreStatements(file);
    await E.RESTORE_DB.batch(stmts.map((s) => E.RESTORE_DB.prepare(s)));
    for (const t of BACKUP_TABLES) {
      const cols = file.tables[t].columns as string[];
      const rowsOf = async (db: D1Database) => (await db.prepare(`SELECT * FROM ${t} ORDER BY rowid`).all<Record<string, unknown>>()).results.map((r) => cols.map((c) => r[c]));
      const restored = await rowsOf(E.RESTORE_DB);
      expect(JSON.stringify(restored), `${t}: restored vs backup file`).toBe(JSON.stringify(file.tables[t].rows));
      const live = await rowsOf(E.DB);
      // audit_logs keeps growing after the backup was taken (downloads, verifications), so the live table only starts with the backup's rows
      const expected = t === "audit_logs" ? live.slice(0, restored.length) : live;
      expect(JSON.stringify(expected), `${t}: live vs backup`).toBe(JSON.stringify(restored));
    }
    const tb = async (db: D1Database) => (await db.prepare("SELECT SUM(debit) AS d, SUM(credit) AS c FROM journal_lines").first<any>());
    const [o, r] = [await tb(E.DB), await tb(E.RESTORE_DB)]; expect(r).toEqual(o); expect(r.d).toBe(r.c);
  });
  it("the restored database is still protected and keeps counting from the right place", async () => {
    await expect(E.RESTORE_DB.prepare("UPDATE journal_lines SET debit = debit + 1 WHERE id = 1").run()).rejects.toThrow(/immutable/);
    await expect(E.RESTORE_DB.prepare("DELETE FROM journal_entries WHERE id = 1").run()).rejects.toThrow();
    const max = (await E.DB.prepare("SELECT MAX(id) AS m FROM journal_entries").first<any>()).m;
    const ins = await E.RESTORE_DB.prepare("INSERT INTO audit_logs (action, entity) VALUES ('probe','x')").run();
    expect(ins.meta.last_row_id).toBeGreaterThan(0);
    const seq = (await E.RESTORE_DB.prepare("SELECT seq FROM sqlite_sequence WHERE name='journal_entries'").first<any>()).seq;
    expect(seq).toBeGreaterThanOrEqual(max);
  });
  it("restore refuses a backup whose books do not balance, or a file that is not a backup", () => {
    const bad = JSON.parse(JSON.stringify(file)); const di = bad.tables.journal_lines.columns.indexOf("debit");
    bad.tables.journal_lines.rows[0][di] += 1;
    expect(() => restoreStatements(bad)).toThrow(/does not balance/);
    expect(() => validateBackup({ hello: 1 })).toThrow(/not a TABEER backup/);
    const missing = JSON.parse(JSON.stringify(file)); delete missing.tables.agents;
    expect(() => restoreStatements(missing)).toThrow(/missing table: agents/);
  });
  it("restore escapes awkward text safely", async () => {
    const tricky = JSON.parse(JSON.stringify(file)); const si = tricky.tables.settings.columns.indexOf("value");
    tricky.tables.settings.rows[0][si] = "O'Brien; DROP TABLE users; --";
    const stmts: string[] = restoreStatements(tricky);
    expect(stmts.some((s) => s.includes("O''Brien; DROP TABLE users; --"))).toBe(true);
    expect(stmts.some((s) => /^DROP/i.test(s))).toBe(false);
  });
});
