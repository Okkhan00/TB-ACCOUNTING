import { useCallback, useEffect, useState, type FormEvent } from "react";
import { ROLES } from "@tabeer/core";
import { api } from "../api";
import { useAuth } from "../auth";

interface U { id: number; email: string; fullName: string; role: string; isActive: number; lastLoginAt: string | null }
interface H { id: number; email: string; success: number; reason: string | null; ip: string | null; createdAt: string }

export function Users() {
  const { can, me } = useAuth();
  const manage = can("users.manage");
  const [users, setUsers] = useState<U[]>([]);
  const [history, setHistory] = useState<H[]>([]);
  const [error, setError] = useState("");
  const [tab, setTab] = useState<"users" | "history">("users");
  const [form, setForm] = useState({ fullName: "", email: "", role: "STAFF", password: "" });
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    try {
      setUsers((await api<{ users: U[] }>("/users")).users);
      setHistory((await api<{ history: H[] }>("/users/login-history")).history);
    } catch (e) { setError(e instanceof Error ? e.message : "Failed to load"); }
  }, []);
  useEffect(() => { void load(); }, [load]);

  const create = async (e: FormEvent) => {
    e.preventDefault(); setBusy(true); setError("");
    try { await api("/users", { body: form }); setForm({ fullName: "", email: "", role: "STAFF", password: "" }); await load(); }
    catch (err) { setError(err instanceof Error ? err.message : "Failed"); }
    finally { setBusy(false); }
  };
  const patch = async (id: number, body: object) => {
    setError("");
    try { await api(`/users/${id}`, { method: "PATCH", body }); await load(); }
    catch (err) { setError(err instanceof Error ? err.message : "Failed"); }
  };
  const roles = ROLES.filter((r) => r !== "SUPER_ADMIN" || me?.role === "SUPER_ADMIN");

  return (
    <div>
      <h1 className="text-xl font-semibold text-navy-900">User Management</h1>
      {error && <div role="alert" className="mt-3 rounded-md bg-red-50 px-3 py-2 text-sm text-red-700">{error}</div>}
      <div className="mt-4 flex gap-1 border-b border-slate-200 text-sm">
        {(["users", "history"] as const).map((t) => (
          <button key={t} onClick={() => setTab(t)}
            className={`px-4 py-2 ${tab === t ? "border-b-2 border-royal-600 font-semibold text-royal-700" : "text-slate-500"}`}>
            {t === "users" ? "Users" : "Login history"}
          </button>
        ))}
      </div>

      {tab === "users" && (
        <>
          {manage && (
            <form onSubmit={create} className="card mt-4 grid gap-3 p-4 md:grid-cols-5">
              <input className="input" placeholder="Full name" required value={form.fullName} onChange={(e) => setForm({ ...form, fullName: e.target.value })} />
              <input className="input" type="email" placeholder="Email" required value={form.email} onChange={(e) => setForm({ ...form, email: e.target.value })} />
              <select className="input" value={form.role} onChange={(e) => setForm({ ...form, role: e.target.value })}>
                {roles.map((r) => <option key={r} value={r}>{r.replace("_", " ")}</option>)}
              </select>
              <input className="input" type="password" placeholder="Temporary password" required autoComplete="new-password" value={form.password} onChange={(e) => setForm({ ...form, password: e.target.value })} />
              <button className="btn-primary" disabled={busy}>Add user</button>
            </form>
          )}
          <div className="card mt-4 overflow-x-auto">
            <table className="w-full min-w-[640px] border-collapse">
              <thead><tr><th className="th">Name</th><th className="th">Email</th><th className="th">Role</th><th className="th">Status</th><th className="th">Last login</th>{manage && <th className="th" />}</tr></thead>
              <tbody>
                {users.map((u) => (
                  <tr key={u.id}>
                    <td className="td">{u.fullName}</td><td className="td">{u.email}</td>
                    <td className="td">
                      {manage && u.id !== me?.id && (u.role !== "SUPER_ADMIN" || me?.role === "SUPER_ADMIN") ? (
                        <select className="input !w-auto !py-1" value={u.role} onChange={(e) => void patch(u.id, { role: e.target.value })}>
                          {roles.map((r) => <option key={r} value={r}>{r.replace("_", " ")}</option>)}
                        </select>
                      ) : u.role.replace("_", " ")}
                    </td>
                    <td className="td">{u.isActive ? <span className="text-emerald-700">Active</span> : <span className="text-slate-500">Disabled</span>}</td>
                    <td className="td num text-slate-500">{u.lastLoginAt ?? "—"}</td>
                    {manage && <td className="td text-right">
                      {u.id !== me?.id && <button className={u.isActive ? "btn-danger !py-1" : "btn-ghost !py-1"} onClick={() => void patch(u.id, { isActive: !u.isActive })}>{u.isActive ? "Disable" : "Enable"}</button>}
                    </td>}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </>
      )}

      {tab === "history" && (
        <div className="card mt-4 max-h-[60vh] overflow-auto">
          <table className="w-full min-w-[560px] border-collapse">
            <thead><tr><th className="th">When (UTC)</th><th className="th">Email</th><th className="th">Result</th><th className="th">Reason</th><th className="th">IP</th></tr></thead>
            <tbody>{history.map((h) => (
              <tr key={h.id}><td className="td num">{h.createdAt}</td><td className="td">{h.email}</td>
                <td className="td">{h.success ? <span className="text-emerald-700">Success</span> : <span className="text-red-700">Failed</span>}</td>
                <td className="td text-slate-500">{h.reason}</td><td className="td text-slate-500">{h.ip}</td></tr>
            ))}</tbody>
          </table>
        </div>
      )}
    </div>
  );
}
