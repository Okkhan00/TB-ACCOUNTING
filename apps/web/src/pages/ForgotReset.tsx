import { useState, type FormEvent } from "react";
import { Link, useSearchParams, useNavigate } from "react-router-dom";
import { api } from "../api";
import { Logo } from "../components/Logo";

function Frame({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <div className="grid min-h-full place-items-center bg-navy-900 px-4 py-10">
      <div className="w-full max-w-sm">
        <div className="mb-8 flex justify-center"><Logo light /></div>
        <div className="card space-y-4 p-6">
          <h1 className="text-lg font-semibold text-navy-900">{title}</h1>
          {children}
          <div className="text-center text-sm"><Link to="/" className="text-royal-600 hover:underline">Back to sign in</Link></div>
        </div>
      </div>
    </div>
  );
}

export function Forgot() {
  const [email, setEmail] = useState("");
  const [msg, setMsg] = useState("");
  const [busy, setBusy] = useState(false);
  const submit = async (e: FormEvent) => {
    e.preventDefault(); setBusy(true);
    try { const r = await api<{ message: string }>("/auth/forgot", { body: { email } }); setMsg(r.message); }
    catch { setMsg("Something went wrong. Please try again."); }
    finally { setBusy(false); }
  };
  return (
    <Frame title="Forgot password">
      {msg ? <p className="text-sm text-slate-700">{msg}</p> : (
        <form onSubmit={submit} className="space-y-4">
          <div><label className="label" htmlFor="fe">Email</label>
            <input id="fe" className="input" type="email" required value={email} onChange={(e) => setEmail(e.target.value)} /></div>
          <button className="btn-primary w-full" disabled={busy}>Send reset link</button>
        </form>
      )}
    </Frame>
  );
}

export function Reset() {
  const [params] = useSearchParams();
  const nav = useNavigate();
  const [pw, setPw] = useState(""); const [pw2, setPw2] = useState("");
  const [error, setError] = useState(""); const [busy, setBusy] = useState(false);
  const submit = async (e: FormEvent) => {
    e.preventDefault(); setError("");
    if (pw !== pw2) return setError("Passwords do not match");
    setBusy(true);
    try { await api("/auth/reset", { body: { token: params.get("token") ?? "", password: pw } }); nav("/", { replace: true }); }
    catch (err) { setError(err instanceof Error ? err.message : "Reset failed"); }
    finally { setBusy(false); }
  };
  return (
    <Frame title="Set a new password">
      <form onSubmit={submit} className="space-y-4">
        {error && <div role="alert" className="rounded-md bg-red-50 px-3 py-2 text-sm text-red-700">{error}</div>}
        <div><label className="label" htmlFor="p1">New password</label>
          <input id="p1" className="input" type="password" autoComplete="new-password" required value={pw} onChange={(e) => setPw(e.target.value)} />
          <p className="mt-1 text-xs text-slate-500">At least 10 characters with upper, lower case and a digit.</p></div>
        <div><label className="label" htmlFor="p2">Confirm password</label>
          <input id="p2" className="input" type="password" autoComplete="new-password" required value={pw2} onChange={(e) => setPw2(e.target.value)} /></div>
        <button className="btn-primary w-full" disabled={busy}>Reset password</button>
      </form>
    </Frame>
  );
}
