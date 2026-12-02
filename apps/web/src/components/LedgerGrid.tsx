import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { KIND_LABEL, METHOD_LABEL, formatPKR, type LedgerType } from "@tabeer/core";
import { api } from "../api";
import { useAuth } from "../auth";
import { ErrorBox, Modal } from "./ui";
import { exportExcel, exportPdf, printModel, type ExportCell, type ExportModel } from "../lib/export";

export interface LRow {
  lineId: number; entryId: number; entryNo: string; date: string; description: string; kind: string;
  referenceNo: string | null; paymentMethod: string | null; notes: string | null; status: string;
  debit: number; credit: number; balance: number; side: "Dr" | "Cr";
}
interface Col { id: number | null; key: string; label: string; width: number; hidden: boolean; position: number; isCustom: boolean; align: "right" | null }
interface Side { amount: number; side: "Dr" | "Cr" }
interface Data {
  subject: { id: number; code: string; name: string }; opening: Side; closing: Side; totalDebit: number; totalCredit: number;
  rows: LRow[]; columns: Col[]; cells: Record<number, Record<string, string | null>>;
}
type SortState = { key: string; dir: 1 | -1 } | null;
type DisplayRow = LRow & { sr: number };

const ROW_H = 36;
const SORTABLE = new Set(["date", "reference", "description", "type", "debit", "credit", "balance", "method", "sr"]);
const signed = (r: LRow) => (r.side === "Dr" ? r.balance : -r.balance);

interface Props {
  type: LedgerType; id: number; refreshKey?: number;
  /** Rendered at the right of the toolbar, e.g. an "Add transaction" button. */
  toolbarExtra?: ReactNode;
  /** Shows a per-row Reverse button (posted, non-reversal entries). */
  allowReverse?: boolean;
  company?: string;
}

