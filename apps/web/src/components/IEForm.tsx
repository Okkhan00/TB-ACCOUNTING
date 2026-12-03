import { useEffect, useState, type FormEvent } from "react";
import { parsePKR, formatPKR } from "@tabeer/core";
import { api, ApiError } from "../api";
import { ErrorBox, Modal, today } from "./ui";

interface Cat { id: number; code: string; name: string }
interface Lookups { cashBank: Cat[] }
const newKey = () => crypto.randomUUID().replace(/-/g, "");

/** Records an income (receipt) or an expense (payment) that is not tied to an agent/supplier/customer. */
export function IEForm({ kind, onClose, onDone }: { kind: "income" | "expense"; onClose: () => void; onDone: () => void }) {
  const [cats, setCats] = useState<Cat[]>([]); const [lk, setLk] = useState<Lookups | null>(null);
  const [date, setDate] = useState(today()); const [amount, setAmount] = useState(""); const [cat, setCat] = useState(""); const [acc, setAcc] = useState("");
  const [method, setMethod] = useState("cash"); const [desc, setDesc] = useState(""); const [ref, setRef] = useState("");
  const [file, setFile] = useState<File | null>(null);
  const [error, setError] = useState(""); const [busy, setBusy] = useState(false); const [key] = useState(newKey);
  const [newCat, setNewCat] = useState(""); const [addingCat, setAddingCat] = useState(false);

  const loadCats = () => api<{ income: Cat[]; expense: Cat[] }>("/ie/categories").then((r) => setCats(kind === "income" ? r.income : r.expense)).catch((e) => setError(e.message));
  useEffect(() => { void loadCats(); api<Lookups>("/lookups").then(setLk).catch((e) => setError(e.message)); }, [kind]); // eslint-disable-line react-hooks/exhaustive-deps

  const addCat = async () => {
    setError("");
    try { const r = await api<{ id: number }>("/ie/categories", { body: { kind, name: newCat.trim() } }); await loadCats(); setCat(String(r.id)); setNewCat(""); setAddingCat(false); }
    catch (e) { setError(e instanceof Error ? e.message : "Failed"); }
  };

  const submit = async (e: FormEvent) => {
    e.preventDefault(); setError("");
    let paisa: number; try { paisa = parsePKR(amount); } catch { return setError("Enter the amount like 1250 or 1,250.50"); }
    if (paisa <= 0) return setError("Amount must be greater than zero");
    setBusy(true);
    try {
      const r = await api<{ id: number }>(`/ie/${kind === "income" ? "income" : "expenses"}`, { body: {
        date, amount: paisa, categoryAccountId: Number(cat), accountId: Number(acc), method, description: desc || undefined, referenceNo: ref || null, idempotencyKey: key } });
      if (file) {
        const fd = new FormData(); fd.append("file", file);
        const up = await fetch(`/api/attachments/entry/${r.id}`, { method: "POST", headers: { "X-Requested-With": "tabeer" }, body: fd, credentials: "same-origin" });
        if (!up.ok) { const j = await up.json().catch(() => ({})); setError(`Saved, but the attachment failed: ${(j as { error?: string }).error ?? up.status}`); setBusy(false); return; }
      }
      onDone();
    } catch (err) { setError(err instanceof ApiError || err instanceof Error ? err.message : "Failed"); } finally { setBusy(false); }
  };
  const inc = kind === "income";
  return (
    <Modal title={inc ? "New income (receipt)" : "New expense (payment)"} onClose={onClose}>
      <form onSubmit={(e) => void submit(e)} className="space-y-3">
        <ErrorBox msg={error} />
        <div className="grid grid-cols-2 gap-3">
          <div><label className="label" htmlFor="ied">Date</label><input id="ied" type="date" required className="input" value={date} onChange={(e) => setDate(e.target.value)} /></div>
          <div><label className="label" htmlFor="iea">Amount (PKR)</label><input id="iea" required inputMode="decimal" className="input text-right" placeholder="0.00" value={amount} onChange={(e) => setAmount(e.target.value)} /></div>
        </div>
        <div><label className="label" htmlFor="iec">{inc ? "Income category" : "Expense category"}</label>
          <div className="flex gap-2"><select id="iec" required className="input" value={cat} onChange={(e) => setCat(e.target.value)}><option value="">Select…</option>{cats.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}</select>
            <button type="button" className="btn-ghost whitespace-nowrap" onClick={() => setAddingCat((v) => !v)}>+ New</button></div>
          {addingCat && <div className="mt-2 flex gap-2"><input className="input" aria-label="New category name" placeholder="Category name" value={newCat} onChange={(e) => setNewCat(e.target.value)} /><button type="button" className="btn-primary" disabled={newCat.trim().length < 2} onClick={() => void addCat()}>Add</button></div>}
        </div>
        <div className="grid grid-cols-2 gap-3">
          <div><label className="label" htmlFor="ieac">{inc ? "Paid into" : "Paid from"}</label>
            <select id="ieac" required className="input" value={acc} onChange={(e) => setAcc(e.target.value)}><option value="">Select…</option>{lk?.cashBank.map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}</select></div>
          <div><label className="label" htmlFor="iem">Method</label>
            <select id="iem" className="input" value={method} onChange={(e) => setMethod(e.target.value)}><option value="cash">Cash</option><option value="bank_transfer">Bank transfer</option><option value="online">Online payment</option><option value="other">Other</option></select></div>
        </div>
        <div><label className="label" htmlFor="ied2">Description</label><input id="ied2" className="input" maxLength={300} value={desc} onChange={(e) => setDesc(e.target.value)} /></div>
        <div className="grid grid-cols-2 gap-3">
          <div><label className="label" htmlFor="ier">Reference no.</label><input id="ier" className="input" maxLength={60} value={ref} onChange={(e) => setRef(e.target.value)} /></div>
          <div><label className="label" htmlFor="ief">Attachment (optional)</label><input id="ief" type="file" accept=".pdf,.png,.jpg,.jpeg" className="input !p-1.5" onChange={(e) => setFile(e.target.files?.[0] ?? null)} /></div>
        </div>
        {amount && <p className="text-xs text-slate-500">You are posting PKR {(() => { try { return formatPKR(parsePKR(amount)); } catch { return "—"; } })()}</p>}
        <div className="flex justify-end gap-2"><button type="button" className="btn-ghost" onClick={onClose}>Cancel</button><button className="btn-primary" disabled={busy || !lk}>{busy ? "Saving…" : "Save"}</button></div>
      </form>
    </Modal>
  );
}
