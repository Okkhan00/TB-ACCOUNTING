import {
  LayoutDashboard, Users, Truck, BookOpen, Notebook, UserRound, ArrowLeftRight, Receipt,
  Landmark, TrendingUp, FileText, BarChart3, ShieldCheck, Settings, ListTree, History, type LucideIcon,
} from "lucide-react";

export interface ModuleDef {
  no: string; label: string; path: string; icon: LucideIcon; perm: string;
  /** Only modules that are actually implemented are shown in navigation. */
  built: boolean;
}

export const MODULES: ModuleDef[] = [
  { no: "01", label: "Dashboard", path: "/dashboard", icon: LayoutDashboard, perm: "dashboard.view", built: true },
  { no: "02", label: "Agents", path: "/agents", icon: Users, perm: "agents.view", built: true },
  { no: "03", label: "Suppliers", path: "/suppliers", icon: Truck, perm: "suppliers.view", built: true },
  { no: "04", label: "Agent Ledger", path: "/ledger/agents", icon: BookOpen, perm: "ledger.view", built: true },
  { no: "05", label: "Supplier Ledger", path: "/ledger/suppliers", icon: Notebook, perm: "ledger.view", built: true },
  { no: "06", label: "Customer Ledger", path: "/ledger/customers", icon: UserRound, perm: "ledger.view", built: true },
  { no: "07", label: "Transactions & Journal", path: "/journal", icon: ArrowLeftRight, perm: "journal.view", built: true },
  { no: "08", label: "Receipts & Payments", path: "/receipts-payments", icon: Receipt, perm: "receipts.view", built: true },
  { no: "09", label: "Cash & Bank", path: "/cash-bank", icon: Landmark, perm: "cashbank.view", built: true },
  { no: "10", label: "Income & Expenses", path: "/income-expenses", icon: TrendingUp, perm: "incomeexp.view", built: true },
  { no: "11", label: "Invoices & Vouchers", path: "/invoices", icon: FileText, perm: "invoices.view", built: true },
  { no: "12", label: "Financial Reports", path: "/reports", icon: BarChart3, perm: "reports.view", built: true },
  { no: "13", label: "User Management", path: "/users", icon: ShieldCheck, perm: "users.view", built: true },
  { no: "14", label: "Settings & Backup", path: "/settings", icon: Settings, perm: "settings.view", built: true },
  { no: "15", label: "Chart of Accounts", path: "/accounts", icon: ListTree, perm: "coa.view", built: true },
  { no: "A", label: "Audit Trail", path: "/audit", icon: History, perm: "audit.view", built: true },
];
