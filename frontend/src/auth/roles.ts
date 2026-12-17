import type { Role } from "../api/types";

export const ROLE_LABELS: Record<Role, string> = {
  customer: "Client",
  support_agent: "Agent de support",
  admin: "Administrateur",
};

/** Vrai si ce rôle a le droit d'ouvrir cette adresse (mêmes règles que les routes de App.tsx). */
export function canAccessPath(role: Role, pathname: string): boolean {
  const under = (prefix: string) => pathname === prefix || pathname.startsWith(`${prefix}/`);
  if (under("/chat") || under("/tickets")) return role === "customer";
  if (under("/desk")) return role === "support_agent" || role === "admin";
  if (under("/admin")) return role === "admin";
  return true;
}

/** Page d'accueil de chaque rôle. */
export function roleHome(role: Role): string {
  switch (role) {
    case "customer":
      return "/chat";
    case "support_agent":
      return "/desk/tickets";
    case "admin":
      return "/desk/tickets";
  }
}
