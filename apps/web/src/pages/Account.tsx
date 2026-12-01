import { useState, type FormEvent } from "react";
import { api } from "../api";
import { useAuth } from "../auth";

export function Account() {
  const { me } = useAuth();
  const [current, setCurrent] = useState(""); const [next, setNext] = useState("");
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const submit = async (e: FormEvent) => {
    e.preventDefault(); setBusy(true); setMsg(null);
    try { await api("/auth/change-password", { body: { current, next } }); setMsg({ ok: true, text: "Password changed. Other devices were signed out." }); setCurrent(""); setNext(""); }
    catch (err) { setMsg({ ok: false, text: err instanceof Error ? err.message : "Failed" }); }
    finally { setBusy(false); }
  };
  return (
    <div className="max-w-lg">
      <h1 className="text-xl font-semibold text-navy-900">My Account</h1>
      <div className="card mt-4 p-5 text-sm">
        <div><span className="text-slate-500">Name:</span> {me?.fullName}</div>
        <div><span className="text-slate-500">Email:</span> {me?.email}</div>
        <div><span className="text-slate-500">Role:</span> {me?.role.replace("_", " ")}</div>
      </div>
      <form onSubmit={submit} className="card mt-4 space-y-4 p-5">
        <h2 className="font-semibold text-navy-900">Change password</h2>
        {msg && <div role="status" className={`rounded-md px-3 py-2 text-sm ${msg.ok ? "bg-emerald-50 text-emerald-800" : "bg-red-50 text-red-700"}`}>{msg.text}</div>}
        <div><label className="label" htmlFor="cp">Current password</label>
          <input id="cp" className="input" type="password" autoComplete="current-password" required value={current} onChange={(e) => setCurrent(e.target.value)} /></div>
        <div><label className="label" htmlFor="np">New password</label>
          <input id="np" className="input" type="password" autoComplete="new-password" required value={next} onChange={(e) => setNext(e.target.value)} /></div>
        <button className="btn-primary" disabled={busy}>Update password</button>
      </form>
    </div>
  );
}
