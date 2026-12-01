/** All money is integer paisa (1 PKR = 100 paisa). No floating point anywhere. */
export type Paisa = number;

export class MoneyError extends Error {}

export function assertPaisa(n: unknown, label = "amount"): asserts n is Paisa {
  if (typeof n !== "number" || !Number.isSafeInteger(n)) {
    throw new MoneyError(`${label} must be an integer number of paisa`);
  }
}

/** Parse a user-entered PKR string ("1,250.50") to paisa without floats. */
export function parsePKR(input: string): Paisa {
  const s = input.trim().replace(/,/g, "");
  const m = /^(-?)(\d+)(?:\.(\d{1,2}))?$/.exec(s);
  if (!m) throw new MoneyError(`Invalid PKR amount: "${input}"`);
  const rupees = Number(m[2]);
  const paisa = Number((m[3] ?? "").padEnd(2, "0") || "0");
  const total = rupees * 100 + paisa;
  if (!Number.isSafeInteger(total)) throw new MoneyError("Amount too large");
  return m[1] === "-" ? -total : total;
}

/** Format paisa as "1,250.50" (no currency symbol). */
export function formatPKR(p: Paisa): string {
  assertPaisa(p);
  const neg = p < 0;
  const abs = Math.abs(p);
  const rupees = Math.floor(abs / 100);
  const paisa = String(abs % 100).padStart(2, "0");
  const withCommas = String(rupees).replace(/\B(?=(\d{3})+(?!\d))/g, ",");
  return `${neg ? "-" : ""}${withCommas}.${paisa}`;
}
