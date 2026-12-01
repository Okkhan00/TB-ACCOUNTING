import { Hono } from "hono";
import type { AppEnv } from "./env";
import { csrfGuard } from "./auth";
import { authRoutes } from "./routes/auth";
import { bootstrapRoutes } from "./routes/bootstrap";
import { userRoutes } from "./routes/users";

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

app.notFound((c) => c.json({ error: "Not found" }, 404));
app.onError((err, c) => {
  console.error(err);
  return c.json({ error: "Internal server error" }, 500);
});

export default app;
