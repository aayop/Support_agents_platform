import type { Role } from "../api/types";

export const ROLE_LABELS: Record<Role, string> = {
  customer: "Client",
  support_agent: "Agent de support",
  admin: "Administrateur",
};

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
