import { useState } from "react";
import { NavLink, Outlet } from "react-router-dom";
import { LogOut, Menu, UserCircle2, X } from "lucide-react";
import { useAuth } from "../auth";
import { MODULES } from "../modules";
import { Logo } from "./Logo";

export function Shell() {
  const { me, logout, can } = useAuth();
  const [open, setOpen] = useState(false);
  const items = MODULES.filter((m) => m.built && can(m.perm));

  const nav = (
    <nav className="flex-1 space-y-0.5 overflow-y-auto px-3 py-4">
      {items.map((m) => (
        <NavLink key={m.path} to={m.path} onClick={() => setOpen(false)}
          className={({ isActive }) =>
            `flex items-center gap-3 rounded-md px-3 py-2 text-sm transition ${isActive
              ? "bg-royal-600 text-white" : "text-slate-300 hover:bg-navy-800 hover:text-white"}`}>
          <m.icon size={18} /> <span>{m.label}</span>
        </NavLink>
      ))}
      <NavLink to="/account" onClick={() => setOpen(false)}
        className={({ isActive }) =>
          `flex items-center gap-3 rounded-md px-3 py-2 text-sm transition ${isActive
            ? "bg-royal-600 text-white" : "text-slate-300 hover:bg-navy-800 hover:text-white"}`}>
        <UserCircle2 size={18} /> <span>My Account</span>
      </NavLink>
    </nav>
  );

  return (
    <div className="flex h-full">
      <aside className="hidden w-64 shrink-0 flex-col bg-navy-900 md:flex">
        <div className="border-b border-white/10 px-5 py-5"><Logo light /></div>
        {nav}
        <div className="border-t border-white/10 p-4 text-xs text-slate-400">
          <div className="truncate font-medium text-slate-200">{me?.fullName}</div>
          <div className="mb-3 text-gold-400">{me?.role.replace("_", " ")}</div>
          <button onClick={() => void logout()} className="flex items-center gap-2 text-slate-300 hover:text-white">
            <LogOut size={14} /> Sign out
          </button>
        </div>
      </aside>

      {open && (
        <div className="fixed inset-0 z-40 md:hidden">
          <div className="absolute inset-0 bg-black/50" onClick={() => setOpen(false)} />
          <aside className="absolute left-0 top-0 flex h-full w-72 flex-col bg-navy-900">
            <div className="flex items-center justify-between border-b border-white/10 px-5 py-4">
              <Logo light />
              <button onClick={() => setOpen(false)} className="text-slate-300" aria-label="Close menu"><X size={20} /></button>
            </div>
            {nav}
            <div className="border-t border-white/10 p-4">
              <button onClick={() => void logout()} className="flex items-center gap-2 text-sm text-slate-300"><LogOut size={14} /> Sign out</button>
            </div>
          </aside>
        </div>
      )}

      <div className="flex min-w-0 flex-1 flex-col">
        <header className="flex items-center gap-3 border-b border-slate-200 bg-white px-4 py-3 md:hidden">
          <button onClick={() => setOpen(true)} aria-label="Open menu" className="text-navy-900"><Menu size={22} /></button>
          <span className="text-sm font-bold tracking-[0.16em] text-navy-900">TABEER ACCOUNTING</span>
        </header>
        <main className="min-w-0 flex-1 overflow-y-auto bg-white p-4 md:p-8"><Outlet /></main>
      </div>
    </div>
  );
}
