import { amountInWords, formatPKR, METHOD_LABEL } from "@tabeer/core";

export interface InvoiceDetail {
  invoice: { id: number; no: string; kind: "sales" | "purchase"; date: string; dueDate: string | null; partyType: string; partyName: string; partyCode: string; total: number; paid: number; outstanding: number; status: string; payStatus: string; notes: string | null; createdBy: string };
  items: { description: string; quantity: number; unitPrice: number; amount: number; accountName: string | null }[];
  payments: { no: string; date: string; amount: number; method: string | null; status: string }[];
  company: Record<string, string>;
}
export interface JournalDetail {
  entry: { entry_no: string; entry_date: string; description: string; reference_no: string | null; notes: string | null; status: string; total_amount: number; created_by_name: string };
  lines: { accountCode: string; accountName: string; debit: number; credit: number; memo: string | null }[];
}
const esc = (s: string) => s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]!));
const CSS = `@page{size:A4;margin:14mm} body{font-family:Arial,Helvetica,sans-serif;color:#111;font-size:12px}
.head{border-bottom:3px solid #c9a227;padding-bottom:8px;display:flex;justify-content:space-between;align-items:flex-end}
h1{margin:0;font-size:20px;color:#0f1535} .sub{color:#555;font-size:11px} h2{margin:0;color:#4c1d95;font-size:16px;letter-spacing:1px}
table{width:100%;border-collapse:collapse;margin-top:14px} th{background:#0f1535;color:#fff;text-align:left;padding:6px 8px;font-size:11px} td{padding:6px 8px;border-bottom:1px solid #ddd}
.r{text-align:right} .tot{margin-left:auto;width:55%;margin-top:12px} .tot div{display:flex;justify-content:space-between;padding:4px 8px} .tot .g{border-top:2px solid #0f1535;font-weight:700;font-size:14px}
.void{color:#b91c1c;font-weight:700;margin-top:8px} .sig{margin-top:70px;display:flex;justify-content:space-between} .sig div{width:30%;border-top:1px solid #111;text-align:center;padding-top:4px;font-size:11px}`;
const head = (c: Record<string, string>, title: string, no: string, date: string, extra = "") =>
  `<div class="head"><div><h1>${esc(c.company_name ?? "TABEER TRAVEL & TOURS")}</h1><div class="sub">${esc([c.company_address, c.company_phone, c.company_email].filter(Boolean).join(" · "))}</div></div>
   <div style="text-align:right"><h2>${title}</h2><div>No: <b>${esc(no)}</b></div><div>Date: <b>${esc(date)}</b></div>${extra}</div></div>`;
const open = (html: string, title: string) => {
  const w = window.open("", "_blank"); if (!w) { alert("Please allow pop-ups to print."); return; }
  w.document.write(`<!doctype html><html><head><meta charset="utf-8"><title>${esc(title)}</title><style>${CSS}</style></head><body>${html}</body></html>`);
  w.document.close(); w.focus(); setTimeout(() => w.print(), 250);
};
const invTitle = (d: InvoiceDetail) => (d.invoice.kind === "sales" ? "SALES INVOICE" : "PURCHASE INVOICE");

export function printInvoice(d: InvoiceDetail) {
  const i = d.invoice;
  open(`${head(d.company, invTitle(d), i.no, i.date, i.dueDate ? `<div>Due: <b>${esc(i.dueDate)}</b></div>` : "")}
  ${i.status === "void" ? '<div class="void">THIS INVOICE IS VOID</div>' : ""}
  <p><b>${i.kind === "sales" ? "Bill to" : "Supplier"}:</b> ${esc(i.partyName)} (${esc(i.partyCode)})</p>
  <table><thead><tr><th>#</th><th>Description</th><th class="r">Qty</th><th class="r">Unit price</th><th class="r">Amount</th></tr></thead><tbody>
  ${d.items.map((x, n) => `<tr><td>${n + 1}</td><td>${esc(x.description)}</td><td class="r">${x.quantity}</td><td class="r">${formatPKR(x.unitPrice)}</td><td class="r">${formatPKR(x.amount)}</td></tr>`).join("")}</tbody></table>
  <div class="tot"><div><span>Total (PKR)</span><span>${formatPKR(i.total)}</span></div><div><span>Paid</span><span>${formatPKR(i.paid)}</span></div><div class="g"><span>Outstanding</span><span>${formatPKR(i.outstanding)}</span></div></div>
  <p style="font-style:italic">${esc(amountInWords(i.total))}</p>${i.notes ? `<p><b>Notes:</b> ${esc(i.notes)}</p>` : ""}
  ${d.payments.length ? `<table><thead><tr><th>Payment</th><th>Date</th><th>Method</th><th class="r">Amount</th></tr></thead><tbody>${d.payments.filter((p) => p.status === "posted").map((p) => `<tr><td>${esc(p.no)}</td><td>${p.date}</td><td>${esc(p.method ? METHOD_LABEL[p.method] ?? p.method : "")}</td><td class="r">${formatPKR(p.amount)}</td></tr>`).join("")}</tbody></table>` : ""}
  <div class="sig"><div>Prepared by (${esc(i.createdBy)})</div><div>Authorised by</div><div>${i.kind === "sales" ? "Customer signature" : "Supplier signature"}</div></div>`, i.no);
}

