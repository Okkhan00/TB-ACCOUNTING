# Test report

Everything below was **executed**, not assumed. Re-run it yourself with the commands in the last section.

## Automated tests
| Suite | What it covers | Result |
|---|---|---|
| `npm test` (core) | money parsing/formatting, journal validation, reversal maths, balances, financial year, permissions, amount in words | 14 passed |
| `npm test -w @tabeer/api` | 120 tests on a real local D1 + R2 (workerd): authentication & lockout, role authorization, double-entry posting, reversal/correction, period closing, agents/suppliers/customers, ledgers, cash & bank (incl. simultaneous transfers), reconciliation, receipts/payments/income/expenses, attachments, invoices, all 15 reports reconciled to the books, dashboard, settings, audit trail, backup, restore | 120 passed |
| Type checks (core, api, web) | strict TypeScript | clean |

## The 22 required scenarios (`e2e/scenarios.cjs`, real browser + real local app)
| # | Scenario | How it was checked | Result |
|---|---|---|---|
| 1 | Create two agents | API | PASS |
| 2 | Add transactions to both | Agent Outstanding report shows 200,000 and 80,000 | PASS |
| 3 | Ledgers stay independent | each agent's ledger holds only its own entries | PASS |
| 4 | Create two suppliers | API | PASS |
| 5 | Separate supplier transactions | API | PASS |
| 6 | Supplier balances independent | Supplier Outstanding 120,000 and 30,000 | PASS |
| 7 | Receive payment from an agent | 150,000 received | PASS |
| 8 | Agent balance decreases correctly | 200,000 → 50,000; other agent unchanged | PASS |
| 9 | Pay a supplier | 70,000 paid | PASS |
| 10 | Supplier payable decreases correctly | 120,000 → 50,000; other supplier unchanged | PASS |
| 11 | Transfer cash → bank | 20,000 transferred | PASS |
| 12 | Both balances correct | cash 65,000, bank 20,000 | PASS |
| 13 | Income and expense entries | 15,000 income, 10,000 expense | PASS |
| 14 | Profit & Loss | revenue 295,000, expenses 160,000, net 135,000 | PASS |
| 15 | Trial Balance generated | report returned | PASS |
| 16 | Debits = credits | 3,750,000.00 = 3,750,000.00; balance sheet balances | PASS |
| 17 | Agent ledger to Excel | downloaded through the UI; file opened and checked (agent name, entries, closing balance) | PASS |
| 18 | Supplier ledger to PDF | downloaded through the UI; text extracted and checked | PASS |
| 19 | Permissions by role | 13 allow/deny checks across Super Admin, Admin, Accountant, Staff and signed-out | PASS |
| 20 | Multiple devices / simultaneous users | two separate browser sessions fired 10 invoices each at the same moment: 20/20 saved, numbers unique and gap-free, books still balanced | PASS |
| 21 | Persistence after logout/login | signed out (data unreachable), signed in again, every dashboard figure identical | PASS |
| 22 | Backup and restore | backup created and self-verified (7 checks); restored with `scripts/restore.mjs` into a fresh database using the real `wrangler d1 execute`; the app was started on the restored database, the owner signed in with the original password, and every dashboard figure and the trial balance matched | PASS |

## Browser checks per milestone
M1–M3: 21 checks · M4: 14 · M5: 16 · M6: 18 (desktop and 390px-wide mobile, no horizontal page scroll).

## What was NOT tested (needs your live Cloudflare account)
- **Real deployment.** `wrangler deploy --dry-run` validates the bundle and bindings, but no live deploy was run.
- **Real devices.** Scenario 20 used two separate browser sessions on one machine against local D1, which models concurrent users; it is not phones on a real network.
- **Cloudflare D1/R2 limits.** Very large databases (many tens of thousands of entries) have not been load-tested; the backup is built in memory in the Worker.
- **Browser print dialog.** Print views open and contain the right content, but the physical print dialog was not exercised.
- **Password-reset email** needs your Resend key; without it admins reset passwords from User Management.

## Re-running
```
npm test && npm test -w @tabeer/api
npm run typecheck
e2e/reset-local.sh && node e2e/scenarios.cjs     # needs: npm i -D playwright, pdftotext
```
