import { describe, it, expect } from "vitest";
import {
  parsePKR, formatPKR, validateJournal, reverseLines, runningBalance,
  financialYear, accountBalance, hasPermission, DEFAULT_ROLE_PERMISSIONS, MoneyError,
} from "../src";

describe("money", () => {
  it("parses and formats without floats", () => {
    expect(parsePKR("1,250.50")).toBe(125050);
    expect(parsePKR("0.1")).toBe(10);
    expect(parsePKR("19.99")).toBe(1999);
    expect(parsePKR("-5")).toBe(-500);
    expect(formatPKR(125050)).toBe("1,250.50");
    expect(formatPKR(-5)).toBe("-0.05");
    expect(formatPKR(100000000)).toBe("1,000,000.00");
  });
  it("rejects bad input", () => {
    expect(() => parsePKR("1.234")).toThrow(MoneyError);
    expect(() => parsePKR("abc")).toThrow(MoneyError);
    expect(() => formatPKR(1.5)).toThrow(MoneyError);
  });
  it("0.1+0.2 style sums are exact in paisa", () => {
    expect(parsePKR("0.10") + parsePKR("0.20")).toBe(parsePKR("0.30"));
  });
});

describe("journal", () => {
  const ok = [
    { accountId: 1, debit: 5000, credit: 0 },
    { accountId: 2, debit: 0, credit: 5000 },
  ];
  it("accepts balanced", () => expect(validateJournal(ok)).toEqual({ debit: 5000, credit: 5000 }));
  it("rejects unbalanced", () => {
    expect(() => validateJournal([ok[0], { accountId: 2, debit: 0, credit: 4999 }])).toThrow(/Unbalanced/);
  });
  it("rejects single line, two-sided, zero and negative lines", () => {
    expect(() => validateJournal([ok[0]])).toThrow();
    expect(() => validateJournal([{ accountId: 1, debit: 5, credit: 5 }, { accountId: 2, debit: 0, credit: 0 }])).toThrow();
    expect(() => validateJournal([{ accountId: 1, debit: -5, credit: 0 }, { accountId: 2, debit: 0, credit: -5 }])).toThrow();
    expect(() => validateJournal([{ accountId: 1, debit: 1.5, credit: 0 }, { accountId: 2, debit: 0, credit: 1.5 }])).toThrow();
  });
  it("reversal balances and negates", () => {
    const r = reverseLines(ok);
    expect(validateJournal(r)).toEqual({ debit: 5000, credit: 5000 });
    expect(r[0]).toMatchObject({ debit: 0, credit: 5000 });
  });
});

describe("balances", () => {
  it("normal sides", () => {
    expect(accountBalance("asset", 1000, 400)).toBe(600);
    expect(accountBalance("liability", 400, 1000)).toBe(600);
    expect(accountBalance("liability", 1000, 400)).toBe(-600);
    expect(accountBalance("revenue", 0, 900)).toBe(900);
  });
  it("agent receivable: sale then receipt reduces balance", () => {
    const rows = runningBalance(0, [
      { debit: 100000, credit: 0 },   // agent owes
      { debit: 0, credit: 40000 },    // payment received
    ]);
    expect(rows.map((r) => r.balance)).toEqual([100000, 60000]);
    expect(rows[1].side).toBe("Dr");
  });
  it("overpayment flips to credit side", () => {
    const rows = runningBalance(0, [{ debit: 100, credit: 0 }, { debit: 0, credit: 250 }]);
    expect(rows[1]).toMatchObject({ balance: 150, side: "Cr" });
  });
});

describe("financial year (Jul-Jun)", () => {
  it("maps dates", () => {
    expect(financialYear("2026-07-01")).toEqual({ label: "FY2026-27", start: "2026-07-01", end: "2027-06-30" });
    expect(financialYear("2027-06-30").label).toBe("FY2026-27");
    expect(financialYear("2026-06-30").label).toBe("FY2025-26");
    expect(financialYear("2026-12-01").label).toBe("FY2026-27");
  });
});

describe("permissions", () => {
  it("super admin has all; staff cannot manage users", () => {
    expect(hasPermission("SUPER_ADMIN", [], "users.manage")).toBe(true);
    expect(hasPermission("STAFF", DEFAULT_ROLE_PERMISSIONS.STAFF, "users.manage")).toBe(false);
    expect(hasPermission("STAFF", DEFAULT_ROLE_PERMISSIONS.STAFF, "journal.post")).toBe(false);
    expect(hasPermission("ACCOUNTANT", DEFAULT_ROLE_PERMISSIONS.ACCOUNTANT, "journal.post")).toBe(true);
    expect(hasPermission("ADMIN", DEFAULT_ROLE_PERMISSIONS.ADMIN, "backup.manage")).toBe(false);
  });
});

import { amountInWords } from "../src";
describe("amount in words (PKR)", () => {
  it("uses lakh / crore grouping", () => {
    expect(amountInWords(0)).toBe("Rupees Zero Only");
    expect(amountInWords(100)).toBe("Rupees One Only");
    expect(amountInWords(125050)).toBe("Rupees One Thousand Two Hundred Fifty and Fifty Paisa Only");
    expect(amountInWords(5000000)).toBe("Rupees Fifty Thousand Only");
    expect(amountInWords(12345600)).toBe("Rupees One Lakh Twenty-Three Thousand Four Hundred Fifty-Six Only");
    expect(amountInWords(1_00_00_000 * 100 + 1)).toBe("Rupees One Crore and One Paisa Only");
    expect(amountInWords(21_00_000_00)).toBe("Rupees Twenty-One Lakh Only");
  });
  it("rejects bad input", () => {
    expect(() => amountInWords(-1)).toThrow();
    expect(() => amountInWords(1.5)).toThrow();
  });
});
