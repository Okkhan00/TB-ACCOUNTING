import { amountInWords, formatPKR, METHOD_LABEL } from "@tabeer/core";

export interface VoucherDetail {
  voucher: { id: number; no: string; date: string; amount: number; method: string | null; partyType: string | null; partyName: string | null; partyCode: string | null;
    description: string | null; referenceNo: string | null; notes: string | null; status: string; createdBy: string };
  moneyAccount: string | null; otherAccount: string | null; company: Record<string, string>;
}
export type VoucherKind = "receipt" | "payment";

const esc = (s: string) => s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]!));
const title = (k: VoucherKind) => (k === "receipt" ? "RECEIPT VOUCHER" : "PAYMENT VOUCHER");
function rows(d: VoucherDetail, k: VoucherKind): [string, string][] {
  const v = d.voucher;
  const party = v.partyName ? `${v.partyName}${v.partyCode ? ` (${v.partyCode})` : ""}` : (k === "receipt" ? "Other income" : "Other expense");
  return [
    [k === "receipt" ? "Received from" : "Paid to", party],
    [k === "receipt" ? "Paid into" : "Paid from", d.moneyAccount ?? "—"],
    ["Method", v.method ? METHOD_LABEL[v.method] ?? v.method : "—"],
    ["Account", d.otherAccount ?? "—"],
    ["Reference", v.referenceNo ?? "—"],
    ["Description", v.description ?? "—"],
  ];
}

export function printVoucher(d: VoucherDetail, k: VoucherKind) {
  const w = window.open("", "_blank");
  if (!w) { alert("Please allow pop-ups to print."); return; }
  const v = d.voucher; const c = d.company;
  w.document.write(`<!doctype html><html><head><meta charset="utf-8"><title>${esc(v.no)}</title><style>
  @page{size:A4;margin:14mm} body{font-family:Arial,Helvetica,sans-serif;color:#111;font-size:12px}
  .head{border-bottom:3px solid #c9a227;padding-bottom:8px;display:flex;justify-content:space-between;align-items:flex-end}
  h1{margin:0;font-size:20px;color:#0f1535} .sub{color:#555;font-size:11px} h2{margin:0;color:#4c1d95;font-size:16px;letter-spacing:1px}
  table{width:100%;border-collapse:collapse;margin-top:14px} td{padding:7px 8px;border-bottom:1px solid #ddd} td:first-child{width:28%;font-weight:700;color:#444}
  .amt{margin-top:16px;border:2px solid #0f1535;padding:10px 12px;display:flex;justify-content:space-between;font-size:16px;font-weight:700}
  .words{margin-top:8px;font-style:italic} .sig{margin-top:70px;display:flex;justify-content:space-between}
  .sig div{width:30%;border-top:1px solid #111;text-align:center;padding-top:4px;font-size:11px} .void{color:#b91c1c;font-weight:700;margin-top:8px}
  </style></head><body>
  <div class="head"><div><h1>${esc(c.company_name ?? "TABEER TRAVEL & TOURS")}</h1><div class="sub">${esc([c.company_address, c.company_phone, c.company_email].filter(Boolean).join(" · "))}</div></div>
  <div style="text-align:right"><h2>${title(k)}</h2><div>No: <b>${esc(v.no)}</b></div><div>Date: <b>${esc(v.date)}</b></div></div></div>
  ${v.status === "reversed" ? '<div class="void">THIS VOUCHER HAS BEEN REVERSED</div>' : ""}
  <table>${rows(d, k).map(([a, b]) => `<tr><td>${esc(a)}</td><td>${esc(b)}</td></tr>`).join("")}</table>
  <div class="amt"><span>Amount (PKR)</span><span>${esc(formatPKR(v.amount))}</span></div>
  <div class="words">${esc(amountInWords(v.amount))}</div>
  <div class="sig"><div>Prepared by (${esc(v.createdBy)})</div><div>Authorised by</div><div>${k === "receipt" ? "Received by / Payer" : "Received by"}</div></div>
  </body></html>`);
  w.document.close(); w.focus(); setTimeout(() => w.print(), 250);
}

export async function voucherPdf(d: VoucherDetail, k: VoucherKind) {
  const { jsPDF } = await import("jspdf");
  const doc = new jsPDF({ unit: "pt", format: "a4" });
  const W = doc.internal.pageSize.getWidth(); const v = d.voucher; const c = d.company;
  doc.setFont("helvetica", "bold"); doc.setFontSize(18); doc.setTextColor(15, 21, 53); doc.text(c.company_name ?? "TABEER TRAVEL & TOURS", 40, 50);
  doc.setFont("helvetica", "normal"); doc.setFontSize(9); doc.setTextColor(90, 90, 90);
  doc.text([c.company_address, c.company_phone, c.company_email].filter(Boolean).join("  |  "), 40, 64);
  doc.setFont("helvetica", "bold"); doc.setFontSize(14); doc.setTextColor(76, 29, 149); doc.text(title(k), W - 40, 46, { align: "right" });
  doc.setFontSize(10); doc.setTextColor(0, 0, 0); doc.text(`No: ${v.no}`, W - 40, 62, { align: "right" }); doc.text(`Date: ${v.date}`, W - 40, 76, { align: "right" });
  doc.setDrawColor(201, 162, 39); doc.setLineWidth(2); doc.line(40, 86, W - 40, 86);
  let y = 112;
  if (v.status === "reversed") { doc.setTextColor(185, 28, 28); doc.text("THIS VOUCHER HAS BEEN REVERSED", 40, y); y += 20; doc.setTextColor(0, 0, 0); }
  for (const [a, b] of rows(d, k)) {
    doc.setFont("helvetica", "bold"); doc.setFontSize(10); doc.text(a, 40, y);
    doc.setFont("helvetica", "normal"); const lines = doc.splitTextToSize(b, W - 220) as string[]; doc.text(lines, 160, y);
    y += Math.max(22, lines.length * 13 + 8); doc.setDrawColor(220, 220, 220); doc.setLineWidth(0.5); doc.line(40, y - 14, W - 40, y - 14);
  }
  y += 10; doc.setDrawColor(15, 21, 53); doc.setLineWidth(1.5); doc.rect(40, y, W - 80, 36);
  doc.setFont("helvetica", "bold"); doc.setFontSize(13); doc.text("Amount (PKR)", 52, y + 23); doc.text(formatPKR(v.amount), W - 52, y + 23, { align: "right" });
  y += 56; doc.setFont("helvetica", "italic"); doc.setFontSize(10); doc.text(amountInWords(v.amount), 40, y);
  y += 90; doc.setFont("helvetica", "normal"); doc.setFontSize(9); doc.setLineWidth(0.7); doc.setDrawColor(0, 0, 0);
  const sw = (W - 80 - 40) / 3;
  [`Prepared by (${v.createdBy})`, "Authorised by", k === "receipt" ? "Received by / Payer" : "Received by"].forEach((t, i) => {
    const x = 40 + i * (sw + 20); doc.line(x, y, x + sw, y); doc.text(t, x + sw / 2, y + 12, { align: "center" });
  });
  doc.save(`${v.no}.pdf`);
}
