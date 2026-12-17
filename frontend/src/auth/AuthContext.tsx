import { useQueryClient } from "@tanstack/react-query";
import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from "react";
import { authApi } from "../api/auth";
import { onSessionEvent, refreshSession, session } from "../api/client";
import type { RegisterPayload, User } from "../api/types";

type Status = "loading" | "authenticated" | "anonymous";

interface AuthValue {
  status: Status;
  user: User | null;
  login: (email: string, password: string) => Promise<User>;
  register: (payload: RegisterPayload) => Promise<User>;
  logout: () => Promise<void>;
}

const AuthContext = createContext<AuthValue | null>(null);

export function AuthProvider({ children }: { children: ReactNode }) {
  const queryClient = useQueryClient();
  const [state, setState] = useState<{ status: Status; user: User | null }>(() => ({
    status: session.hasRefreshToken() ? "loading" : "anonymous",
    user: null,
  }));

  useEffect(() => {
    let active = true;
    const unsubscribe = onSessionEvent((event, payload) => {
      if (!active) return;
      if (event === "refreshed" && payload) setState({ status: "authenticated", user: payload.user });
      if (event === "expired") {
        queryClient.clear();
        setState({ status: "anonymous", user: null });
      }
    });
    // Rechargement de page : le jeton d'accès (en mémoire) est perdu, on le retrouve grâce au jeton de rafraîchissement.
    if (session.hasRefreshToken()) {
      void refreshSession().then((ok) => {
        if (active && !ok) setState((s) => (s.status === "loading" ? { status: "anonymous", user: null } : s));
      });
    }
    return () => {
      active = false;
      unsubscribe();
    };
  }, [queryClient]);

  const login = useCallback(async (email: string, password: string) => {
    const data = await authApi.login(email, password);
    session.setTokens(data.access_token, data.refresh_token);
    // Aucune donnée d'un utilisateur précédent ne doit rester en mémoire.
    queryClient.clear();
    setState({ status: "authenticated", user: data.user });
    return data.user;
  }, [queryClient]);

  const register = useCallback(
    async (payload: RegisterPayload) => {
      await authApi.register(payload);
      return login(payload.email, payload.password);
    },
    [login],
  );

  const logout = useCallback(async () => {
    const token = session.getRefreshToken();
    if (token) {
      try {
        await authApi.logout(token);
      } catch {
        /* même si le serveur est injoignable, on termine la session localement */
      }
    }
    session.clear();
    queryClient.clear();
    setState({ status: "anonymous", user: null });
  }, [queryClient]);

  const value = useMemo<AuthValue>(
    () => ({ status: state.status, user: state.user, login, register, logout }),
    [state, login, register, logout],
  );
  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth(): AuthValue {
  const value = useContext(AuthContext);
  if (!value) throw new Error("useAuth doit être utilisé dans un AuthProvider");
  return value;
}
