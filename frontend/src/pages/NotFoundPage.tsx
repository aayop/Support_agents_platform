import { Link } from "react-router-dom";

export function NotFoundPage() {
  return (
    <div className="max-w-xl">
      <h1 className="text-3xl font-semibold">Page introuvable</h1>
      <p className="mt-3 text-ink-80">L'adresse saisie n'existe pas ou a changé.</p>
      <Link to="/" className="mt-6 inline-block font-bold text-brand-700 underline underline-offset-4">
        Retourner à l'accueil
      </Link>
    </div>
  );
}
