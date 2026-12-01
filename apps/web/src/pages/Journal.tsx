import { useCallback, useEffect, useMemo, useState, type FormEvent } from "react";
import { parsePKR, formatPKR } from "@tabeer/core";
import { api } from "../api";
import { useAuth } from "../auth";
import { Amount, ErrorBox, Modal, today } from "../components/ui";

interface Entry { id: number; entryNo: string; date: string; kind: string; description: string; referenceNo: string | null; total: number; status: string; createdBy: string }
interface Acc { id: number; code: string; name: string; isControl: number; isActive: number }
interface Detail {
  entry: { id: number; entry_no: string; entry_date: string; kind: string; description: string; reference_no: string | null; notes: string | null; status: string; created_by_name: string; created_at: string };
  lines: { lineNo: number; accountId: number; accountCode: string; accountName: string; debit: number; credit: number; partyType: string | null; partyId: number | null }[];
  corrections: { reason: string; createdAt: string; by: string; originalId: number; reversalId: number; replacementId: number | null }[];
}
interface FormLine { accountId: string; debit: string; credit: string }
const blank = (): FormLine => ({ accountId: "", debit: "", credit: "" });
const newKey = () => crypto.randomUUID().replace(/-/g, "");

export function Journal() {
  const { can } = useAuth();
  const [entries, setEntries] = useState<Entry[]>([]); const [total, setTotal] = useState(0);
  const [accounts, setAccounts] = useState<Acc[]>([]);
  const [q, setQ] = useState(""); const [from, setFrom] = useState(""); const [to, setTo] = useState(""); const [offset, setOffset] = useState(0);
  const [error, setError] = useState("");
  const [editor, setEditor] = useState<null | { correcting?: Detail }>(null);
  const [detail, setDetail] = useState<Detail | null>(null);
  const limit = 25;

  const load = useCallback(async () => {
    const p = new URLSearchParams({ limit: String(limit), offset: String(offset) });
    if (q) p.set("q", q); if (from) p.set("from", from); if (to) p.set("to", to);
    try { const r = await api<{ entries: Entry[]; total: number }>(`/journal?${p}`); setEntries(r.entries); setTotal(r.total); }
    catch (e) { setError(e instanceof Error ? e.message : "Failed"); }
  }, [q, from, to, offset]);
  useEffect(() => { void load(); }, [load]);
  useEffect(() => { api<{ accounts: Acc[] }>("/accounts").then((r) => setAccounts(r.accounts)).catch(() => undefined); }, []);

  const open = async (id: number) => { try { setDetail(await api<Detail>(`/journal/${id}`)); } catch (e) { setError(e instanceof Error ? e.message : "Failed"); } };

  return (
    <div>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h1 className="text-xl font-semibold text-navy-900">Transactions &amp; Journal</h1>
        {can("journal.post") && <button className="btn-primary" onClick={() => setEditor({})}>New journal entry</button>}
      </div>
      <ErrorBox msg={error} />
      <div className="mt-4 flex flex-wrap items-end gap-3">
        <div className="min-w-48 flex-1"><label className="label" htmlFor="jq">Search</label><input id="jq" className="input" placeholder="Entry no, description, reference" value={q} onChange={(e) => { setOffset(0); setQ(e.target.value); }} /></div>
        <div><label className="label" htmlFor="jf">From</label><input id="jf" type="date" className="input" value={from} onChange={(e) => { setOffset(0); setFrom(e.target.value); }} /></div>
        <div><label className="label" htmlFor="jt">To</label><input id="jt" type="date" className="input" value={to} onChange={(e) => { setOffset(0); setTo(e.target.value); }} /></div>
      </div>
      <div className="card mt-4 overflow-x-auto">
        <table className="w-full min-w-[760px] border-collapse">
          <thead><tr><th className="th">Entry no</th><th className="th">Date</th><th className="th">Type</th><th className="th">Description</th><th className="th text-right">Amount</th><th className="th">Status</th></tr></thead>
          <tbody>
            {entries.map((e) => (
              <tr key={e.id} className="cursor-pointer hover:bg-slate-50" onClick={() => void open(e.id)}>
                <td className="td num font-medium text-royal-700">{e.entryNo}</td><td className="td num">{e.date}</td>
                <td className="td capitalize">{e.kind}</td><td className="td">{e.description}</td>
                <td className="td text-right"><Amount v={e.total} /></td>
                <td className="td">{e.status === "reversed" ? <span className="text-amber-700">Reversed</span> : "Posted"}</td>
              </tr>
            ))}
            {!entries.length && <tr><td className="td text-slate-500" colSpan={6}>No entries yet.</td></tr>}
          </tbody>
        </table>
      </div>
      <div className="mt-3 flex items-center justify-between text-sm text-slate-600">
        <span>{total} entries</span>
        <div className="flex gap-2">
          <button className="btn-ghost" disabled={offset === 0} onClick={() => setOffset(Math.max(0, offset - limit))}>Previous</button>
          <button className="btn-ghost" disabled={offset + limit >= total} onClick={() => setOffset(offset + limit)}>Next</button>
        </div>
      </div>

      {detail && <DetailModal d={detail} onClose={() => setDetail(null)}
        onChanged={async () => { setDetail(null); await load(); }}
        onCorrect={() => { setEditor({ correcting: detail }); setDetail(null); }} />}
      {editor && <Editor accounts={accounts} correcting={editor.correcting} onClose={() => setEditor(null)} onSaved={async () => { setEditor(null); await load(); }} />}
    </div>
  );
}