export async function invoicePdf(d: InvoiceDetail) {
  const { jsPDF } = await import("jspdf"); const autoTable = (await import("jspdf-autotable")).default;
  const doc = new jsPDF({ unit: "pt", format: "a4" }); const W = doc.internal.pageSize.getWidth(); const i = d.invoice; const c = d.company;
  doc.setFont("helvetica", "bold"); doc.setFontSize(18); doc.setTextColor(15, 21, 53); doc.text(c.company_name ?? "TABEER TRAVEL & TOURS", 40, 50);
  doc.setFont("helvetica", "normal"); doc.setFontSize(9); doc.setTextColor(90, 90, 90); doc.text([c.company_address, c.company_phone, c.company_email].filter(Boolean).join("  |  "), 40, 64);
  doc.setFont("helvetica", "bold"); doc.setFontSize(14); doc.setTextColor(76, 29, 149); doc.text(invTitle(d), W - 40, 46, { align: "right" });
  doc.setFontSize(10); doc.setTextColor(0, 0, 0); doc.text(`No: ${i.no}`, W - 40, 62, { align: "right" }); doc.text(`Date: ${i.date}`, W - 40, 76, { align: "right" });
  if (i.dueDate) doc.text(`Due: ${i.dueDate}`, W - 40, 90, { align: "right" });
  doc.setDrawColor(201, 162, 39); doc.setLineWidth(2); doc.line(40, 98, W - 40, 98);
  let y = 120; if (i.status === "void") { doc.setTextColor(185, 28, 28); doc.text("THIS INVOICE IS VOID", 40, y); y += 18; doc.setTextColor(0, 0, 0); }
  doc.setFont("helvetica", "bold"); doc.text(i.kind === "sales" ? "Bill to:" : "Supplier:", 40, y); doc.setFont("helvetica", "normal"); doc.text(`${i.partyName} (${i.partyCode})`, 90, y);
  autoTable(doc, { startY: y + 14, head: [["#", "Description", "Qty", "Unit price", "Amount"]], body: d.items.map((x, n) => [String(n + 1), x.description, String(x.quantity), formatPKR(x.unitPrice), formatPKR(x.amount)]),
    theme: "grid", styles: { fontSize: 9 }, headStyles: { fillColor: [15, 21, 53] }, columnStyles: { 0: { cellWidth: 26 }, 2: { halign: "right", cellWidth: 40 }, 3: { halign: "right", cellWidth: 90 }, 4: { halign: "right", cellWidth: 100 } }, margin: { left: 40, right: 40 } });
  y = (doc as unknown as { lastAutoTable: { finalY: number } }).lastAutoTable.finalY + 20;
  const row = (l: string, v: string, bold = false) => { doc.setFont("helvetica", bold ? "bold" : "normal"); doc.setFontSize(bold ? 12 : 10); doc.text(l, W - 240, y); doc.text(v, W - 40, y, { align: "right" }); y += 18; };
  row("Total (PKR)", formatPKR(i.total)); row("Paid", formatPKR(i.paid)); doc.line(W - 240, y - 12, W - 40, y - 12); row("Outstanding", formatPKR(i.outstanding), true);
  doc.setFont("helvetica", "italic"); doc.setFontSize(9); doc.text(amountInWords(i.total), 40, y + 4);
  if (i.notes) { doc.setFont("helvetica", "normal"); doc.text(`Notes: ${i.notes}`, 40, y + 20, { maxWidth: W - 80 }); }
  doc.setFont("helvetica", "normal"); doc.setLineWidth(0.7); const sy = Math.max(y + 100, 700); const sw = (W - 120) / 3;
  [`Prepared by (${i.createdBy})`, "Authorised by", i.kind === "sales" ? "Customer signature" : "Supplier signature"].forEach((t, k) => { const x = 40 + k * (sw + 20); doc.line(x, sy, x + sw, sy); doc.text(t, x + sw / 2, sy + 12, { align: "center" }); });
  doc.save(`${i.no}.pdf`);
}

export function printJournalVoucher(j: JournalDetail, company: Record<string, string>) {
  const e = j.entry; const dr = j.lines.reduce((s, l) => s + l.debit, 0); const cr = j.lines.reduce((s, l) => s + l.credit, 0);
  open(`${head(company, "JOURNAL VOUCHER", e.entry_no, e.entry_date)}${e.status === "reversed" ? '<div class="void">THIS ENTRY HAS BEEN REVERSED</div>' : ""}
  <p><b>Narration:</b> ${esc(e.description)}${e.reference_no ? ` &nbsp; <b>Ref:</b> ${esc(e.reference_no)}` : ""}</p>
  <table><thead><tr><th>Account</th><th>Memo</th><th class="r">Debit</th><th class="r">Credit</th></tr></thead><tbody>
  ${j.lines.map((l) => `<tr><td>${esc(l.accountCode)} ${esc(l.accountName)}</td><td>${esc(l.memo ?? "")}</td><td class="r">${l.debit ? formatPKR(l.debit) : ""}</td><td class="r">${l.credit ? formatPKR(l.credit) : ""}</td></tr>`).join("")}
  <tr><td colspan="2"><b>Total</b></td><td class="r"><b>${formatPKR(dr)}</b></td><td class="r"><b>${formatPKR(cr)}</b></td></tr></tbody></table>
  <p style="font-style:italic">${esc(amountInWords(e.total_amount))}</p>
  <div class="sig"><div>Prepared by (${esc(e.created_by_name)})</div><div>Checked by</div><div>Approved by</div></div>`, e.entry_no);
}
