import type { ReactNode } from "react";

/** Message d'erreur de formulaire : annoncé aux lecteurs d'écran dès qu'il apparaît. */
export function ErrorNotice({ children }: { children: ReactNode }) {
  return (
    <div role="alert" className="rounded-panel border-l-4 border-status-critical bg-white px-4 py-3 text-ink">
      {children}
    </div>
  );
}
