import {
  LayoutDashboard, Users, Truck, BookOpen, Notebook, UserRound, ArrowLeftRight, Receipt,
  Landmark, TrendingUp, FileText, BarChart3, ShieldCheck, Settings, ListTree, type LucideIcon,
} from "lucide-react";

export interface ModuleDef {
  no: string; label: string; path: string; icon: LucideIcon; perm: string;
  /** Only modules that are actually implemented are shown in navigation. */
  built: boolean;
}

export const MODULES: ModuleDef[] = [
  { no: "01", label: "Dashboard", path: "/dashboard", icon: LayoutDashboard, perm: "dashboard.view", built: false },
  { no: "02", label: "Agents", path: "/agents", icon: Users, perm: "agents.view", built: false },
  { no: "03", label: "Suppliers", path: "/suppliers", icon: Truck, perm: "suppliers.view", built: false },
  { no: "04", label: "Agent Ledger", path: "/ledger/agents", icon: BookOpen, perm: "ledger.view", built: false },
  { no: "05", label: "Supplier Ledger", path: "/ledger/suppliers", icon: Notebook, perm: "ledger.view", built: false },
  { no: "06", label: "Customer Ledger", path: "/ledger/customers", icon: UserRound, perm: "ledger.view", built: false },
  { no: "07", label: "Transactions & Journal", path: "/journal", icon: ArrowLeftRight, perm: "journal.view", built: false },
  { no: "08", label: "Receipts & Payments", path: "/receipts-payments", icon: Receipt, perm: "receipts.view", built: false },
  { no: "09", label: "Cash & Bank", path: "/cash-bank", icon: Landmark, perm: "cashbank.view", built: false },
  { no: "10", label: "Income & Expenses", path: "/income-expenses", icon: TrendingUp, perm: "incomeexp.view", built: false },
  { no: "11", label: "Invoices & Vouchers", path: "/invoices", icon: FileText, perm: "invoices.view", built: false },
  { no: "12", label: "Financial Reports", path: "/reports", icon: BarChart3, perm: "reports.view", built: false },
  { no: "13", label: "User Management", path: "/users", icon: ShieldCheck, perm: "users.view", built: true },
  { no: "14", label: "Settings & Backup", path: "/settings", icon: Settings, perm: "settings.view", built: false },
  { no: "15", label: "Chart of Accounts", path: "/accounts", icon: ListTree, perm: "coa.view", built: false },
];
