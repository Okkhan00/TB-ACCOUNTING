import { assertPaisa, type Paisa } from "./money";

export interface JournalLineInput {
  accountId: number;
  debit: Paisa;
  credit: Paisa;
  partyType?: "agent" | "supplier" | "customer" | null;
  partyId?: number | null;
  memo?: string;
}

export class JournalError extends Error {}

export interface JournalTotals { debit: Paisa; credit: Paisa }

/** Validates a journal: >=2 lines, each line one-sided and positive, totals balance. */
export function validateJournal(lines: JournalLineInput[]): JournalTotals {
  if (lines.length < 2) throw new JournalError("A journal needs at least two lines");
  let debit = 0;
  let credit = 0;
  for (const [i, l] of lines.entries()) {
    assertPaisa(l.debit, `line ${i + 1} debit`);
    assertPaisa(l.credit, `line ${i + 1} credit`);
    if (l.debit < 0 || l.credit < 0) throw new JournalError(`Line ${i + 1}: negative amounts are not allowed`);
    if ((l.debit > 0) === (l.credit > 0)) {
      throw new JournalError(`Line ${i + 1}: exactly one of debit or credit must be greater than zero`);
    }
    debit += l.debit;
    credit += l.credit;
    if (!Number.isSafeInteger(debit) || !Number.isSafeInteger(credit)) throw new JournalError("Total too large");
  }
  if (debit !== credit) throw new JournalError(`Unbalanced journal: debit ${debit} != credit ${credit}`);
  return { debit, credit };
}

/** Reversal = same lines with debit/credit swapped. */
export function reverseLines(lines: JournalLineInput[]): JournalLineInput[] {
  return lines.map((l) => ({ ...l, debit: l.credit, credit: l.debit }));
}

export type NormalSide = "debit" | "credit";
export type AccountType = "asset" | "liability" | "equity" | "revenue" | "expense";

export function normalSide(t: AccountType): NormalSide {
  return t === "asset" || t === "expense" ? "debit" : "credit";
}

/** Signed balance on the account's normal side; negative means it sits on the opposite side. */
export function accountBalance(t: AccountType, debit: Paisa, credit: Paisa): Paisa {
  return normalSide(t) === "debit" ? debit - credit : credit - debit;
}

/** Running balance for a ledger (debit-positive). Returns rows with balance and side label. */
export function runningBalance<T extends { debit: Paisa; credit: Paisa }>(
  opening: Paisa, rows: T[],
): (T & { balance: Paisa; side: "Dr" | "Cr" })[] {
  let bal = opening;
  return rows.map((r) => {
    bal += r.debit - r.credit;
    return { ...r, balance: Math.abs(bal), side: bal >= 0 ? "Dr" : "Cr" } as T & { balance: Paisa; side: "Dr" | "Cr" };
  });
}

/** Financial year label for a date (YYYY-MM-DD), July-June. FY2026-27 starts 2026-07-01. */
export function financialYear(date: string): { label: string; start: string; end: string } {
  const [y, m] = date.split("-").map(Number);
  const startYear = m >= 7 ? y : y - 1;
  return {
    label: `FY${startYear}-${String((startYear + 1) % 100).padStart(2, "0")}`,
    start: `${startYear}-07-01`,
    end: `${startYear + 1}-06-30`,
  };
}
