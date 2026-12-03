import { BrowserRouter, Navigate, Route, Routes } from "react-router-dom";
import { AuthProvider, useAuth } from "./auth";
import { MODULES } from "./modules";
import { Shell } from "./components/Shell";
import { Login } from "./pages/Login";
import { Forgot, Reset } from "./pages/ForgotReset";
import { Account } from "./pages/Account";
import { Users } from "./pages/Users";
import { Accounts } from "./pages/Accounts";
import { Journal } from "./pages/Journal";
import { PartiesPage } from "./pages/Parties";
import { PartyProfile } from "./pages/PartyProfile";
import { LedgerPage } from "./pages/LedgerPage";
import { ReceiptsPayments } from "./pages/ReceiptsPayments";
import { CashBank } from "./pages/CashBank";
import { IncomeExpenses } from "./pages/IncomeExpenses";
import { Invoices } from "./pages/Invoices";
import { Reports } from "./pages/Reports";
import { Dashboard } from "./pages/Dashboard";
import { Settings } from "./pages/Settings";
import { Audit } from "./pages/Audit";

const PAGES: Record<string, React.ReactElement> = { "/users": <Users />, "/accounts": <Accounts />, "/journal": <Journal />, "/receipts-payments": <ReceiptsPayments />, "/cash-bank": <CashBank />, "/income-expenses": <IncomeExpenses />, "/invoices": <Invoices />, "/reports": <Reports />, "/dashboard": <Dashboard />, "/settings": <Settings />, "/audit": <Audit />,
  "/agents": <PartiesPage type="agent" />, "/suppliers": <PartiesPage type="supplier" />,
  "/ledger/agents": <LedgerPage type="agent" />, "/ledger/suppliers": <LedgerPage type="supplier" />, "/ledger/customers": <LedgerPage type="customer" /> };

function Gate() {
  const { me, loading, can } = useAuth();
  if (loading) return <div className="grid h-full place-items-center text-sm text-slate-500">Loading…</div>;
  if (!me) {
    return (
      <Routes>
        <Route path="/forgot-password" element={<Forgot />} />
        <Route path="/reset-password" element={<Reset />} />
        <Route path="*" element={<Login />} />
      </Routes>
    );
  }
  const built = MODULES.filter((m) => m.built && can(m.perm));
  const home = built[0]?.path ?? "/account";
  return (
    <Routes>
      <Route element={<Shell />}>
        <Route path="/" element={<Navigate to={home} replace />} />
        <Route path="/account" element={<Account />} />
        {built.map((m) => <Route key={m.path} path={m.path} element={PAGES[m.path]} />)}
        {can("agents.view") && <Route path="/agents/:id" element={<PartyProfile type="agent" />} />}
        {can("suppliers.view") && <Route path="/suppliers/:id" element={<PartyProfile type="supplier" />} />}
        <Route path="*" element={<Navigate to={home} replace />} />
      </Route>
    </Routes>
  );
}

export default function App() {
  return <BrowserRouter><AuthProvider><Gate /></AuthProvider></BrowserRouter>;
}
