import { useCallback, useEffect, useState } from "react";
import { METHOD_LABEL } from "@tabeer/core";
import { api } from "../api";
import { useAuth } from "../auth";
import { Amount, ErrorBox, Modal, Tabs } from "../components/ui";
import { IEForm } from "../components/IEForm";

interface Item { id: number; entryId: number; entryNo: string; voucherNo: string | null; date: string; description: string | null; amount: number; method: string | null; status: string; category: string; createdBy: string }
interface List { items: Item[]; count: number; total: number }
interface Bucket { total: number; categories: { id: number; name: string; total: number }[]; months: { month: string; total: number }[] }
interface Summary { income: Bucket; expenses: Bucket; net: number }
interface Att { id: number; fileName: string; mimeType: string; size: number }
type Tab = "summary" | "income" | "expenses";

export function IncomeExpenses() {
  const { can } = useAuth();
  const [tab, setTab] = useState<Tab>("summary");
  const [from, setFrom] = useState(""); const [to, setTo] = useState("");
  const [sum, setSum] = useState<Summary | null>(null); const [list, setList] = useState<List | null>(null);
  const [error, setError] = useState(""); const [adding, setAdding] = useState<"income" | "expense" | null>(null);
  const [att, setAtt] = useState<{ item: Item; files: Att[] } | null>(null); const [upErr, setUpErr] = useState("");

  const load = useCallback(async () => {
    const p = new URLSearchParams(); if (from) p.set("from", from); if (to) p.set("to", to);
    try {
      if (tab === "summary") setSum(await api<Summary>(`/ie/summary?${p}`));
      else setList(await api<List>(`/ie/${tab}?${p}`));
      setError("");
    } catch (e) { setError(e instanceof Error ? e.message : "Failed"); }
  }, [tab, from, to]);
  useEffect(() => { setList(null); void load(); }, [load]);

  const openAtt = async (item: Item) => { setUpErr(""); setAtt({ item, files: (await api<{ attachments: Att[] }>(`/attachments/entry/${item.entryId}`)).attachments }); };
  const upload = async (file: File) => {
    if (!att) return; setUpErr("");
    const fd = new FormData(); fd.append("file", file);
    const r = await fetch(`/api/attachments/entry/${att.item.entryId}`, { method: "POST", headers: { "X-Requested-With": "tabeer" }, body: fd, credentials: "same-origin" });
    if (!r.ok) return setUpErr(((await r.json().catch(() => ({}))) as { error?: string }).error ?? "Upload failed");
    void openAtt(att.item);
  };
  const canAdd = can("incomeexp.create");
  const maxM = (b: Bucket) => Math.max(1, ...b.months.map((m) => m.total));
  const Block = ({ title, b, color }: { title: string; b: Bucket; color: string }) => (
    <div className="card p-4">
      <div className="flex items-baseline justify-between"><h2 className="font-semibold text-navy-900">{title}</h2><span className="text-lg font-semibold"><Amount v={b.total} /></span></div>
      <h3 className="label mt-4">By category</h3>
      {b.categories.length ? <table className="w-full text-sm"><tbody>{b.categories.map((c) => <tr key={c.id} className="border-b border-slate-100"><td className="py-1">{c.name}</td><td className="py-1 text-right"><Amount v={c.total} /></td></tr>)}</tbody></table> : <p className="text-sm text-slate-500">Nothing recorded.</p>}
      <h3 className="label mt-4">By month</h3>
      <div className="space-y-1">{b.months.map((m) => <div key={m.month} className="flex items-center gap-2 text-xs"><span className="w-16 text-slate-600">{m.month}</span><div className="h-3 flex-1 rounded bg-slate-100"><div className={`h-3 rounded ${color}`} style={{ width: `${(m.total / maxM(b)) * 100}%` }} /></div><span className="w-28 text-right"><Amount v={m.total} /></span></div>)}</div>
    </div>
  );

  return (
    <div>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h1 className="text-xl font-semibold text-navy-900">Income &amp; Expenses</h1>
        {canAdd && <div className="flex gap-2"><button className="btn-primary" onClick={() => setAdding("income")}>+ Income</button><button className="btn-ghost" onClick={() => setAdding("expense")}>+ Expense</button></div>}
      </div>
      <div className="mt-3"><Tabs value={tab} onChange={setTab} items={[["summary", "Summary"], ["income", "Income"], ["expenses", "Expenses"]]} /></div>
      <ErrorBox msg={error} />
      <div className="mt-4 flex flex-wrap items-end gap-3">
        <div><label className="label" htmlFor="ief1">From</label><input id="ief1" type="date" className="input" value={from} onChange={(e) => setFrom(e.target.value)} /></div>
        <div><label className="label" htmlFor="ief2">To</label><input id="ief2" type="date" className="input" value={to} onChange={(e) => setTo(e.target.value)} /></div>
      </div>
      {tab === "summary" && sum && (
        <div className="mt-4 space-y-4">
          <div className="grid grid-cols-3 gap-3">
            <div className="card p-3"><div className="label">Income</div><Amount v={sum.income.total} /></div>
            <div className="card p-3"><div className="label">Expenses</div><Amount v={sum.expenses.total} /></div>
            <div className="card p-3"><div className="label">Net</div><span className={sum.net < 0 ? "text-red-700" : "text-emerald-700"}><Amount v={sum.net} /></span></div>
          </div>
          <div className="grid gap-4 lg:grid-cols-2"><Block title="Income" b={sum.income} color="bg-emerald-500" /><Block title="Expenses" b={sum.expenses} color="bg-royal-500" /></div>
        </div>
      )}
      {tab !== "summary" && list && (
        <div className="card mt-4 overflow-x-auto">
          <table className="w-full text-sm">
            <thead className="bg-navy-900 text-left text-xs text-white"><tr><th className="px-3 py-2">Date</th><th className="px-3 py-2">Voucher</th><th className="px-3 py-2">Category</th><th className="px-3 py-2">Description</th><th className="px-3 py-2">Method</th><th className="px-3 py-2 text-right">Amount</th><th className="px-3 py-2">Status</th><th className="px-3 py-2" /></tr></thead>
            <tbody>{list.items.map((i) => (
              <tr key={i.id} className={`border-b border-slate-100 ${i.status === "reversed" ? "text-slate-400 line-through" : ""}`}>
                <td className="px-3 py-2 whitespace-nowrap">{i.date}</td><td className="whitespace-nowrap px-3 py-2">{i.voucherNo}</td><td className="px-3 py-2">{i.category}</td><td className="px-3 py-2">{i.description}</td>
                <td className="px-3 py-2">{i.method ? METHOD_LABEL[i.method] ?? i.method : "—"}</td><td className="px-3 py-2 text-right"><Amount v={i.amount} /></td><td className="px-3 py-2 capitalize">{i.status}</td>
                <td className="px-3 py-2 text-right"><button className="btn-ghost !py-1" onClick={() => void openAtt(i)}>Files</button></td>
              </tr>))}
              {!list.items.length && <tr><td colSpan={8} className="px-3 py-8 text-center text-slate-500">Nothing recorded for this period.</td></tr>}
            </tbody>
            <tfoot><tr className="bg-slate-50 font-semibold"><td className="px-3 py-2" colSpan={5}>{list.count} entr{list.count === 1 ? "y" : "ies"} — total of posted</td><td className="px-3 py-2 text-right"><Amount v={list.total} /></td><td colSpan={2} /></tr></tfoot>
          </table>
        </div>
      )}
      {adding && <IEForm kind={adding} onClose={() => setAdding(null)} onDone={() => { setAdding(null); void load(); }} />}
      {att && (
        <Modal title={`Attachments — ${att.item.entryNo}`} onClose={() => setAtt(null)}>
          <ErrorBox msg={upErr} />
          {att.files.length ? <ul className="space-y-1 text-sm">{att.files.map((a) => <li key={a.id}><a className="text-royal-700 underline" href={`/api/attachments/${a.id}`}>{a.fileName}</a> <span className="text-xs text-slate-500">({Math.ceil(a.size / 1024)} KB)</span></li>)}</ul> : <p className="text-sm text-slate-500">No files attached.</p>}
          {canAdd && att.files.length < 5 && <div className="mt-4"><label className="label" htmlFor="upf">Add file (PDF, PNG or JPG, up to 5 MB)</label><input id="upf" type="file" accept=".pdf,.png,.jpg,.jpeg" className="input !p-1.5" onChange={(e) => { const f = e.target.files?.[0]; if (f) void upload(f); e.target.value = ""; }} /></div>}
          <p className="mt-3 text-xs text-slate-500">Attachments cannot be deleted once added, to keep the audit trail intact.</p>
        </Modal>
      )}
    </div>
  );
}
