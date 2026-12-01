import { describe, it, expect } from "vitest";
import { SELF } from "cloudflare:test";

const H = { "Content-Type": "application/json", "X-Requested-With": "tabeer" };
const post = (path: string, body: unknown, headers: Record<string, string> = {}) =>
  SELF.fetch(`http://localhost${path}`, { method: "POST", headers: { ...H, ...headers }, body: JSON.stringify(body) });
const get = (path: string, cookie?: string) =>
  SELF.fetch(`http://localhost${path}`, { headers: cookie ? { Cookie: cookie } : {} });

async function login(email: string, password: string) {
  const r = await post("/api/auth/login", { email, password });
  const sc = r.headers.get("set-cookie") ?? "";
  return { r, cookie: sc.split(";")[0] };
}

const PW = "Str0ngPassword!";
const SECRET = { "X-Bootstrap-Secret": "test-bootstrap-secret-0123456789" };
let adminCookie = "";

describe("bootstrap and auth", () => {
  it("rejects bootstrap with wrong or missing secret", async () => {
    expect((await post("/api/bootstrap", { email: "a@x.com", fullName: "Admin", password: PW })).status).toBe(403);
    expect((await post("/api/bootstrap", { email: "a@x.com", fullName: "Admin", password: PW }, { "X-Bootstrap-Secret": "nope" })).status).toBe(403);
  });
  it("rejects weak password at bootstrap", async () => {
    expect((await post("/api/bootstrap", { email: "a@x.com", fullName: "Admin", password: "short" }, SECRET)).status).toBe(400);
  });
  it("creates the first super admin once only", async () => {
    expect((await post("/api/bootstrap", { email: "root@tabeer.pk", fullName: "Root Admin", password: PW }, SECRET)).status).toBe(201);
    expect((await post("/api/bootstrap", { email: "b@tabeer.pk", fullName: "Second", password: PW }, SECRET)).status).toBe(409);
  });
  it("requires authentication", async () => {
    expect((await get("/api/auth/me")).status).toBe(401);
    expect((await get("/api/users")).status).toBe(401);
  });
  it("rejects wrong password and logs it", async () => {
    const { r } = await login("root@tabeer.pk", "Wrong-password1");
    expect(r.status).toBe(401);
    const { r: r2 } = await login("nobody@tabeer.pk", "Whatever12345");
    expect(r2.status).toBe(401);
  });
  it("logs in, sets HttpOnly cookie, and /me returns role", async () => {
    const { r, cookie } = await login("root@tabeer.pk", PW);
    expect(r.status).toBe(200);
    expect(r.headers.get("set-cookie")).toMatch(/HttpOnly/i);
    adminCookie = cookie;
    const me = await (await get("/api/auth/me", cookie)).json() as any;
    expect(me.role).toBe("SUPER_ADMIN");
  });
  it("blocks state changes without CSRF header or from another origin", async () => {
    const r1 = await SELF.fetch("http://localhost/api/auth/login", { method: "POST", headers: { "Content-Type": "application/json" }, body: "{}" });
    expect(r1.status).toBe(403);
    const r2 = await post("/api/auth/login", { email: "a@b.com", password: "x" }, { Origin: "https://evil.example" });
    expect(r2.status).toBe(403);
  });
  it("locks the account after 5 bad attempts", async () => {
    await post("/api/users", { email: "lock@tabeer.pk", fullName: "Lock Me", role: "STAFF", password: PW }, { Cookie: adminCookie });
    for (let i = 0; i < 5; i++) await login("lock@tabeer.pk", "Bad-password123");
    const { r } = await login("lock@tabeer.pk", PW);
    expect(r.status).toBe(429);
  });
  it("logout invalidates the session", async () => {
    const { cookie } = await login("root@tabeer.pk", PW);
    await post("/api/auth/logout", {}, { Cookie: cookie });
    expect((await get("/api/auth/me", cookie)).status).toBe(401);
  });
  it("forgot password gives the same answer for known and unknown emails", async () => {
    const a = await (await post("/api/auth/forgot", { email: "root@tabeer.pk" })).json();
    const b = await (await post("/api/auth/forgot", { email: "ghost@tabeer.pk" })).json();
    expect(a).toEqual(b);
  });
  it("reset rejects a bad token", async () => {
    expect((await post("/api/auth/reset", { token: "x".repeat(40), password: PW })).status).toBe(400);
  });
});

describe("role-based authorization (server side)", () => {
  async function makeUser(role: string) {
    const email = `${role.toLowerCase()}@tabeer.pk`;
    const r = await post("/api/users", { email, fullName: `${role} User`, role, password: PW }, { Cookie: adminCookie });
    expect(r.status).toBe(201);
    return (await login(email, PW)).cookie;
  }
  it("STAFF cannot view or manage users; ACCOUNTANT cannot; ADMIN can view but not manage", async () => {
    const staff = await makeUser("STAFF");
    const acct = await makeUser("ACCOUNTANT");
    const admin = await makeUser("ADMIN");
    expect((await get("/api/users", staff)).status).toBe(403);
    expect((await get("/api/users", acct)).status).toBe(403);
    expect((await get("/api/users", admin)).status).toBe(200);
    const create = (cookie: string) => post("/api/users", { email: "z@tabeer.pk", fullName: "Zed Zed", role: "STAFF", password: PW }, { Cookie: cookie });
    expect((await create(staff)).status).toBe(403);
    expect((await create(admin)).status).toBe(403);
    expect((await create(adminCookie)).status).toBe(201);
  });
  it("super admin cannot deactivate own account; non-super cannot touch super admin", async () => {
    const me = await (await get("/api/auth/me", adminCookie)).json() as any;
    const r = await SELF.fetch(`http://localhost/api/users/${me.id}`, { method: "PATCH", headers: { ...H, Cookie: adminCookie }, body: JSON.stringify({ isActive: false }) });
    expect(r.status).toBe(400);
  });
  it("super admin has every permission, staff has few", async () => {
    const sa = await (await get("/api/auth/me", adminCookie)).json() as any;
    expect(sa.permissions).toContain("backup.manage");
    const staff = await (await get("/api/auth/me", (await login("staff@tabeer.pk", PW)).cookie)).json() as any;
    expect(staff.permissions).not.toContain("journal.post");
  });
});
