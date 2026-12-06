import type { ReactNode } from "react";
import { BrandMark } from "../components/BrandMark";

/** Exemple de conversation : montre ce qui distingue l'assistant (sources citées, passage de relais). */
function SampleExchange() {
  return (
    <figure aria-label="Exemple de conversation" className="w-full max-w-md">
      <div className="space-y-4">
        <p className="ml-auto w-fit max-w-[85%] rounded-bubble rounded-br-sm bg-paper px-4 py-3 text-ink">
          Mon colis n'est toujours pas arrivé. Que faire ?
        </p>

        <div className="max-w-[92%] rounded-bubble rounded-bl-sm bg-brand-700 px-4 py-3 text-white">
          <p>
            Le délai de livraison est de 5 jours ouvrés, et le vôtre est dépassé. J'ai ouvert une demande pour qu'un
            conseiller vérifie votre colis.
          </p>
          <ul className="mt-3 flex flex-wrap gap-2 text-sm">
            <li className="rounded-control border border-white/40 px-2.5 py-1">Politique de livraison, p. 3</li>
            <li className="flex items-center gap-2 rounded-control bg-white px-2.5 py-1 font-bold text-ink">
              <span aria-hidden="true" className="h-2.5 w-2.5 rounded-full bg-status-open" />
              TCK-2026-000123 · Ouvert
            </li>
          </ul>
        </div>
      </div>
      <figcaption className="mt-6 text-sm text-ink-20">
        Chaque réponse cite ses sources. Quand l'assistant ne sait pas, il passe la main à un conseiller.
      </figcaption>
    </figure>
  );
}

export function AuthLayout({ title, children, footer }: { title: string; children: ReactNode; footer: ReactNode }) {
  return (
    <div className="min-h-screen lg:grid lg:grid-cols-[minmax(26rem,1fr)_1fr]">
      <main className="flex flex-col px-6 py-8 sm:px-12 lg:px-16">
        <BrandMark tone="dark" />
        <div className="my-auto w-full max-w-md py-12">
          <h1 className="text-4xl font-semibold">{title}</h1>
          <div className="mt-8">{children}</div>
          <p className="mt-8 text-ink-80">{footer}</p>
        </div>
      </main>
      <aside className="hidden items-center justify-center bg-ink p-12 lg:flex">
        <SampleExchange />
      </aside>
    </div>
  );
}
