# TABEER ACCOUNTING

A cloud accounting system for **TABEER TRAVEL & TOURS**: agents, suppliers, walk-in customers, true double-entry books,
invoices, receipts, payments, cash & bank, reports, audit trail and backups.
Currency **PKR** · language **English** · financial year **July–June**.
Built with React + Vite + TypeScript + Tailwind (screens), a Cloudflare Worker (server), D1 (database) and R2 (files and backups).

> **Status: all 6 milestones built and tested.** See [docs/TEST_REPORT.md](docs/TEST_REPORT.md) for exactly what was run and what
> still needs your own Cloudflare account to confirm (a real live deployment and real devices).

## What is inside
| Menu | What it does |
|---|---|
| Dashboard | sales, receivables, payables, cash, bank, income, expenses, profit; monthly and daily charts; top agents; date and financial-year filters |
| Agents / Suppliers | profiles, auto codes, opening balances, credit limits, statements |
| Agent / Supplier / Customer Ledger | Excel-style ledger: resize, hide, sort, search, filter, custom columns, Excel / PDF / print |
| Transactions & Journal | manual journal entries, reverse or correct (nothing is ever deleted) |
| Receipts & Payments | numbered vouchers (RV / PV), A4 print and PDF |
| Cash & Bank | accounts, deposits, withdrawals, transfers (no overdraft), cashbook, bank reconciliation |
| Income & Expenses | categories (add your own), receipts attached |
| Invoices & Vouchers | sales and purchase invoices, payments against invoices, journal vouchers |
| Financial Reports | 15 reports with date range, account filter, search, Excel / PDF / print |
| User Management | users and four roles |
| Settings & Backup | company details, closing financial years, backups |
| Chart of Accounts | the account list |
| Audit Trail | who did what and when; reversals; login history |

Roles: **Super Admin** (everything, backups, settings), **Admin** (users, accounts, closing periods), **Accountant** (day-to-day books and reports), **Staff** (view, create invoices and receipts).

---

# Part 1 — Try it on your own computer (no Cloudflare account needed)

You need **Node.js 20 or newer** (download from nodejs.org) and a terminal.

1. **Open the project.** Download or clone the repository, then open a terminal inside the `TB-ACCOUNTING` folder.
2. **Install.** `npm install --legacy-peer-deps` (the flag is needed because of a version note in the build tools; it is safe).
3. **Build the screens.** `npm run build:web`
4. **Choose a setup secret.** `cd apps/api`, then create a file named `.dev.vars` containing one line:
   `BOOTSTRAP_SECRET=choose-a-long-random-secret-here`
5. **Create the local database.** `npx wrangler d1 migrations apply DB --local`
6. **Start.** `npx wrangler dev` and open **http://localhost:8787**
7. **Create the first admin (once).** In a second terminal:
```
curl -X POST http://localhost:8787/api/bootstrap \
  -H "Content-Type: application/json" -H "X-Requested-With: tabeer" \
  -H "X-Bootstrap-Secret: choose-a-long-random-secret-here" \
  -d '{"email":"you@example.com","fullName":"Your Name","password":"A-Strong-Password1"}'
```
Passwords need 10+ characters with upper case, lower case and a digit. After this, sign in on the page. The bootstrap call refuses to run again once an admin exists.

# Part 2 — Put it online on Cloudflare

Do these once. Replace names if you like, but keep them consistent.

1. **Create a free Cloudflare account** at cloudflare.com. R2 (file storage) needs a payment method on file, even though small usage is free.
2. **Log in from the terminal:** `npx wrangler login`
3. **Create the database:** `npx wrangler d1 create tabeer-accounting-db`
   Copy the `database_id` it prints and paste it into `apps/api/wrangler.toml` where it says `REPLACE_WITH_YOUR_D1_DATABASE_ID`.
4. **Create the file/backup storage:** `npx wrangler r2 bucket create tabeer-accounting-files`
   Never make this bucket public. The app is the only way in, and only for signed-in users.
5. **Build the screens:** `npm run build:web`
6. **Create the tables in the online database:** `cd apps/api` then `npx wrangler d1 migrations apply DB --remote`
7. **Set the setup secret:** `npx wrangler secret put BOOTSTRAP_SECRET` and type a long random value.
8. **Set your address:** after your first deploy Cloudflare shows a `*.workers.dev` address. Put it in `wrangler.toml` as `APP_URL`
   (or your own domain later, via the Cloudflare dashboard → Workers → your worker → Domains), then deploy again.
