const ONES = ["", "One", "Two", "Three", "Four", "Five", "Six", "Seven", "Eight", "Nine", "Ten", "Eleven", "Twelve", "Thirteen",
  "Fourteen", "Fifteen", "Sixteen", "Seventeen", "Eighteen", "Nineteen"];
const TENS = ["", "", "Twenty", "Thirty", "Forty", "Fifty", "Sixty", "Seventy", "Eighty", "Ninety"];

function below1000(n: number): string {
  const parts: string[] = [];
  if (n >= 100) { parts.push(`${ONES[Math.floor(n / 100)]} Hundred`); n %= 100; }
  if (n >= 20) { parts.push(TENS[Math.floor(n / 10)] + (n % 10 ? `-${ONES[n % 10]}` : "")); }
  else if (n > 0) parts.push(ONES[n]);
  return parts.join(" ");
}

/** South-Asian grouping (thousand, lakh, crore, arab). */
function wholeInWords(n: number): string {
  if (n === 0) return "Zero";
  const units: [number, string][] = [[1_000_000_000, "Arab"], [10_000_000, "Crore"], [100_000, "Lakh"], [1_000, "Thousand"]];
  const out: string[] = [];
  for (const [size, name] of units) {
    if (n >= size) { const q = Math.floor(n / size); out.push(`${wholeInWords(q)} ${name}`); n %= size; }
  }
  if (n > 0) out.push(below1000(n));
  return out.join(" ");
}

/** 125050 paisa -> "Rupees One Thousand Two Hundred Fifty and Fifty Paisa Only" */
export function amountInWords(paisa: number): string {
  if (!Number.isSafeInteger(paisa) || paisa < 0) throw new Error("amount must be a non-negative integer of paisa");
  const rupees = Math.floor(paisa / 100); const ps = paisa % 100;
  let s = `Rupees ${wholeInWords(rupees)}`;
  if (ps) s += ` and ${wholeInWords(ps)} Paisa`;
  return `${s} Only`;
}
