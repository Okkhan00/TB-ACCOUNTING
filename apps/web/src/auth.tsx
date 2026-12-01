import { createContext, useCallback, useContext, useEffect, useState, type ReactNode } from "react";
import { api, ApiError } from "./api";

export interface Me {
  id: number; email: string; fullName: string; role: string; permissions: string[];
}
interface AuthCtx {
  me: Me | null; loading: boolean;
  login: (email: string, password: string) => Promise<void>;
  logout: () => Promise<void>;
  can: (perm: string) => boolean;
}
const Ctx = createContext<AuthCtx>(null as unknown as AuthCtx);
export const useAuth = () => useContext(Ctx);

export function AuthProvider({ children }: { children: ReactNode }) {
  const [me, setMe] = useState<Me | null>(null);
  const [loading, setLoading] = useState(true);

  const refresh = useCallback(async () => {
    try { setMe(await api<Me>("/auth/me")); }
    catch (e) { if (!(e instanceof ApiError) || e.status !== 401) console.error(e); setMe(null); }
    finally { setLoading(false); }
  }, []);
  useEffect(() => { void refresh(); }, [refresh]);

  const login = async (email: string, password: string) => {
    await api("/auth/login", { body: { email, password } });
    await refresh();
  };
  const logout = async () => { await api("/auth/logout", { body: {} }); setMe(null); };
  const can = (perm: string) => !!me && (me.role === "SUPER_ADMIN" || me.permissions.includes(perm));

  return <Ctx.Provider value={{ me, loading, login, logout, can }}>{children}</Ctx.Provider>;
}