9. **Deploy:** `npx wrangler deploy`. This publishes the server **and** the screens together (one address, no separate frontend deploy).
10. **Create the first admin** with the same `curl` as in Part 1, using your online address, then remove the setup secret:
    `npx wrangler secret delete BOOTSTRAP_SECRET`
11. **Open your address and sign in.** Add users under *User Management*, set company details under *Settings & Backup*.

Optional password-reset emails: `npx wrangler secret put RESEND_API_KEY` and `MAIL_FROM` (Resend service). Without them an Admin sets a new password from User Management.

**Updating later:** pull the new code, `npm run build:web`, `cd apps/api`, `npx wrangler d1 migrations apply DB --remote` (applies only new migrations), `npx wrangler deploy`.

# Part 3 — Backups and recovery

**Take backups.** *Settings & Backup → Backup & restore → Create backup now* (Super Admin only). The app copies every business table
into one file in your private R2 bucket, re-reads it, and checks: file present, SHA-256 checksum, valid format, all tables and row counts,
total debits = total credits, every entry balances, and every attachment file still exists. You see the result immediately; *Verify* repeats it any time.
Do this at least weekly and before closing a financial year. **Download** a copy and keep it somewhere that is not Cloudflare (for example a USB drive).
Backups contain password hashes, so treat the file like cash.

**Attachments** (receipt scans) stay in R2 and the app never deletes them; each backup records and checks them.

**Recovering.** Restoring replaces your books, so it is deliberately a careful procedure and not a button.
*Small mistake in the last 30 days?* Cloudflare D1 can rewind the whole database: `npx wrangler d1 time-travel info DB` then
`npx wrangler d1 time-travel restore DB --timestamp=<time before the mistake>`. (Use this for disasters, not for ordinary corrections: reverse entries instead.)
*Rebuilding from a backup file:*
1. Download the backup `.json` and note the checksum shown in the app.
2. `node scripts/restore.mjs tabeer-backup-….json restore.sql --sha256 <checksum>`. It stops if the file was changed, is not a TABEER backup, or its books do not balance.
3. `npx wrangler d1 create tabeer-accounting-db-2`, and put its name and id into `apps/api/wrangler.toml`.
4. `cd apps/api`, `npx wrangler d1 migrations apply DB --remote`, then `npx wrangler d1 execute DB --remote --file ../../restore.sql`
5. `npx wrangler deploy`, sign in with your usual password, and compare the Dashboard and Trial Balance with what you expect.
Keep the old database until you are sure. This exact procedure was run during testing against a real local D1 (see the test report).

# Part 4 — For developers

```
packages/core   accounting engine (integer paisa), permissions, amount in words — with unit tests
apps/api        Cloudflare Worker API (Hono); also serves the built web app from the same address
apps/web        React app
migrations      numbered D1 migrations
scripts         restore tool (restore.mjs)
e2e             scenario script and local reset helper
docs            test report
```
`npm test` runs all automated tests. `npm run typecheck` checks all three packages. Never edit an applied migration; add a new one.

## Design notes
- Money is integer paisa everywhere. Journal triggers in SQLite make posted entries immutable (no update/delete of
  lines, no change of amount/date), block posting into closed periods, and make the audit log append-only.
- The web app is served by the same Worker as the API so session cookies are first-party (HttpOnly, Secure, SameSite=Lax).
  State-changing requests also need an `X-Requested-With` header and a same-origin `Origin`.
- Password hashing is PBKDF2-SHA256 at 100,000 iterations, the maximum the Workers runtime allows. The count is
  stored per hash so it can be raised if Cloudflare lifts the cap.
- Login locks an account for 15 minutes after 5 failed attempts; every attempt is recorded in login history.

## Accounting engine (M2)
- **One write path:** `apps/api/src/posting.ts`. Every entry is written in a single D1 batch (header, lines, number,
  transaction row, audit row). A final in-database check inserts NULL if debits != credits or the header total
  differs, which aborts and rolls back the whole batch, so an unbalanced entry cannot be stored even by a bug.
- **Numbers** like `JV-2026-27-00001` come from a per-type, per-financial-year counter inside the same batch, so
  they are unique and gap-free (a failed post rolls the counter back too).
- **Idempotency:** send an `idempotencyKey` (or `Idempotency-Key` header); a repeat returns the original entry.
- **Parties:** lines on a control account (receivable/payable) must name an agent, supplier or customer, and only
  the matching control account is allowed for each party type. A party's ledger is a filtered view of the journal.
