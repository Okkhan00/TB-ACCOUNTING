import { formatPKR } from "@tabeer/core";

/** A cell in an export. Money cells carry paisa so every format renders them exactly. */
export type ExportCell = string | { paisa: number; kind: "money" | "balance" };

export interface ExportModel {
  company: string;
  title: string;
  subtitle: string;
  headers: string[];
  align: ("left" | "right")[];
  widths: number[];                 // px
  rows: ExportCell[][];
  /** rows (by index) that should be drawn bold, e.g. opening / closing / totals */
  boldRows: number[];
}

const text = (c: ExportCell): string =>
  typeof c === "string" ? c : c.kind === "balance" ? `${formatPKR(Math.abs(c.paisa))} ${c.paisa >= 0 ? "Dr" : "Cr"}` : formatPKR(c.paisa);

export const safeName = (s: string) => s.replace(/[^\w\-]+/g, "_").replace(/_+/g, "_").slice(0, 60) || "ledger";

function download(blob: Blob, name: string) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url; a.download = name; document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 5000);
}

export async function exportExcel(m: ExportModel, fileBase: string) {
  const ExcelJS = (await import("exceljs")).default;
  const wb = new ExcelJS.Workbook();
  wb.creator = "TABEER ACCOUNTING";
  const ws = wb.addWorksheet("Ledger");
  const ncol = m.headers.length;
  ws.addRow([m.company]).font = { bold: true, size: 14, color: { argb: "FF0F1535" } };
  ws.addRow([m.title]).font = { bold: true, size: 12 };
  ws.addRow([m.subtitle]).font = { color: { argb: "FF555555" } };
  ws.addRow([]);
  const head = ws.addRow(m.headers);
  head.eachCell((cell, i) => {
    cell.font = { bold: true, color: { argb: "FFFFFFFF" } };
    cell.fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FF0F1535" } };
    cell.alignment = { horizontal: m.align[i - 1] === "right" ? "right" : "left", vertical: "middle" };
  });
  const headerRowNo = head.number;
  m.rows.forEach((r, ri) => {
    const row = ws.addRow(r.map((c) => (typeof c === "string" ? c : c.paisa / 100)));
    r.forEach((c, i) => {
      const cell = row.getCell(i + 1);
      if (typeof c !== "string") {
        cell.numFmt = c.kind === "balance" ? '#,##0.00" Dr";#,##0.00" Cr";0.00" Dr"' : "#,##0.00";
        cell.alignment = { horizontal: "right" };
      } else if (m.align[i] === "right") cell.alignment = { horizontal: "right" };
    });
    if (m.boldRows.includes(ri)) { row.font = { bold: true }; row.eachCell((c) => { c.fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FFF3F4F7" } }; }); }
  });
  m.widths.forEach((w, i) => { ws.getColumn(i + 1).width = Math.max(8, Math.round(w / 7)); });
  ws.views = [{ state: "frozen", ySplit: headerRowNo }];
  ws.autoFilter = { from: { row: headerRowNo, column: 1 }, to: { row: headerRowNo, column: ncol } };
  const buf = await wb.xlsx.writeBuffer();
  download(new Blob([buf], { type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" }), `${safeName(fileBase)}.xlsx`);
}

export async function exportPdf(m: ExportModel, fileBase: string) {
  const { jsPDF } = await import("jspdf");
  const autoTable = (await import("jspdf-autotable")).default;
  const doc = new jsPDF({ orientation: "landscape", unit: "pt", format: "a4" });
  const W = doc.internal.pageSize.getWidth();
  doc.setFont("helvetica", "bold"); doc.setFontSize(15); doc.setTextColor(15, 21, 53);
  doc.text(m.company, 36, 40);
  doc.setFontSize(11); doc.text(m.title, 36, 58);
  doc.setFont("helvetica", "normal"); doc.setFontSize(9); doc.setTextColor(90, 90, 90);
  doc.text(m.subtitle, 36, 72);
  const usable = W - 72; const sum = m.widths.reduce((a, b) => a + b, 0) || 1;
  const columnStyles: Record<number, { cellWidth: number; halign?: "right" }> = {};
  m.widths.forEach((w, i) => { columnStyles[i] = { cellWidth: (w / sum) * usable, ...(m.align[i] === "right" ? { halign: "right" as const } : {}) }; });
  autoTable(doc, {
    startY: 84, head: [m.headers], body: m.rows.map((r) => r.map(text)), margin: { left: 36, right: 36, bottom: 36 },
    styles: { fontSize: 8, cellPadding: 3, overflow: "linebreak" },
    headStyles: { fillColor: [15, 21, 53], textColor: 255, halign: "left" },
    columnStyles, theme: "grid",
    didParseCell: (d) => {
      if (d.section === "head" && m.align[d.column.index] === "right") d.cell.styles.halign = "right";
      if (d.section === "body" && m.boldRows.includes(d.row.index)) { d.cell.styles.fontStyle = "bold"; d.cell.styles.fillColor = [243, 244, 247]; }
    },
    didDrawPage: () => {
      const n = doc.getNumberOfPages(); const h = doc.internal.pageSize.getHeight();
      doc.setFontSize(8); doc.setTextColor(120, 120, 120);
      doc.text(`Page ${n}`, W - 36, h - 18, { align: "right" });
      doc.text(`Generated ${new Date().toISOString().slice(0, 16).replace("T", " ")} UTC`, 36, h - 18);
    },
  });
  doc.save(`${safeName(fileBase)}.pdf`);
}

const esc = (s: string) => s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]!));

export function printModel(m: ExportModel) {
  const w = window.open("", "_blank");
  if (!w) { alert("Please allow pop-ups to print."); return; }
  const rows = m.rows.map((r, ri) => `<tr class="${m.boldRows.includes(ri) ? "b" : ""}">${r.map((c, i) => `<td class="${m.align[i]}">${esc(text(c))}</td>`).join("")}</tr>`).join("");
  w.document.write(`<!doctype html><html><head><meta charset="utf-8"><title>${esc(m.title)}</title><style>
    @page { size: A4 landscape; margin: 12mm; }
    body { font-family: Arial, Helvetica, sans-serif; color: #111; font-size: 11px; }
    h1 { font-size: 16px; margin: 0; color: #0f1535; } h2 { font-size: 13px; margin: 4px 0 0; } p { margin: 2px 0 10px; color: #555; }
    table { width: 100%; border-collapse: collapse; } th { background: #0f1535; color: #fff; text-align: left; padding: 4px 6px; font-size: 10px; }
    td { border-bottom: 1px solid #ddd; padding: 3px 6px; vertical-align: top; } .right { text-align: right; } th.right { text-align: right; }
    tr.b td { font-weight: 700; background: #f3f4f7; } thead { display: table-header-group; } tr { page-break-inside: avoid; }
  </style></head><body><h1>${esc(m.company)}</h1><h2>${esc(m.title)}</h2><p>${esc(m.subtitle)}</p>
  <table><thead><tr>${m.headers.map((h, i) => `<th class="${m.align[i]}">${esc(h)}</th>`).join("")}</tr></thead><tbody>${rows}</tbody></table></body></html>`);
  w.document.close(); w.focus();
  setTimeout(() => { w.print(); }, 250);
}
