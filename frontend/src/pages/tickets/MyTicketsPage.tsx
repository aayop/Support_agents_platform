import { Link, useSearchParams } from "react-router-dom";
import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { ticketsApi, type TicketStatus } from "../../api/tickets";
import { Button } from "../../components/Button";
import { ErrorNotice } from "../../components/Notice";
import { SelectField } from "../../components/SelectField";
import { StatusBadge } from "../../components/StatusBadge";
import { describeError } from "../../lib/errors";
import { formatRelative } from "../../lib/format";
import { categoryLabel, CUSTOMER_STATUS_VIEW, customerTurnOf } from "../../lib/tickets";

const PAGE_SIZE = 20;
// pending_internal est regroupé avec « en cours » côté client : on ne filtre donc que sur les états sans ambiguïté.
const FILTERS: { value: TicketStatus; label: string }[] = [
  { value: "pending_customer", label: "Réponse attendue de ma part" },
  { value: "resolved", label: "Résolues, à confirmer" },
  { value: "closed", label: "Clôturées" },
];

/** Liste des demandes du client connecté. */
export function MyTicketsPage() {
  const [params, setParams] = useSearchParams();
  const status = FILTERS.find((f) => f.value === params.get("status"))?.value;
  const page = Math.max(1, Number(params.get("page")) || 1);

  function update(changes: Record<string, string | null>) {
    setParams(
      (current) => {
        const next = new URLSearchParams(current);
        for (const [key, value] of Object.entries(changes)) {
          if (value) next.set(key, value);
          else next.delete(key);
        }
        return next;
      },
      { replace: true },
    );
  }

  const filters = { status, page, page_size: PAGE_SIZE };
  const tickets = useQuery({
    queryKey: ["tickets", "mine", filters],
    queryFn: () => ticketsApi.list(filters),
    refetchInterval: 30_000,
    placeholderData: keepPreviousData,
  });
  const totalPages = tickets.data ? Math.max(1, Math.ceil(tickets.data.total / PAGE_SIZE)) : 1;

  return (
    <div className="max-w-3xl">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-3xl font-semibold">Mes demandes</h1>
          <p className="mt-2 text-ink-80">Suivez l'avancement de vos demandes de support.</p>
        </div>
        <Link
          to="/tickets/new"
          className="inline-flex h-11 items-center rounded-control bg-brand-600 px-5 font-bold text-white hover:bg-brand-700"
        >
          Nouvelle demande
        </Link>
      </div>

      <SelectField
        label="Afficher"
        className="mt-6 max-w-xs"
        value={status ?? ""}
        onChange={(e) => update({ status: e.target.value, page: null })}
      >
        <option value="">Toutes mes demandes</option>
        {FILTERS.map((f) => (
          <option key={f.value} value={f.value}>
            {f.label}
          </option>
        ))}
      </SelectField>

      <div className="mt-6" aria-live="polite">
        {tickets.isPending ? (
          <p role="status" className="text-ink-60">
            Chargement de vos demandes…
          </p>
        ) : tickets.error ? (
          <ErrorNotice>{describeError(tickets.error).message}</ErrorNotice>
        ) : tickets.data.items.length === 0 ? (
          <div className="border-l-4 border-ink-20 pl-4 text-ink-80">
            <p>{status ? "Aucune demande dans cette catégorie." : "Vous n'avez pas encore de demande."}</p>
            {!status && (
              <p className="mt-1">
                Posez d'abord votre question à{" "}
                <Link to="/chat" className="font-bold text-brand-700 underline underline-offset-4">
                  l'assistant
                </Link>
                , ou créez une demande.
              </p>
            )}
          </div>
        ) : (
          <>
            <ul className="divide-y divide-ink-10 border-y border-ink-10" aria-label="Mes demandes">
              {tickets.data.items.map((t) => {
                const view = CUSTOMER_STATUS_VIEW[t.status];
                const turn = customerTurnOf(t.status);
                return (
                  <li key={t.id}>
                    <Link to={`/tickets/${t.id}`} className="block py-3 pl-3 pr-2 hover:bg-white focus-visible:bg-white">
                      <span className="flex flex-wrap items-baseline gap-x-3">
                        <span className="font-mono text-sm text-ink-60">{t.reference}</span>
                        <span className="font-bold text-ink">{t.subject}</span>
                      </span>
                      <span className="mt-0.5 block text-sm text-ink-60">
                        {categoryLabel(t.category)} · créée {formatRelative(t.created_at)}
                      </span>
                      <span className="mt-1.5 flex flex-wrap items-center gap-x-5 gap-y-1 text-sm">
                        <StatusBadge label={view.label} dot={view.dot} />
                        {turn.yourTurn && <span className="font-bold text-status-waiting">À vous d'agir</span>}
                      </span>
                    </Link>
                  </li>
                );
              })}
            </ul>

            {totalPages > 1 && (
              <nav aria-label="Pagination" className="mt-4 flex items-center justify-between">
                <Button variant="secondary" disabled={page <= 1} onClick={() => update({ page: String(page - 1) })}>
                  Précédent
                </Button>
                <span className="text-sm text-ink-60">
                  Page {page} sur {totalPages}
                </span>
                <Button variant="secondary" disabled={page >= totalPages} onClick={() => update({ page: String(page + 1) })}>
                  Suivant
                </Button>
              </nav>
            )}
          </>
        )}
      </div>
    </div>
  );
}