- **Corrections:** posted entries are never edited. Reverse (mirror entry) or Correct (reverse + replacement, atomic).
  An entry can be reversed once; a reversal cannot be reversed. History is kept and linked.
- **Periods:** the Jul–Jun financial year is created automatically on first use. Closing needs `periods.close`
  (Admin, Super Admin); only a Super Admin can reopen. The database also rejects entries in closed periods.

## Agents, suppliers, customers and ledgers (M3)
- **Codes** are automatic (`AG-0001`, `SU-0001`, `CU-0001`). Edits use a version number, so two people editing the same
  profile cannot silently overwrite each other (the second gets a clear conflict message).
- **Opening balances** are posted as real opening journal entries against *Opening Balance Equity* (3900).
- **Customers:** all walk-in customers live together in one pooled ledger (`CU-0001`), as requested.
- **Agent credit limit** blocks a sale that would exceed it; only users who can manage agents may override.
- **Sub-ledger rule:** an agent/supplier/customer ledger is just the journal filtered by that party, so it can never
  drift from the General Ledger. A test checks that the agent ledgers always add up to Accounts Receivable.
- **Ledger grid:** only *Remarks* and custom columns are editable, and only with an explicit Save / Cancel. Amounts, dates
  and descriptions can never be edited in place; use Reverse (or Correct on the Journal screen) instead. Column widths,
  visibility and custom columns are stored per ledger and shared by all users who can see it.
- **Exports** (Excel, PDF, print) contain exactly the rows and columns you currently see, plus opening, totals and closing.

## Receipts, cash & bank, income & expenses (M4)
- **Vouchers:** every receipt/payment gets a gap-free number (`RV-2026-27-00001`, `PV-…`) in the same atomic step as its
  journal entry. View, print or download an A4 voucher with amount in words and signature lines. Reversing keeps the
  original, marked reversed.
- **Moving money:** deposit (cash→bank), withdrawal (bank→cash) and transfer are one balanced entry, so total cash+bank never
  changes. An account can never go below zero, even when two people transfer at the same instant.
- **Reconciliation:** tick the items on your bank statement; it only saves when the difference is exactly zero. Only the latest
  reconciliation can be undone.
- **Income & expenses** use categories (add your own); they also create a receipt/payment voucher. Attachments (PDF/PNG/JPG,
  5 MB, up to 5 per entry) are checked by file content and **cannot be deleted** once added, to protect the audit trail.

## Invoices and reports (M5)
- **Invoices** are real journal entries with line items. The invoice number is the entry number (`SI-2026-27-00001`,
  `PI-…`), so numbers never skip. *Paid*, *outstanding* and *void* are always worked out from the books (linked receipts/payments
  and the entry's status), never stored twice, so they cannot disagree with the ledger.
- A payment can be recorded against an invoice (never more than what is outstanding). An invoice with payments cannot be
  voided until those payments are reversed. Voiding posts a reversal; nothing is deleted.
- **Reports** are calculated from the journal only. Built-in checks: trial balance debit = credit, balance sheet assets =
  liabilities + equity (unclosed profit shown separately). Outstanding reports equal the control accounts; cashbook/bankbook
  closing equals the sum of cash/bank accounts. Tests assert each of these.
- Reports list at most 5,000 rows; narrow the dates or pick an account if you see the warning.

## Known limits
- `npm audit` reports 2 moderate findings from `uuid` inside the `exceljs` export library (GHSA-w5hq-g745-h8pq, only
  affects calls that pass an output buffer, which this app never does). Install with `npm install --legacy-peer-deps`.

## Dashboard, audit, backup (M6)
- Every dashboard number is a database query (journal, invoices); nothing is stored or typed in. Receivable, payable, cash and bank are *as at* the end date; sales, income, expenses and profit are for the range.
- The audit log is append-only at database level (update and delete are rejected). Entries, reversals, corrections, backups, downloads, setting and user changes, period closing and every login attempt are recorded.
- Backups list every table explicitly; a test fails if a future migration adds a table that the backup does not cover.
- `scripts/restore-lib.mjs` is used by both the command-line restore and the automated tests, so what is tested is what you run.
- Backups are built in memory by the Worker. That is fine for a travel agency's books (tens of thousands of entries); if you ever outgrow it, use D1 Time Travel and `wrangler d1 export` as well.
- One-click restore is intentionally not offered (see Part 3).
- Reports show at most 5,000 rows per run; narrow the dates for more.
- Correcting (not only reversing) an agent/supplier entry from its own ledger screen is done on the Transactions & Journal screen.