export function LedgerGrid({ type, id, refreshKey = 0, toolbarExtra, allowReverse, company = "TABEER TRAVEL & TOURS" }: Props) {
  const { can } = useAuth();
  const canEdit = can("ledger.edit_meta");
  const canReverse = allowReverse && can("journal.reverse");

  const [data, setData] = useState<Data | null>(null);
  const [error, setError] = useState("");
  const [from, setFrom] = useState(""); const [to, setTo] = useState("");
  const [search, setSearch] = useState(""); const [kind, setKind] = useState("");
  const [sort, setSort] = useState<SortState>(null);
  const [widths, setWidths] = useState<Record<string, number>>({});
  const widthsRef = useRef(widths); widthsRef.current = widths;
  const [hidden, setHidden] = useState<Record<string, boolean>>({});
  const [pending, setPending] = useState<Record<string, string>>({});
  const [editing, setEditing] = useState<{ lineId: number; key: string } | null>(null);
  const [draft, setDraft] = useState("");
  const [saving, setSaving] = useState(false);
  const [menu, setMenu] = useState<"" | "cols" | "export">("");
  const [newCol, setNewCol] = useState("");
  const [reversing, setReversing] = useState<LRow | null>(null);
  const [reason, setReason] = useState("");

  const load = useCallback(async () => {
    const q = new URLSearchParams(); if (from) q.set("from", from); if (to) q.set("to", to);
    try {
      const d = await api<Data>(`/ledgers/${type}/${id}?${q}`);
      setData(d); setError("");
      setWidths(Object.fromEntries(d.columns.map((c) => [c.key, c.width])));
      setHidden(Object.fromEntries(d.columns.map((c) => [c.key, c.hidden])));
    } catch (e) { setError(e instanceof Error ? e.message : "Failed to load ledger"); }
  }, [type, id, from, to]);
  useEffect(() => { void load(); }, [load, refreshKey]);
  useEffect(() => { setPending({}); setEditing(null); }, [type, id]);

  const columns = useMemo(() => (data?.columns ?? []).filter((c) => !hidden[c.key]), [data, hidden]);
  const cellsOf = data?.cells;

  const textOf = useCallback((r: DisplayRow, key: string): string => {
    const ov = cellsOf?.[r.lineId];
    switch (key) {
      case "sr": return String(r.sr);
      case "date": return r.date;
      case "reference": return r.referenceNo ? `${r.entryNo} / ${r.referenceNo}` : r.entryNo;
      case "description": return r.description;
      case "type": return KIND_LABEL[r.kind] ?? r.kind;
      case "debit": return r.debit ? formatPKR(r.debit) : "";
      case "credit": return r.credit ? formatPKR(r.credit) : "";
      case "balance": return `${formatPKR(r.balance)} ${r.side}`;
      case "method": return r.paymentMethod ? (METHOD_LABEL[r.paymentMethod] ?? r.paymentMethod) : "";
      case "remarks": { const p = pending[`${r.lineId}|remarks`]; if (p !== undefined) return p; return ov && "remarks" in ov ? (ov.remarks ?? "") : (r.notes ?? ""); }
      default: { const p = pending[`${r.lineId}|${key}`]; if (p !== undefined) return p; return ov?.[key] ?? ""; }
    }
  }, [cellsOf, pending]);

  const rows: DisplayRow[] = useMemo(() => {
    if (!data) return [];
    let list: DisplayRow[] = data.rows.map((r, i) => ({ ...r, sr: i + 1 }));
    if (kind) list = list.filter((r) => r.kind === kind);
    const s = search.trim().toLowerCase();
    if (s) list = list.filter((r) => [r.date, r.entryNo, r.referenceNo ?? "", r.description, KIND_LABEL[r.kind] ?? r.kind, textOf(r, "remarks"), String(r.debit / 100), String(r.credit / 100), formatPKR(r.debit), formatPKR(r.credit)].join(" ").toLowerCase().includes(s));
    if (sort) {
      const val = (r: DisplayRow): string | number => sort.key === "debit" ? r.debit : sort.key === "credit" ? r.credit : sort.key === "balance" ? signed(r) : sort.key === "sr" ? r.sr : textOf(r, sort.key).toLowerCase();
      list = [...list].sort((a, b) => { const x = val(a), y = val(b); return (x < y ? -1 : x > y ? 1 : a.sr - b.sr) * sort.dir; });
    }
    return list;
  }, [data, kind, search, sort, textOf]);

  // Close the Columns / Export menus on Escape or when clicking anywhere outside them.
  useEffect(() => {
    if (!menu) return;
    const key = (e: KeyboardEvent) => { if (e.key === "Escape") setMenu(""); };
    const click = (e: PointerEvent) => { if (!(e.target as HTMLElement).closest("[data-menu]")) setMenu(""); };
    window.addEventListener("keydown", key); window.addEventListener("pointerdown", click);
    return () => { window.removeEventListener("keydown", key); window.removeEventListener("pointerdown", click); };
  }, [menu]);

  const kinds = useMemo(() => [...new Set((data?.rows ?? []).map((r) => r.kind))], [data]);
  const filtered = !!(kind || search.trim());
  const shownDebit = rows.reduce((s, r) => s + r.debit, 0); const shownCredit = rows.reduce((s, r) => s + r.credit, 0);

  // ----- virtual scrolling -----
  const boxRef = useRef<HTMLDivElement>(null);
  const [scrollTop, setScrollTop] = useState(0); const [viewH, setViewH] = useState(520);
  useEffect(() => {
    const el = boxRef.current; if (!el) return;
    const ro = new ResizeObserver(() => setViewH(el.clientHeight)); ro.observe(el); setViewH(el.clientHeight);
    return () => ro.disconnect();
  }, [data]);
  const start = Math.max(0, Math.floor(scrollTop / ROW_H) - 6);
  const end = Math.min(rows.length, Math.ceil((scrollTop + viewH) / ROW_H) + 6);
  const totalW = columns.reduce((s, c) => s + (widths[c.key] ?? c.width), 0) + (canReverse ? 84 : 0);

  // ----- column preferences -----
  const persist = useCallback(async (changes: { key: string; width?: number; hidden?: boolean }[]) => {
    if (!canEdit) return;
    try { await api(`/ledgers/${type}/${id}/columns`, { method: "PUT", body: { columns: changes } }); }
    catch (e) { setError(e instanceof Error ? e.message : "Could not save column settings"); }
  }, [canEdit, type, id]);

  const startResize = (e: React.PointerEvent, key: string) => {
    e.preventDefault(); e.stopPropagation();
    const x0 = e.clientX; const w0 = widthsRef.current[key] ?? 120;
    const move = (ev: PointerEvent) => setWidths((w) => ({ ...w, [key]: Math.max(50, Math.min(800, Math.round(w0 + ev.clientX - x0))) }));
    const up = () => { window.removeEventListener("pointermove", move); window.removeEventListener("pointerup", up); void persist([{ key, width: widthsRef.current[key] }]); };
    window.addEventListener("pointermove", move); window.addEventListener("pointerup", up);
  };
  const toggleCol = (key: string) => { const h = !hidden[key]; setHidden({ ...hidden, [key]: h }); void persist([{ key, hidden: h }]); };
  const addColumn = async () => {
    if (!newCol.trim()) return;
    try { await api(`/ledgers/${type}/${id}/columns`, { body: { label: newCol.trim() } }); setNewCol(""); await load(); }
    catch (e) { setError(e instanceof Error ? e.message : "Failed"); }
  };
  const removeColumn = async (c: Col) => {
    if (!c.id || !window.confirm(`Delete the "${c.label}" column and everything typed in it? Accounting amounts are not affected.`)) return;
    try { await api(`/ledgers/columns/${c.id}`, { method: "DELETE" }); await load(); }
    catch (e) { setError(e instanceof Error ? e.message : "Failed"); }
  };

  // ----- editing (Remarks and custom columns only) with explicit Save / Cancel -----
  const editable = (c: Col) => canEdit && (c.key === "remarks" || c.isCustom);
  const commit = () => {
    if (!editing) return;
    const r = data?.rows.find((x) => x.lineId === editing.lineId);
    if (r) {
      const current = textOf({ ...r, sr: 0 }, editing.key);
      if (draft !== current) setPending((p) => ({ ...p, [`${editing.lineId}|${editing.key}`]: draft }));
    }
    setEditing(null);
  };
  const pendingCount = Object.keys(pending).length;
  const saveAll = async () => {
    setSaving(true); setError("");
    try {
      const cells = Object.entries(pending).map(([k, value]) => { const [lineId, column] = k.split("|"); return { lineId: Number(lineId), column, value }; });
      await api(`/ledgers/${type}/${id}/cells`, { method: "PUT", body: { cells } });
      await load(); setPending({});
    } catch (e) { setError(e instanceof Error ? e.message : "Save failed"); } finally { setSaving(false); }
  };

  const doReverse = async () => {
    if (!reversing) return;
    try { await api(`/journal/${reversing.entryId}/reverse`, { body: { reason } }); setReversing(null); setReason(""); await load(); }
    catch (e) { setError(e instanceof Error ? e.message : "Failed"); setReversing(null); }
  };

  // ----- exports (use the same filtered, sorted, visible columns the user sees) -----
  const model = (): ExportModel => {
    const d = data!;
    const vis = columns;
    const rowsOut: ExportCell[][] = [];
    const bold: number[] = [];
    const blank = (n: number) => Array.from({ length: n }, () => "");
    const put = (label: string, extra: Partial<Record<string, ExportCell>>) => {
      const row: ExportCell[] = vis.map((c, i) => (i === 0 ? "" : extra[c.key] ?? ""));
      const li = vis.findIndex((c) => c.key === "description"); row[li >= 0 ? li : Math.min(1, vis.length - 1)] = label;
      bold.push(rowsOut.length); rowsOut.push(row);
    };
    put("Opening balance", { balance: { paisa: d.opening.side === "Dr" ? d.opening.amount : -d.opening.amount, kind: "balance" } });
    for (const r of rows) {
      rowsOut.push(vis.map((c) => {
        if (c.key === "debit") return r.debit ? { paisa: r.debit, kind: "money" as const } : "";
        if (c.key === "credit") return r.credit ? { paisa: r.credit, kind: "money" as const } : "";
        if (c.key === "balance") return { paisa: signed(r), kind: "balance" as const };
        return textOf(r, c.key);
      }));
    }
    put(filtered ? "Totals (filtered rows)" : "Totals", { debit: { paisa: shownDebit, kind: "money" }, credit: { paisa: shownCredit, kind: "money" } });
    put("Closing balance", { balance: { paisa: d.closing.side === "Dr" ? d.closing.amount : -d.closing.amount, kind: "balance" } });
    void blank;
    return {
      company, title: `${d.subject.code} ${d.subject.name} - Ledger`,
      subtitle: `Period: ${from || "Beginning"} to ${to || "Today"}${filtered ? " (filtered)" : ""}   |   Currency: PKR`,
      headers: vis.map((c) => c.label), align: vis.map((c) => (c.align === "right" ? "right" : "left")),
      widths: vis.map((c) => widths[c.key] ?? c.width), rows: rowsOut, boldRows: bold,
    };
  };
  const fileBase = data ? `${data.subject.code}_${data.subject.name}_ledger` : "ledger";
  const run = async (fn: () => Promise<void> | void) => { setMenu(""); try { await fn(); } catch (e) { setError(e instanceof Error ? e.message : "Export failed"); } };

  if (!data) return <div className="py-8 text-sm text-slate-500">{error ? <ErrorBox msg={error} /> : "Loading ledger…"}</div>;

  return (
    <div>
      <ErrorBox msg={error} />
      <div className="mb-3 grid grid-cols-2 gap-2 sm:gap-3 lg:grid-cols-4">
        <Stat label="Opening balance" value={`${formatPKR(data.opening.amount)} ${data.opening.side}`} />
        <Stat label={filtered ? "Debit (filtered)" : "Total debit"} value={formatPKR(filtered ? shownDebit : data.totalDebit)} />
        <Stat label={filtered ? "Credit (filtered)" : "Total credit"} value={formatPKR(filtered ? shownCredit : data.totalCredit)} />
        <Stat label="Closing balance" value={`${formatPKR(data.closing.amount)} ${data.closing.side}`} strong />
      </div>

      <div className="mb-2 flex flex-wrap items-end gap-2">
        <div><label className="label" htmlFor={`lg-from-${id}`}>From</label><input id={`lg-from-${id}`} type="date" className="input !w-40" value={from} onChange={(e) => setFrom(e.target.value)} /></div>
        <div><label className="label" htmlFor={`lg-to-${id}`}>To</label><input id={`lg-to-${id}`} type="date" className="input !w-40" value={to} onChange={(e) => setTo(e.target.value)} /></div>
        <div className="min-w-44 flex-1"><label className="label" htmlFor={`lg-q-${id}`}>Search</label><input id={`lg-q-${id}`} className="input" placeholder="Description, reference, amount…" value={search} onChange={(e) => setSearch(e.target.value)} /></div>
        <div><label className="label" htmlFor={`lg-k-${id}`}>Type</label>
          <select id={`lg-k-${id}`} className="input !w-44" value={kind} onChange={(e) => setKind(e.target.value)}><option value="">All types</option>{kinds.map((k) => <option key={k} value={k}>{KIND_LABEL[k] ?? k}</option>)}</select></div>
        {(from || to || search || kind) && <button className="btn-ghost" onClick={() => { setFrom(""); setTo(""); setSearch(""); setKind(""); }}>Clear</button>}
        <div className="relative" data-menu>
          <button className="btn-ghost" onClick={() => setMenu(menu === "cols" ? "" : "cols")} aria-haspopup="true">Columns</button>
          {menu === "cols" && (
            <div className="absolute right-0 z-30 mt-1 w-72 rounded-lg border border-slate-200 bg-white p-3 shadow-lg" role="menu">
              <div className="max-h-64 space-y-1 overflow-y-auto text-sm">
                {data.columns.map((c) => (
                  <div key={c.key} className="flex items-center justify-between gap-2">
                    <label className="flex items-center gap-2"><input type="checkbox" checked={!hidden[c.key]} onChange={() => toggleCol(c.key)} /> {c.label}</label>
                    {c.isCustom && canEdit && <button className="text-xs text-red-600 hover:underline" onClick={() => void removeColumn(c)}>Delete</button>}
                  </div>
                ))}
              </div>
              {canEdit && (
                <div className="mt-3 border-t border-slate-200 pt-3">
                  <label className="label" htmlFor="newcol">Add custom column</label>
                  <div className="flex gap-2"><input id="newcol" className="input" maxLength={40} placeholder="e.g. Ticket No" value={newCol} onChange={(e) => setNewCol(e.target.value)} onKeyDown={(e) => { if (e.key === "Enter") void addColumn(); }} />
                    <button className="btn-primary" onClick={() => void addColumn()}>Add</button></div>
                  <p className="mt-1 text-xs text-slate-500">Custom columns are notes only; they never change any amount.</p>
                </div>
              )}
            </div>
          )}
        </div>
        <div className="relative" data-menu>
          <button className="btn-ghost" onClick={() => setMenu(menu === "export" ? "" : "export")} aria-haspopup="true">Export / Print</button>
          {menu === "export" && (
            <div className="absolute right-0 z-30 mt-1 w-44 overflow-hidden rounded-lg border border-slate-200 bg-white text-sm shadow-lg" role="menu">
              <button className="block w-full px-4 py-2 text-left hover:bg-slate-50" onClick={() => void run(() => exportExcel(model(), fileBase))}>Download Excel</button>
              <button className="block w-full px-4 py-2 text-left hover:bg-slate-50" onClick={() => void run(() => exportPdf(model(), fileBase))}>Download PDF</button>
              <button className="block w-full px-4 py-2 text-left hover:bg-slate-50" onClick={() => void run(() => printModel(model()))}>Print</button>
            </div>
          )}
        </div>
        {toolbarExtra}
      </div>

      {pendingCount > 0 && (
        <div className="mb-2 flex flex-wrap items-center justify-between gap-2 rounded-md border border-amber-300 bg-amber-50 px-3 py-2 text-sm text-amber-900" role="status">
          <span>{pendingCount} unsaved change{pendingCount > 1 ? "s" : ""} (notes only — amounts are never changed here)</span>
          <span className="flex gap-2"><button className="btn-primary !py-1" disabled={saving} onClick={() => void saveAll()}>{saving ? "Saving…" : "Save"}</button><button className="btn-ghost !py-1" disabled={saving} onClick={() => setPending({})}>Cancel</button></span>
        </div>
      )}

      <div ref={boxRef} onScroll={(e) => setScrollTop(e.currentTarget.scrollTop)} className="relative overflow-auto rounded-lg border border-slate-200 bg-white" style={{ height: "clamp(320px, 58vh, 720px)" }}>
        <table className="border-collapse" style={{ width: totalW, tableLayout: "fixed" }}>
          <colgroup>{columns.map((c) => <col key={c.key} style={{ width: widths[c.key] ?? c.width }} />)}{canReverse && <col style={{ width: 84 }} />}</colgroup>
          <thead>
            <tr>
              {columns.map((c) => (
                <th key={c.key} className={`th relative z-10 select-none ${c.align === "right" ? "text-right" : ""}`} style={{ height: ROW_H }} aria-sort={sort?.key === c.key ? (sort.dir === 1 ? "ascending" : "descending") : "none"}>
                  <button type="button" disabled={!SORTABLE.has(c.key) && !c.isCustom && c.key !== "remarks"} className="w-full truncate text-inherit" style={{ textAlign: c.align === "right" ? "right" : "left" }}
                    onClick={() => setSort(sort?.key !== c.key ? { key: c.key, dir: 1 } : sort.dir === 1 ? { key: c.key, dir: -1 } : null)}>
                    {c.label}{sort?.key === c.key ? (sort.dir === 1 ? " ▲" : " ▼") : ""}
                  </button>
                  <span role="separator" aria-label={`Resize ${c.label}`} onPointerDown={(e) => startResize(e, c.key)} className="absolute right-0 top-0 h-full w-2 cursor-col-resize touch-none hover:bg-royal-500/30" />
                </th>
              ))}
              {canReverse && <th className="th" />}
            </tr>
          </thead>
          <tbody>
            {start > 0 && <tr style={{ height: start * ROW_H }}><td colSpan={columns.length + (canReverse ? 1 : 0)} /></tr>}
            {rows.slice(start, end).map((r) => {
              const dead = r.status === "reversed";
              return (
                <tr key={r.lineId} style={{ height: ROW_H }} className={`hover:bg-slate-50 ${dead ? "text-slate-400" : ""}`}>
                  {columns.map((c) => {
                    const t = textOf(r, c.key);
                    const isEd = editing?.lineId === r.lineId && editing.key === c.key;
                    const dirty = pending[`${r.lineId}|${c.key}`] !== undefined;
                    return (
                      <td key={c.key} title={t} className={`td overflow-hidden whitespace-nowrap text-ellipsis !py-0 ${c.align === "right" ? "text-right num" : ""} ${c.key === "sr" || c.key === "date" ? "num" : ""} ${dirty ? "bg-amber-50" : ""} ${dead && (c.key === "debit" || c.key === "credit" || c.key === "description") ? "line-through" : ""} ${editable(c) ? "cursor-text" : ""}`}
                        onClick={() => { if (editable(c) && !isEd) { setEditing({ lineId: r.lineId, key: c.key }); setDraft(t); } }}>
                        {isEd ? (
                          <input autoFocus className="input !h-8 !py-0" maxLength={500} value={draft} aria-label={`Edit ${c.label}`} onChange={(e) => setDraft(e.target.value)} onBlur={commit}
                            onKeyDown={(e) => { if (e.key === "Enter") commit(); if (e.key === "Escape") setEditing(null); }} />
                        ) : (t || (editable(c) ? <span className="text-slate-300">—</span> : ""))}
                      </td>
                    );
                  })}
                  {canReverse && <td className="td !py-0 text-right">{!dead && r.kind !== "reversal" && <button className="text-xs text-red-700 hover:underline" onClick={() => setReversing(r)}>Reverse</button>}</td>}
                </tr>
              );
            })}
            {end < rows.length && <tr style={{ height: (rows.length - end) * ROW_H }}><td colSpan={columns.length + (canReverse ? 1 : 0)} /></tr>}
            {!rows.length && <tr><td className="td py-6 text-center text-slate-500" colSpan={columns.length + (canReverse ? 1 : 0)}>{data.rows.length ? "No rows match the filters." : "No transactions yet."}</td></tr>}
          </tbody>
        </table>
      </div>
      <div className="mt-2 text-xs text-slate-500">{rows.length} of {data.rows.length} rows{canEdit ? " · click a Remarks or custom cell to edit · drag a column edge to resize" : ""}</div>

      {reversing && (
        <Modal title={`Reverse ${reversing.entryNo}`} onClose={() => setReversing(null)}>
          <p className="mb-3 text-sm text-slate-600">A mirror entry is posted; the original stays in the history. The reason is kept in the audit trail.</p>
          <label className="label" htmlFor="rvr">Reason</label>
          <input id="rvr" className="input" autoFocus value={reason} onChange={(e) => setReason(e.target.value)} />
          <div className="mt-4 flex justify-end gap-2"><button className="btn-ghost" onClick={() => setReversing(null)}>Cancel</button>
            <button className="btn-danger" disabled={reason.trim().length < 3} onClick={() => void doReverse()}>Confirm reversal</button></div>
        </Modal>
      )}
    </div>
  );
}

function Stat({ label, value, strong }: { label: string; value: string; strong?: boolean }) {
  return (
    <div className={`rounded-lg border px-3 py-2 sm:px-4 sm:py-3 ${strong ? "border-royal-500/40 bg-royal-100/50" : "border-slate-200 bg-white"}`}>
      <div className="text-xs font-semibold uppercase tracking-wide text-slate-500">{label}</div>
      <div className="num mt-1 text-base font-semibold text-navy-900 sm:text-lg">{value}</div>
    </div>
  );
}
