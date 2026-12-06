import { LayoutList, LogOut, MessagesSquare, Menu, BookOpenText, Ticket, X, type LucideIcon } from "lucide-react";
import { useEffect, useState } from "react";
import { NavLink, Outlet, useLocation } from "react-router-dom";
import type { Role } from "../api/types";
import { useAuth } from "../auth/AuthContext";
import { ROLE_LABELS } from "../auth/roles";
import { BrandMark } from "./BrandMark";

interface NavItem {
  to: string;
  label: string;
  icon: LucideIcon;
}

export const NAV: Record<Role, NavItem[]> = {
  customer: [
    { to: "/chat", label: "Assistant", icon: MessagesSquare },
    { to: "/tickets", label: "Mes demandes", icon: Ticket },
  ],
  support_agent: [
    { to: "/desk/tickets", label: "Demandes", icon: LayoutList },
    { to: "/desk/escalations", label: "Escalades", icon: MessagesSquare },
  ],
  admin: [
    { to: "/desk/tickets", label: "Demandes", icon: LayoutList },
    { to: "/desk/escalations", label: "Escalades", icon: MessagesSquare },
    { to: "/admin/knowledge", label: "Base de connaissances", icon: BookOpenText },
  ],
};

export function AppShell() {
  const { user, logout } = useAuth();
  const location = useLocation();
  const [open, setOpen] = useState(false);

  useEffect(() => setOpen(false), [location.pathname]); // referme le menu mobile après navigation

  if (!user) return null;
  const items = NAV[user.role];

  return (
    <div className="min-h-screen lg:grid lg:grid-cols-[17rem_1fr]">
      <header className="flex h-14 items-center justify-between bg-ink px-4 text-paper lg:hidden">
        <BrandMark />
        <button
          type="button"
          onClick={() => setOpen((v) => !v)}
          aria-expanded={open}
          aria-controls="main-nav"
          aria-label={open ? "Fermer le menu" : "Ouvrir le menu"}
          className="grid h-10 w-10 place-items-center rounded-control hover:bg-ink-80"
        >
          {open ? <X size={22} /> : <Menu size={22} />}
        </button>
      </header>

      <aside
        id="main-nav"
        className={`${open ? "flex" : "hidden"} flex-col bg-ink text-paper lg:sticky lg:top-0 lg:flex lg:h-screen`}
      >
        <div className="hidden px-6 pb-6 pt-7 lg:block">
          <BrandMark />
        </div>

        <nav aria-label="Navigation principale" className="flex-1 px-3 py-3 lg:py-0">
          <ul className="space-y-1">
            {items.map(({ to, label, icon: Icon }) => (
              <li key={to}>
                <NavLink
                  to={to}
                  className={({ isActive }) =>
                    `flex items-center gap-3 rounded-control border-l-4 py-2.5 pl-3 pr-3 motion-safe:transition-colors ${
                      isActive
                        ? "border-white bg-ink-80 font-bold text-white"
                        : "border-transparent text-ink-20 hover:bg-ink-80 hover:text-white"
                    }`
                  }
                >
                  <Icon size={20} aria-hidden="true" />
                  {label}
                </NavLink>
              </li>
            ))}
          </ul>
        </nav>

        <div className="border-t border-ink-80 p-4">
          <p className="truncate font-bold text-white">{user.full_name ?? user.email}</p>
          <p className="truncate text-sm text-ink-20">
            {user.full_name ? `${user.email} — ` : ""}
            {ROLE_LABELS[user.role]}
          </p>
          <button
            type="button"
            onClick={() => void logout()}
            className="mt-3 flex h-10 w-full items-center gap-2 rounded-control px-3 font-bold text-ink-20 motion-safe:transition-colors hover:bg-ink-80 hover:text-white"
          >
            <LogOut size={18} aria-hidden="true" />
            Se déconnecter
          </button>
        </div>
      </aside>

      <main className="min-w-0 px-5 py-8 sm:px-8 lg:px-12 lg:py-10">
        <Outlet />
      </main>
    </div>
  );
}
