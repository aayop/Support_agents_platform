import { Navigate, Outlet, useLocation } from "react-router-dom";
import type { Role } from "../api/types";
import { ForbiddenPage } from "../pages/ForbiddenPage";
import { useAuth } from "./AuthContext";
import { roleHome } from "./roles";

export function FullScreenStatus({ label }: { label: string }) {
  return (
    <div className="grid min-h-screen place-items-center bg-paper text-ink-60" role="status">
      {label}
    </div>
  );
}

/** Réserve les routes enfants aux utilisateurs connectés. */
export function RequireAuth() {
  const { status } = useAuth();
  const location = useLocation();
  if (status === "loading") return <FullScreenStatus label="Chargement de votre session…" />;
  if (status === "anonymous") return <Navigate to="/login" replace state={{ from: location }} />;
  return <Outlet />;
}

/** Limite les routes enfants à certains rôles. Le contrôle réel reste côté serveur. */
export function RequireRole({ roles }: { roles: Role[] }) {
  const { user } = useAuth();
  if (!user || !roles.includes(user.role)) return <ForbiddenPage />;
  return <Outlet />;
}

/** Pages de connexion et d'inscription : inutiles une fois connecté. */
export function GuestOnly({ children }: { children: JSX.Element }) {
  const { status, user } = useAuth();
  if (status === "loading") return <FullScreenStatus label="Chargement de votre session…" />;
  if (status === "authenticated" && user) return <Navigate to={roleHome(user.role)} replace />;
  return children;
}

export function RoleHome() {
  const { user } = useAuth();
  return <Navigate to={user ? roleHome(user.role) : "/login"} replace />;
}
