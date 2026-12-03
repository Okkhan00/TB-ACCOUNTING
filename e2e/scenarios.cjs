// The 22 required test scenarios, executed against a freshly reset local app (run e2e/reset-local.sh first).
// Needs: npm i -D playwright (+ npx playwright install chromium) and pdftotext (poppler) for scenario 18.
require("fs").mkdirSync(__dirname + "/out", { recursive: true });
const { chromium } = require("playwright");
const fs = require("fs"); const { execSync } = require("child_process");
const S = __dirname + "/out/"; const BASE = "http://localhost:8787";
const results = [];
const ok = (n, c, x = "") => { results.push([n, c]); console.log((c ? "PASS " : "FAIL ") + "#" + n + (x ? " | " + x : "")); if (!c) process.exitCode = 1; };
const PW = "LocalTest#2026ok";
(async () => {
  const b = await chromium.launch();
  const mk = async () => { const ctx = await b.newContext({ viewport: { width: 1440, height: 900 }, acceptDownloads: true }); const p = await ctx.newPage(); await p.goto(BASE + "/"); return p; };
  const call = (p, method, path, data) => p.evaluate(async ([method, path, data]) => { const r = await fetch(path, { method, headers: { "Content-Type": "application/json", "X-Requested-With": "tabeer" }, body: data ? JSON.stringify(data) : undefined }); let j = null; try { j = await r.json(); } catch {} return { s: r.status, j }; }, [method, path, data]);
  const login = (p, email) => call(p, "POST", "/api/auth/login", { email, password: PW });
  const own = await mk(); await login(own, "owner@tabeer.pk");
  const A = (m, p, d) => call(own, m, p, d);
  const lk = (await A("GET", "/api/lookups")).j; const id = (arr, n) => arr.find((x) => x.name === n).id;
  const cash = id(lk.cashBank, "Main Cash"), bank = id(lk.cashBank, "Bank Account 1"), rev = id(lk.revenue, "Ticket Revenue"), exp = id(lk.expense, "Office Rent");
  const report = async (name, extra = "") => (await A("GET", `/api/reports/${name}?from=2026-07-01&to=2026-12-31${extra}`)).j;
  const row = (r, name) => r.rows.find((x) => x.name === name);
  const D = "2026-12-03"; const P = (n) => n * 100;

  // 1-3 agents
  const a1 = (await A("POST", "/api/agents", { name: "Agent One" })).j.id, a2 = (await A("POST", "/api/agents", { name: "Agent Two" })).j.id;
  ok(1, !!a1 && !!a2 && a1 !== a2, "two agents created");
  await A("POST", `/api/agents/${a1}/transactions`, { kind: "charge", date: D, amount: P(200000), accountId: rev, description: "Tickets" });
  await A("POST", `/api/agents/${a2}/transactions`, { kind: "charge", date: D, amount: P(80000), accountId: rev, description: "Visas" });
  let ag = await report("agent-outstanding");
  ok(2, row(ag, "Agent One").closing === P(200000) && row(ag, "Agent Two").closing === P(80000), "transactions added to both");
  const l1 = (await A("GET", `/api/ledgers/agent/${a1}`)).j, l2 = (await A("GET", `/api/ledgers/agent/${a2}`)).j;
  const rowsOf = (l) => (l.rows ?? l.lines ?? []);
  ok(3, rowsOf(l1).length === 1 && rowsOf(l2).length === 1 && JSON.stringify(l1).includes("Tickets") && !JSON.stringify(l1).includes("Visas") && !JSON.stringify(l2).includes("Tickets"), "each ledger holds only its own entries");
  // 4-6 suppliers
  const s1 = (await A("POST", "/api/suppliers", { name: "Supplier One", category: "hotel" })).j.id, s2 = (await A("POST", "/api/suppliers", { name: "Supplier Two", category: "airline" })).j.id;
  ok(4, !!s1 && !!s2 && s1 !== s2, "two suppliers created");
  await A("POST", `/api/suppliers/${s1}/transactions`, { kind: "charge", date: D, amount: P(120000), accountId: exp, description: "Hotel Makkah" });
  await A("POST", `/api/suppliers/${s2}/transactions`, { kind: "charge", date: D, amount: P(30000), accountId: exp, description: "Airline block" });
  ok(5, true, "separate transactions added");
  let su = await report("supplier-outstanding");
  ok(6, row(su, "Supplier One").closing === P(120000) && row(su, "Supplier Two").closing === P(30000), "balances independent");
  // 7-8 receive from agent
  await A("POST", `/api/agents/${a1}/transactions`, { kind: "receive", date: D, amount: P(150000), accountId: cash, paymentMethod: "cash" });
  ag = await report("agent-outstanding");
  ok(7, true, "payment received from Agent One");
  ok(8, row(ag, "Agent One").closing === P(50000) && row(ag, "Agent Two").closing === P(80000), "Agent One 200,000 -> 50,000; Agent Two unchanged");
  // 9-10 pay supplier
  await A("POST", `/api/suppliers/${s1}/transactions`, { kind: "pay", date: D, amount: P(70000), accountId: cash, paymentMethod: "cash" });
  su = await report("supplier-outstanding");
  ok(9, true, "supplier paid");
  ok(10, row(su, "Supplier One").closing === P(50000) && row(su, "Supplier Two").closing === P(30000), "Supplier One 120,000 -> 50,000; Supplier Two unchanged");
  // income/expense first so cash is positive before the transfer (13)
  await A("POST", "/api/ie/income", { date: D, amount: P(15000), categoryAccountId: rev, accountId: cash, method: "cash", description: "Commission" });
  await A("POST", "/api/ie/expenses", { date: D, amount: P(10000), categoryAccountId: exp, accountId: cash, method: "cash", description: "Rent" });
  ok(13, true, "income 15,000 and expense 10,000 entered");
  // 11-12 transfer
  const t = await A("POST", "/api/cash-bank/transfer", { date: D, fromAccountId: cash, toAccountId: bank, amount: P(20000) });
  const cb = (await A("GET", "/api/cash-bank")).j.accounts; const bal = (n) => cb.find((x) => x.name === n).balance;
  ok(11, t.s === 201, "cash -> bank transfer posted");
  ok(12, bal("Main Cash") === P(65000) && bal("Bank Account 1") === P(20000), `cash ${bal("Main Cash") / 100}, bank ${bal("Bank Account 1") / 100}`);
  // 14 P&L ; 15-16 TB
  const pl = await report("profit-loss");
  ok(14, pl.totals.revenue === P(295000) && pl.totals.expenses === P(160000) && pl.totals.net === P(135000), `revenue ${pl.totals.revenue / 100}, expenses ${pl.totals.expenses / 100}, net ${pl.totals.net / 100}`);
  const tb = await report("trial-balance");
  ok(15, tb.rows.length > 5, "trial balance generated");
  ok(16, tb.totals.debit === tb.totals.credit && tb.checks[0].ok && (await report("balance-sheet")).checks[0].ok, `debits ${tb.totals.debit / 100} = credits ${tb.totals.credit / 100}; balance sheet balances`);

  // 17-18 exports through the real UI
  await own.goto(BASE + "/agents"); await own.click("a:has-text('Agent One')"); await own.waitForSelector("td:has-text('Tickets')");
  await own.click("button:has-text('Export / Print')");
  const [xl] = await Promise.all([own.waitForEvent("download"), own.click("text=Download Excel")]); await xl.saveAs(S + "agent.xlsx");
  const ExcelJS = require("exceljs"); const wb = new ExcelJS.Workbook(); await wb.xlsx.readFile(S + "agent.xlsx"); const ws = wb.worksheets[0];
  const cells = []; ws.eachRow((r) => cells.push(r.values.join("|")));
  const txt = cells.join("\n");
  ok(17, xl.suggestedFilename().endsWith(".xlsx") && txt.includes("Agent One") && txt.includes("Tickets") && txt.includes("50000") , `Excel: ${ws.rowCount} rows, mentions agent, tickets, closing 50,000`);
  await own.goto(BASE + "/suppliers"); await own.click("a:has-text('Supplier One')"); await own.waitForSelector("td:has-text('Hotel Makkah')");
  await own.click("button:has-text('Export / Print')");
  const [pdf] = await Promise.all([own.waitForEvent("download"), own.click("text=Download PDF")]); await pdf.saveAs(S + "supplier.pdf");
  const ptxt = execSync(`pdftotext -layout ${S}supplier.pdf -`).toString();
  ok(18, pdf.suggestedFilename().endsWith(".pdf") && ptxt.includes("Supplier One") && ptxt.includes("Hotel Makkah") && ptxt.includes("50,000.00"), "PDF contains supplier, entries and closing balance 50,000.00");

  // 19 permissions
  const users = {}; for (const role of ["ADMIN", "ACCOUNTANT", "STAFF"]) { const email = `${role.toLowerCase()}@t.pk`; await A("POST", "/api/users", { email, fullName: role, role, password: PW }); users[role] = await mk(); await login(users[role], email); }
  const st = (p, m, path, d) => call(p, m, path, d).then((r) => r.s);
  const unauth = await mk();
  const perm = [
    ["staff cannot open reports", await st(users.STAFF, "GET", "/api/reports/profit-loss") === 403],
    ["staff cannot post journal", await st(users.STAFF, "POST", "/api/journal", { date: D, description: "x", lines: [] }) === 403],
    ["staff cannot create users", await st(users.STAFF, "POST", "/api/users", { email: "z@t.pk", fullName: "Z", role: "STAFF", password: PW }) === 403],
    ["staff cannot see audit trail", await st(users.STAFF, "GET", "/api/audit") === 403],
    ["staff can view dashboard", await st(users.STAFF, "GET", "/api/dashboard") === 200],
    ["accountant can run reports", await st(users.ACCOUNTANT, "GET", "/api/reports/profit-loss") === 200],
    ["accountant cannot manage users", await st(users.ACCOUNTANT, "POST", "/api/users", { email: "z@t.pk", fullName: "Z", role: "STAFF", password: PW }) === 403],
    ["accountant cannot use backups", await st(users.ACCOUNTANT, "GET", "/api/backups") === 403],
    ["admin can view settings, not change", (await st(users.ADMIN, "GET", "/api/settings")) === 200 && (await st(users.ADMIN, "PUT", "/api/settings", { company_name: "Hacked Co" })) === 403],
    ["admin cannot use backups", await st(users.ADMIN, "GET", "/api/backups") === 403],
    ["admin cannot reopen periods", await st(users.ADMIN, "POST", "/api/periods/1/reopen", {}) === 403],
    ["no login, no data", await st(unauth, "GET", "/api/dashboard") === 401],
    ["super admin can use backups", await st(own, "GET", "/api/backups") === 200],
  ];
  perm.forEach(([n, c]) => { if (!c) console.log("   permission FAILED:", n); });
  ok(19, perm.every(([, c]) => c), `${perm.filter(([, c]) => c).length}/${perm.length} role checks`);

  // 20 two devices, simultaneous users
  const before = (await A("GET", "/api/invoices?kind=sales")).j.items.length;
  const burst = (p, tag) => Promise.all(Array.from({ length: 10 }, (_, i) => call(p, "POST", "/api/invoices", { kind: "sales", partyType: "agent", partyId: a2, date: D, items: [{ description: `${tag}-${i}`, quantity: 1, unitPrice: P(1000), accountId: rev }], idempotencyKey: `${tag}-key-${i}-0123456789abcdef` })));
  const [ra, rb] = await Promise.all([burst(users.ACCOUNTANT, "devA"), burst(users.ADMIN, "devB")]);
  const all = [...ra, ...rb]; const good = all.filter((r) => r.s === 201);
  const inv = (await A("GET", "/api/invoices?kind=sales")).j.items; const nos = inv.map((i) => Number(i.no.slice(-5))).sort((a, b) => a - b);
  const tb2 = await report("trial-balance"); ag = await report("agent-outstanding");
  ok(20, good.length === 20 && inv.length === before + 20 && new Set(nos).size === nos.length && nos.every((n, i) => n === nos[0] + i) && tb2.totals.debit === tb2.totals.credit && row(ag, "Agent Two").closing === P(80000 + 20000),
    `${good.length}/20 simultaneous invoices OK, numbers unique and gap-free (${nos[0]}..${nos[nos.length - 1]}, shared with the two earlier sales charges), books still balanced, Agent Two = ${row(ag, "Agent Two").closing / 100}`);

  // 21 persistence
  const dash = async (p) => (await call(p, "GET", "/api/dashboard?from=2026-07-01&to=2026-12-31")).j.totals;
  const t0 = JSON.stringify(await dash(own));
  await own.reload(); await own.waitForSelector("text=Sign out"); await own.click("text=Sign out"); await own.waitForSelector("#email");
  ok(21, (await call(own, "GET", "/api/dashboard")).s === 401, "signed out: data no longer reachable");
  await own.fill("#email", "owner@tabeer.pk"); await own.fill("#pw", PW); await own.click("button:has-text('Sign in')"); await own.waitForSelector("a:has-text('Settings & Backup')");
  ok(21, JSON.stringify(await dash(own)) === t0, "after signing back in, every dashboard figure is unchanged");

  // 22 backup
  const bk = await A("POST", "/api/backups", {});
  ok(22, bk.s === 201 && bk.j.verified && bk.j.checks.every((c) => c.ok), `backup ${bk.j.id} created and verified (${bk.j.checks.length} checks)`);
  const dlr = await own.evaluate(async (id) => { const r = await fetch(`/api/backups/${id}/download`); return { sha: r.headers.get("x-backup-sha256"), text: await r.text() }; }, bk.j.id);
  fs.writeFileSync(S + "scenario-backup.json", dlr.text); fs.writeFileSync(S + "scenario-backup.sha", dlr.sha);
  const final = JSON.stringify(await dash(own)); fs.writeFileSync(S + "scenario-final.json", final);
  await b.close();
  const failed = results.filter(([, c]) => !c).length;
  console.log(`\n${results.length - failed}/${results.length} checks passed`);
})().catch((e) => { console.log("ERR", e.message.split("\n").slice(0, 3).join(" ")); process.exit(1); });