function DetailModal({ d, onClose, onChanged, onCorrect }: { d: Detail; onClose: () => void; onChanged: () => Promise<void>; onCorrect: () => void }) {
  const { can } = useAuth();
  const [reason, setReason] = useState(""); const [busy, setBusy] = useState(false); const [error, setError] = useState(""); const [reversing, setReversing] = useState(false);
  const e = d.entry;
  const canAct = e.status === "posted" && e.kind !== "reversal";
  const reverse = async () => {
    setBusy(true); setError("");
    try { await api(`/journal/${e.id}/reverse`, { body: { reason } }); await onChanged(); }
    catch (err) { setError(err instanceof Error ? err.message : "Failed"); } finally { setBusy(false); }
  };
  return (
    <Modal title={`Entry ${e.entry_no}`} onClose={onClose} wide>
      <ErrorBox msg={error} />
      <div className="mb-3 grid gap-1 text-sm sm:grid-cols-2">
        <div><span className="text-slate-500">Date:</span> {e.entry_date}</div><div><span className="text-slate-500">Type:</span> <span className="capitalize">{e.kind}</span></div>
        <div><span className="text-slate-500">Status:</span> {e.status === "reversed" ? "Reversed" : "Posted"}</div><div><span className="text-slate-500">By:</span> {e.created_by_name} ({e.created_at} UTC)</div>
        <div className="sm:col-span-2"><span className="text-slate-500">Description:</span> {e.description}</div>
        {e.reference_no && <div><span className="text-slate-500">Reference:</span> {e.reference_no}</div>}
      </div>
      <div className="overflow-x-auto rounded border border-slate-200">
        <table className="w-full min-w-[480px] border-collapse">
          <thead><tr><th className="th">Account</th><th className="th text-right">Debit</th><th className="th text-right">Credit</th></tr></thead>
          <tbody>{d.lines.map((l) => <tr key={l.lineNo}><td className="td">{l.accountCode} {l.accountName}{l.partyType ? <span className="ml-2 text-xs text-slate-500">({l.partyType} #{l.partyId})</span> : null}</td>
            <td className="td text-right">{l.debit ? <Amount v={l.debit} /> : ""}</td><td className="td text-right">{l.credit ? <Amount v={l.credit} /> : ""}</td></tr>)}</tbody>
        </table>
      </div>
      {d.corrections.length > 0 && (
        <div className="mt-4 text-sm">
          <h3 className="mb-1 font-semibold text-navy-900">Correction history</h3>
          {d.corrections.map((c, i) => <div key={i} className="rounded bg-amber-50 px-3 py-2 text-amber-900">{c.createdAt} UTC — {c.by}: {c.reason}</div>)}
        </div>
      )}
      {canAct && can("journal.reverse") && (
        <div className="mt-4 border-t border-slate-200 pt-4">
          {!reversing ? (
            <div className="flex flex-wrap gap-2">
              <button className="btn-danger" onClick={() => setReversing(true)}>Reverse entry</button>
              {can("journal.post") && <button className="btn-ghost" onClick={onCorrect}>Correct (reverse and re-enter)</button>}
            </div>
          ) : (
            <div className="space-y-2">
              <label className="label" htmlFor="rr">Reason for reversal (kept in the audit trail)</label>
              <input id="rr" className="input" value={reason} onChange={(ev) => setReason(ev.target.value)} />
              <div className="flex gap-2"><button className="btn-danger" disabled={busy || reason.trim().length < 3} onClick={() => void reverse()}>Confirm reversal</button><button className="btn-ghost" onClick={() => setReversing(false)}>Cancel</button></div>
            </div>
          )}
        </div>
      )}
    </Modal>
  );
}

function Editor({ accounts, correcting, onClose, onSaved }: { accounts: Acc[]; correcting?: Detail; onClose: () => void; onSaved: () => Promise<void> }) {
  const usable = useMemo(() => accounts.filter((a) => a.isActive && !a.isControl), [accounts]);
  const [date, setDate] = useState(correcting?.entry.entry_date ?? today());
  const [kind, setKind] = useState<"general" | "adjustment" | "opening">("general");
  const [description, setDescription] = useState(correcting?.entry.description ?? "");
  const [reference, setReference] = useState(correcting?.entry.reference_no ?? "");
  const [reason, setReason] = useState("");
  const [lines, setLines] = useState<FormLine[]>(correcting
    ? correcting.lines.map((l) => ({ accountId: String(l.accountId), debit: l.debit ? formatPKR(l.debit).replace(/,/g, "") : "", credit: l.credit ? formatPKR(l.credit).replace(/,/g, "") : "" }))
    : [blank(), blank()]);
  const [key] = useState(newKey);
  const [error, setError] = useState(""); const [busy, setBusy] = useState(false);

  const parsed = lines.map((l) => { try { return { d: l.debit ? parsePKR(l.debit) : 0, c: l.credit ? parsePKR(l.credit) : 0, ok: true }; } catch { return { d: 0, c: 0, ok: false }; } });
  const td = parsed.reduce((s, p) => s + p.d, 0); const tc = parsed.reduce((s, p) => s + p.c, 0);
  const set = (i: number, patch: Partial<FormLine>) => setLines(lines.map((l, j) => (j === i ? { ...l, ...patch } : l)));
  const lock = correcting?.lines.some((l) => l.partyType);

  const submit = async (e: FormEvent) => {
    e.preventDefault(); setError("");
    if (parsed.some((p) => !p.ok)) return setError("Check the amounts: use numbers like 1250.50");
    const payload = {
      date, kind, description, referenceNo: reference || null,
      lines: lines.map((l, i) => ({ accountId: Number(l.accountId), debit: parsed[i].d, credit: parsed[i].c })),
    };
    setBusy(true);
    try {
      if (correcting) await api(`/journal/${correcting.entry.id}/correct`, { body: { reason, replacement: payload } });
      else await api("/journal", { body: { ...payload, idempotencyKey: key } });
      await onSaved();
    } catch (err) { setError(err instanceof Error ? err.message : "Failed"); } finally { setBusy(false); }
  };

  return (
    <Modal title={correcting ? `Correct ${correcting.entry.entry_no}` : "New journal entry"} onClose={onClose} wide>
      <form onSubmit={submit} className="space-y-3">
        <ErrorBox msg={error} />
        {lock && <div className="rounded bg-amber-50 px-3 py-2 text-sm text-amber-900">This entry involves an agent, supplier or customer. Corrections of those entries will be available from their own screens.</div>}
        <div className="grid gap-3 sm:grid-cols-4">
          <div><label className="label" htmlFor="jd">Date</label><input id="jd" type="date" required className="input" value={date} onChange={(e) => setDate(e.target.value)} /></div>
          {!correcting && <div><label className="label" htmlFor="jk">Type</label>
            <select id="jk" className="input" value={kind} onChange={(e) => setKind(e.target.value as typeof kind)}><option value="general">General journal</option><option value="adjustment">Adjustment</option><option value="opening">Opening balance</option></select></div>}
          <div className="sm:col-span-2"><label className="label" htmlFor="jr">Reference no.</label><input id="jr" className="input" value={reference} onChange={(e) => setReference(e.target.value)} /></div>
        </div>
        <div><label className="label" htmlFor="jde">Description</label><input id="jde" required className="input" value={description} onChange={(e) => setDescription(e.target.value)} /></div>
        {correcting && <div><label className="label" htmlFor="jcr">Reason for correction</label><input id="jcr" required className="input" value={reason} onChange={(e) => setReason(e.target.value)} /></div>}
        <div className="overflow-x-auto rounded border border-slate-200">
          <table className="w-full min-w-[560px] border-collapse">
            <thead><tr><th className="th">Account</th><th className="th w-36 text-right">Debit (PKR)</th><th className="th w-36 text-right">Credit (PKR)</th><th className="th w-10" /></tr></thead>
            <tbody>
              {lines.map((l, i) => (
                <tr key={i}>
                  <td className="td"><select className="input" required value={l.accountId} aria-label={`Line ${i + 1} account`} onChange={(e) => set(i, { accountId: e.target.value })}>
                    <option value="">Select account…</option>{usable.map((a) => <option key={a.id} value={a.id}>{a.code} {a.name}</option>)}</select></td>
                  <td className="td"><input className="input text-right" inputMode="decimal" aria-label={`Line ${i + 1} debit`} value={l.debit} onChange={(e) => set(i, { debit: e.target.value, credit: e.target.value ? "" : l.credit })} /></td>
                  <td className="td"><input className="input text-right" inputMode="decimal" aria-label={`Line ${i + 1} credit`} value={l.credit} onChange={(e) => set(i, { credit: e.target.value, debit: e.target.value ? "" : l.debit })} /></td>
                  <td className="td">{lines.length > 2 && <button type="button" className="text-slate-400 hover:text-red-600" aria-label={`Remove line ${i + 1}`} onClick={() => setLines(lines.filter((_, j) => j !== i))}>✕</button>}</td>
                </tr>
              ))}
              <tr className="bg-slate-50 font-semibold">
                <td className="td"><button type="button" className="text-sm font-medium text-royal-700" onClick={() => setLines([...lines, blank()])}>+ Add line</button></td>
                <td className="td text-right"><Amount v={td} /></td><td className="td text-right"><Amount v={tc} /></td><td className="td" />
              </tr>
            </tbody>
          </table>
        </div>
        <div className={`text-sm ${td === tc && td > 0 ? "text-emerald-700" : "text-amber-700"}`}>
          {td === tc && td > 0 ? "Balanced" : `Difference: ${formatPKR(Math.abs(td - tc))} — debits must equal credits`}
        </div>
        <div className="flex justify-end gap-2">
          <button type="button" className="btn-ghost" onClick={onClose}>Cancel</button>
          <button className="btn-primary" disabled={busy || td !== tc || td === 0 || !!lock}>{busy ? "Saving…" : correcting ? "Reverse and post correction" : "Post entry"}</button>
        </div>
      </form>
    </Modal>
  );
}
