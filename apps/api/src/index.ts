import { Hono } from "hono";
import type { AppEnv } from "./env";
import { csrfGuard } from "./auth";
import { authRoutes } from "./routes/auth";
import { bootstrapRoutes } from "./routes/bootstrap";
import { userRoutes } from "./routes/users";
import { accountRoutes, trialBalanceRoutes } from "./routes/accounts";
import { journalRoutes } from "./routes/journal";
import { periodRoutes } from "./routes/periods";
import { partyRoutes, lookupRoutes } from "./routes/parties";
import { ledgerRoutes } from "./routes/ledgers";
import { cashBankRoutes } from "./routes/cashbank";
import { voucherRoutes } from "./routes/vouchers";
import { incomeExpenseRoutes } from "./routes/incomeexp";
import { attachmentRoutes } from "./routes/attachments";
import { invoiceRoutes } from "./routes/invoices";
import { reportRoutes } from "./routes/reports";
import { dashboardRoutes } from "./routes/dashboard";
import { backupRoutes } from "./routes/backup";
import { settingsRoutes } from "./routes/settings";
import { auditRoutes } from "./routes/audit";

const app = new Hono<AppEnv>();

app.use("*", async (c, next) => {
  c.set("ip", c.req.header("CF-Connecting-IP") ?? "unknown");
  await next();
  c.header("X-Content-Type-Options", "nosniff");
  c.header("X-Frame-Options", "DENY");
  c.header("Referrer-Policy", "same-origin");
  c.header("Cache-Control", "no-store");
});
app.use("/api/*", csrfGuard);

app.get("/api/health", async (c) => {
  const r = await c.env.DB.prepare("SELECT 1 AS ok").first();
  return c.json({ ok: !!r, app: "TABEER ACCOUNTING" });
});
app.route("/api/bootstrap", bootstrapRoutes);
app.route("/api/auth", authRoutes);
app.route("/api/users", userRoutes);
app.route("/api/accounts", accountRoutes);
app.route("/api/trial-balance", trialBalanceRoutes);
app.route("/api/journal", journalRoutes);
app.route("/api/periods", periodRoutes);
app.route("/api/agents", partyRoutes("agent"));
app.route("/api/suppliers", partyRoutes("supplier"));
app.route("/api/customers", partyRoutes("customer"));
app.route("/api/lookups", lookupRoutes);
app.route("/api/ledgers", ledgerRoutes);
app.route("/api/cash-bank", cashBankRoutes);
app.route("/api/receipts", voucherRoutes("receipt"));
app.route("/api/payments", voucherRoutes("payment"));
app.route("/api/ie", incomeExpenseRoutes);
app.route("/api/attachments", attachmentRoutes);
app.route("/api/invoices", invoiceRoutes);
app.route("/api/reports", reportRoutes);
app.route("/api/dashboard", dashboardRoutes);
app.route("/api/backups", backupRoutes);
app.route("/api/settings", settingsRoutes);
app.route("/api/audit", auditRoutes);

app.notFound((c) => c.json({ error: "Not found" }, 404));
app.onError((err, c) => {
  console.error(err);
  return c.json({ error: "Internal server error" }, 500);
});

export default app;
