import { Link } from "react-router-dom";
import { useAuth } from "../auth/AuthContext";
import { roleHome } from "../auth/roles";

export function ForbiddenPage() {
  const { user } = useAuth();
  return (
    <div className="max-w-xl">
      <h1 className="text-3xl font-semibold">Accès refusé</h1>
      <p className="mt-3 text-ink-80">Votre rôle ne donne pas accès à cette page.</p>
      {user && (
        <Link to={roleHome(user.role)} className="mt-6 inline-block font-bold text-brand-700 underline underline-offset-4">
          Retourner à mon espace
        </Link>
      )}
    </div>
  );
}
