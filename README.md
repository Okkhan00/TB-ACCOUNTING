# TABEER ACCOUNTING

Cloud accounting ERP for **TABEER TRAVEL & TOURS** (PKR, English, financial year July–June).
Stack: React + Vite + TypeScript + Tailwind, Cloudflare Worker (Hono) API, D1 (SQLite), R2.

> **Status: Milestone 1 of 6.** Done and tested: schema + migrations, accounting core (money, journal
> validation, balances, financial year), authentication, roles/permissions, user management, login UI.
> Not built yet (they are hidden from the menu, not faked): dashboard, agents, suppliers, ledgers,
> transactions, receipts/payments, cash & bank, income/expenses, invoices, reports, settings/backup,
> chart-of-accounts screens.

## Layout
```
packages/core   Pure TS accounting engine (integer paisa) + permission matrix, with unit tests
apps/api        Cloudflare Worker API (Hono) — also serves the built web app (same origin)
apps/web        React app
migrations      Numbered D1 migrations (0001 schema, 0002 seed)
```

## Run locally
```
npm install --legacy-peer-deps
npm run build:web
cd apps/api
echo 'BOOTSTRAP_SECRET=choose-a-long-random-secret' > .dev.vars
npx wrangler d1 migrations apply DB --local
npx wrangler dev            # http://localhost:8787
```
Create the first admin (once only):
```
curl -X POST http://localhost:8787/api/bootstrap \
  -H 'Content-Type: application/json' -H 'X-Requested-With: tabeer' \
  -H 'X-Bootstrap-Secret: <your BOOTSTRAP_SECRET>' \
  -d '{"email":"you@example.com","fullName":"Your Name","password":"A-Strong-Password1"}'
```
Password rules: 10+ characters with upper case, lower case and a digit.

## Tests
```
npm test                      # core accounting engine
npm test -w @tabeer/api       # API auth + role authorization on a real local D1
```

## Deploy to Cloudflare (first time)
1. `npx wrangler login`
2. `npx wrangler d1 create tabeer-accounting-db` → put the returned `database_id` in `apps/api/wrangler.toml`.
3. `npx wrangler r2 bucket create tabeer-accounting-files`
4. `npm run build:web`
5. `cd apps/api && npx wrangler d1 migrations apply DB --remote`
6. `npx wrangler secret put BOOTSTRAP_SECRET` (long random value)
7. Set `APP_URL` in `wrangler.toml` to your public URL, then `npx wrangler deploy`
8. Run the bootstrap `curl` against your public URL, then delete the secret: `npx wrangler secret delete BOOTSTRAP_SECRET`

Optional password-reset email: `wrangler secret put RESEND_API_KEY` and `MAIL_FROM` (Resend). Without these,
the reset link is not emailed; an admin can set a new password from User Management.

## Design notes
- Money is integer paisa everywhere. Journal triggers in SQLite make posted entries immutable (no update/delete of
  lines, no change of amount/date), block posting into closed periods, and make the audit log append-only.
- The web app is served by the same Worker as the API so session cookies are first-party (HttpOnly, Secure, SameSite=Lax).
  State-changing requests also need an `X-Requested-With` header and a same-origin `Origin`.
- Password hashing is PBKDF2-SHA256 at 100,000 iterations, the maximum the Workers runtime allows. The count is
  stored per hash so it can be raised if Cloudflare lifts the cap.
- Login locks an account for 15 minutes after 5 failed attempts; every attempt is recorded in login history.
