import { useEffect, useState } from "react";
import { Link, useLocation, useSearchParams } from "react-router-dom";
import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { ticketsApi, type Priority, type TicketFilters, type TicketSort, type TicketStatus } from "../../api/tickets";
import { useAuth } from "../../auth/AuthContext";
import { Button } from "../../components/Button";
import { PriorityTag, SlaTag, StatusPill, TurnTag } from "../../components/desk/tickets/TicketBadges";
import { ErrorNotice } from "../../components/Notice";
import { SelectField } from "../../components/SelectField";
import { describeError } from "../../lib/errors";
import { formatRelative } from "../../lib/format";
import { categoryLabel, formatDue, PRIORITIES, PRIORITY_VIEW, STATUS_VIEW, STATUSES } from "../../lib/tickets";

const PAGE_SIZE = 20;
type Scope = "all" | "mine" | "unassigned";

const SORTS: { value: TicketSort; label: string }[] = [
  { value: "due", label: "Échéance la plus proche" },
  { value: "newest", label: "Plus récents" },
  { value: "oldest", label: "Plus anciens" },
];

function pick<T extends string>(value: string | null, allowed: readonly T[]): T | undefined {
  return allowed.includes(value as T) ? (value as T) : undefined;
}

/** File de tickets du personnel. Les filtres vivent dans l'URL : on peut partager ou recharger une vue. */
export function TicketQueuePage() {
  const { user } = useAuth();
  const agentId = user?.agent_id ?? null;
  const location = useLocation();
  const [params, setParams] = useSearchParams();

  const scope = pick<Scope>(params.get("scope"), ["all", "mine", "unassigned"]) ?? "all";
  const status = pick<TicketStatus>(params.get("status"), STATUSES);
  const priority = pick<Priority>(params.get("priority"), PRIORITIES);
  const sort = pick<TicketSort>(params.get("sort"), ["due", "newest", "oldest"]) ?? "due";
  const categoryId = Number(params.get("category")) || undefined;
  const q = params.get("q") ?? "";
  const page = Math.max(1, Number(params.get("page")) || 1);

  function update(changes: Record<string, string | null>, keepPage = false) {
    setParams(
      (current) => {
        const next = new URLSearchParams(current);
        for (const [key, value] of Object.entries(changes)) {
          if (value === null || value === "") next.delete(key);
          else next.set(key, value);
        }
        if (!keepPage) next.delete("page");
        return next;
      },
      { replace: true },
    );
  }

  // La saisie est locale, l'URL suit après une courte pause : pas une requête par frappe.
  const [search, setSearch] = useState(q);
  useEffect(() => setSearch(q), [q]);
  useEffect(() => {
    if (search.trim() === q) return;
    const timer = setTimeout(() => update({ q: search.trim() }), 300);
    return () => clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [search, q]);

  const filters: TicketFilters = {
    status,
    priority,
    category_id: categoryId,
    sort,
    q: q || undefined,
    page,
    page_size: PAGE_SIZE,
    agent_id: scope === "mine" && agentId ? agentId : undefined,
    unassigned: scope === "unassigned",
  };

  const tickets = useQuery({
    queryKey: ["tickets", filters],
    queryFn: () => ticketsApi.list(filters),
    refetchInterval: 15_000,
    placeholderData: keepPreviousData,
  });
  const categories = useQuery({ queryKey: ["ticket-categories"], queryFn: ticketsApi.categories, staleTime: 5 * 60_000 });

  const hasFilters = Boolean(status || priority || categoryId || q || scope !== "all");
  const totalPages = tickets.data ? Math.max(1, Math.ceil(tickets.data.total / PAGE_SIZE)) : 1;
  const scopes: { value: Scope; label: string }[] = [
    { value: "all", label: "Tous" },
    ...(agentId ? [{ value: "mine" as const, label: "Mes tickets" }] : []),
    { value: "unassigned", label: "Non assignés" },
  ];

  return (
    <div className="max-w-5xl">
      <h1 className="text-3xl font-semibold">Demandes</h1>
      <p className="mt-2 text-ink-80">
        {user?.role === "admin"
          ? "Tous les tickets de la plateforme."
          : "Vos tickets et ceux qui attendent un agent."}
      </p>

      <div role="group" aria-label="Portée de la liste" className="mt-6 flex flex-wrap gap-2">
        {scopes.map((s) => (
          <button
            key={s.value}
            type="button"
            aria-pressed={scope === s.value}
            onClick={() => update({ scope: s.value === "all" ? null : s.value })}
            className={`h-10 rounded-control border px-4 font-bold motion-safe:transition-colors ${
              scope === s.value ? "border-brand-700 bg-brand-700 text-white" : "border-ink-20 bg-white text-ink hover:border-ink-40"
            }`}
          >
            {s.label}
          </button>
        ))}
      </div>

      <form role="search" onSubmit={(e) => e.preventDefault()} className="mt-4 grid gap-3 sm:grid-cols-2 lg:grid-cols-5">
        <div className="sm:col-span-2 lg:col-span-5">
          <label htmlFor="ticket-search" className="mb-1 block text-sm font-bold text-ink">
            Rechercher
          </label>
          <input
            id="ticket-search"
            type="search"
            value={search}
            maxLength={100}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Référence, sujet ou texte de la demande"
            className="h-11 w-full rounded-control border border-ink-20 bg-white px-3 text-ink placeholder:text-ink-40 hover:border-ink-40"
          />
        </div>
        <SelectField label="Statut" value={status ?? ""} onChange={(e) => update({ status: e.target.value })}>
          <option value="">Tous les statuts</option>
          {STATUSES.map((s) => (
            <option key={s} value={s}>
              {STATUS_VIEW[s].label}
            </option>
          ))}
        </SelectField>
        <SelectField label="Priorité" value={priority ?? ""} onChange={(e) => update({ priority: e.target.value })}>
          <option value="">Toutes les priorités</option>
          {PRIORITIES.map((p) => (
            <option key={p} value={p}>
              {PRIORITY_VIEW[p].label}
            </option>
          ))}
        </SelectField>
        <SelectField label="Catégorie" value={categoryId ? String(categoryId) : ""} onChange={(e) => update({ category: e.target.value })}>
          <option value="">Toutes les catégories</option>
          {categories.data?.map((c) => (
            <option key={c.id} value={c.id}>
              {categoryLabel(c)}
            </option>
          ))}
        </SelectField>
        <SelectField label="Trier par" value={sort} onChange={(e) => update({ sort: e.target.value === "due" ? null : e.target.value })} className="lg:col-span-2">
          {SORTS.map((s) => (
            <option key={s.value} value={s.value}>
              {s.label}
            </option>
          ))}
        </SelectField>
      </form>

      <div className="mt-6" aria-live="polite">
        {tickets.isPending ? (
          <p role="status" className="text-ink-60">
            Chargement des demandes…
          </p>
        ) : tickets.error ? (
          <ErrorNotice>{describeError(tickets.error).message}</ErrorNotice>
        ) : (
          <>
            <p className="mb-3 text-sm text-ink-60">
              {tickets.data.total} demande{tickets.data.total > 1 ? "s" : ""}
            </p>
            {tickets.data.items.length === 0 ? (
              <div className="border-l-4 border-ink-20 pl-4 text-ink-80">
                <p>{hasFilters ? "Aucune demande ne correspond à ces filtres." : "Aucune demande pour l'instant."}</p>
                {hasFilters && (
                  <button
                    type="button"
                    onClick={() => {
                      setSearch("");
                      setParams({}, { replace: true });
                    }}
                    className="mt-2 font-bold text-brand-700 underline underline-offset-4"
                  >
                    Réinitialiser les filtres
                  </button>
                )}
              </div>
            ) : (
              <ul className="divide-y divide-ink-10 border-y border-ink-10" aria-label="Demandes">
                {tickets.data.items.map((t) => {
                  const finished = t.status === "resolved" || t.status === "closed";
                  const due = finished ? null : formatDue(t.sla.resolution_due_at);
                  return (
                    <li key={t.id}>
                      <Link
                        to={`/desk/tickets/${t.id}`}
                        state={{ search: location.search }}
                        className="block py-3 pl-3 pr-2 hover:bg-white focus-visible:bg-white"
                      >
                        <span className="flex flex-wrap items-baseline gap-x-3">
                          <span className="font-mono text-sm text-ink-60">{t.reference}</span>
                          <span className="font-bold text-ink">{t.subject}</span>
                        </span>
                        <span className="mt-0.5 block text-sm text-ink-60">
                          {t.customer_name ?? "Client inconnu"} · {categoryLabel(t.category)} · {formatRelative(t.created_at)}
                          {t.created_by_ai ? " · créé par l'assistant" : ""}
                        </span>
                        <span className="mt-1.5 flex flex-wrap items-center gap-x-5 gap-y-1 text-sm">
                          <StatusPill status={t.status} />
                          <PriorityTag priority={t.priority} />
                          <TurnTag ticket={t} />
                          <SlaTag state={t.sla.state} />
                          {due && <span className="text-ink-60">échéance {due}</span>}
                          <span className="text-ink-60">{t.assigned_agent_name ?? "Non assigné"}</span>
                        </span>
                      </Link>
                    </li>
                  );
                })}
              </ul>
            )}

            {totalPages > 1 && (
              <nav aria-label="Pagination" className="mt-4 flex items-center justify-between">
                <Button variant="secondary" disabled={page <= 1} onClick={() => update({ page: String(page - 1) }, true)}>
                  Précédent
                </Button>
                <span className="text-sm text-ink-60">
                  Page {page} sur {totalPages}
                </span>
                <Button variant="secondary" disabled={page >= totalPages} onClick={() => update({ page: String(page + 1) }, true)}>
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
