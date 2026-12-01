export const ROLES = ["SUPER_ADMIN", "ADMIN", "ACCOUNTANT", "STAFF"] as const;
export type Role = (typeof ROLES)[number];

export const PERMISSIONS = [
  "dashboard.view",
  "agents.view", "agents.manage",
  "suppliers.view", "suppliers.manage",
  "customers.view", "customers.manage",
  "ledger.view", "ledger.edit_meta",
  "journal.view", "journal.post", "journal.reverse",
  "receipts.view", "receipts.create",
  "payments.view", "payments.create",
  "cashbank.view", "cashbank.manage",
  "incomeexp.view", "incomeexp.create",
  "invoices.view", "invoices.create",
  "reports.view",
  "users.view", "users.manage",
  "settings.view", "settings.manage",
  "backup.manage",
  "coa.view", "coa.manage",
  "periods.close",
  "audit.view",
] as const;
export type Permission = (typeof PERMISSIONS)[number];

const STAFF: Permission[] = [
  "dashboard.view", "agents.view", "suppliers.view", "customers.view", "ledger.view",
  "receipts.view", "receipts.create", "payments.view", "cashbank.view",
  "incomeexp.view", "invoices.view", "invoices.create",
];
const ACCOUNTANT: Permission[] = [
  ...STAFF,
  "agents.manage", "suppliers.manage", "customers.manage", "ledger.edit_meta",
  "journal.view", "journal.post", "journal.reverse", "payments.create",
  "cashbank.manage", "incomeexp.create", "reports.view", "coa.view", "audit.view",
];
const ADMIN: Permission[] = [
  ...ACCOUNTANT, "users.view", "settings.view", "coa.manage", "periods.close",
];

export const DEFAULT_ROLE_PERMISSIONS: Record<Role, readonly Permission[]> = {
  SUPER_ADMIN: PERMISSIONS,
  ADMIN: [...new Set(ADMIN)],
  ACCOUNTANT: [...new Set(ACCOUNTANT)],
  STAFF: [...new Set(STAFF)],
};

export function hasPermission(role: Role, perms: readonly string[], needed: Permission): boolean {
  return role === "SUPER_ADMIN" || perms.includes(needed);
}
