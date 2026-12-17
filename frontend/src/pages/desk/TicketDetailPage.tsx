import { useState } from "react";
import { Link, useLocation, useParams } from "react-router-dom";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { ticketsApi, type TicketComment, type TicketDetail } from "../../api/tickets";
import { useAuth } from "../../auth/AuthContext";
import { CommentSection } from "../../components/desk/tickets/CommentSection";
import { HistoryPanel } from "../../components/desk/tickets/HistoryPanel";
import { PriorityTag, SlaTag, StatusPill } from "../../components/desk/tickets/TicketBadges";
import { TicketActions } from "../../components/desk/tickets/TicketActions";
import { ErrorNotice } from "../../components/Notice";
import { describeError } from "../../lib/errors";
import { formatRelative } from "../../lib/format";
import { categoryLabel, formatDue, turnOf } from "../../lib/tickets";

/** Détail d'un ticket pour le personnel. URL : /desk/tickets/:ticketId */
export function TicketDetailPage() {
  const { ticketId = "" } = useParams();
  const location = useLocation();
  const { user } = useAuth();
  const queryClient = useQueryClient();
  const key = ["ticket", ticketId] as const;
  const back = `/desk/tickets${(location.state as { search?: string } | null)?.search ?? ""}`;

  const ticketQuery = useQuery({ queryKey: key, queryFn: () => ticketsApi.get(ticketId), refetchInterval: 15_000 });
  const categories = useQuery({ queryKey: ["ticket-categories"], queryFn: ticketsApi.categories, staleTime: 5 * 60_000 });
  const agents = useQuery({ queryKey: ["support-agents"], queryFn: ticketsApi.agents });

  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  if (!user) return null;

  async function run(action: () => Promise<TicketDetail>): Promise<boolean> {
    setBusy(true);
    setError(null);
    try {
      queryClient.setQueryData(key, await action());
      void queryClient.invalidateQueries({ queryKey: ["tickets"] });
      void queryClient.invalidateQueries({ queryKey: ["support-agents"] });
      return true;
    } catch (err) {
      setError(describeError(err).message);
      void queryClient.invalidateQueries({ queryKey: key }); // l'état affiché a peut-être changé côté serveur
      return false;
    } finally {
      setBusy(false);
    }
  }

  function onPosted(comment: TicketComment) {
    queryClient.setQueryData<TicketDetail>(key, (old) => (old ? { ...old, comments: [...old.comments, comment] } : old));
    void queryClient.invalidateQueries({ queryKey: key }); // le délai de première réponse a pu changer
    void queryClient.invalidateQueries({ queryKey: ["tickets"] });
  }

  const backLink = (
    <Link to={back} className="font-bold text-brand-700 underline underline-offset-4">
      Retour aux demandes
    </Link>
  );

  if (ticketQuery.isPending) return <p role="status" className="text-ink-60">Chargement du ticket…</p>;
  if (ticketQuery.error || !ticketQuery.data) {
    return (
      <div className="max-w-xl space-y-3">
        <ErrorNotice>{describeError(ticketQuery.error).message}</ErrorNotice>
        {backLink}
      </div>
    );
  }

  const ticket = ticketQuery.data;
  const turn = turnOf(ticket);
  const finished = ticket.status === "resolved" || ticket.status === "closed";
  const resolutionDue = finished ? "terminée" : formatDue(ticket.sla.resolution_due_at);
  const firstResponse = ticket.sla.first_response_at
    ? `faite ${formatRelative(ticket.sla.first_response_at)}`
    : formatDue(ticket.sla.first_response_due_at);

  return (
    <div className="max-w-6xl">
      <p className="mb-4">{backLink}</p>

      <header>
        <p className="font-mono text-sm text-ink-60">{ticket.reference}</p>
        <h1 className="mt-1 text-3xl font-semibold">{ticket.subject}</h1>
        <div className="mt-3 flex flex-wrap items-center gap-x-5 gap-y-1">
          <StatusPill status={ticket.status} />
          <PriorityTag priority={ticket.priority} />
          <SlaTag state={ticket.sla.state} />
        </div>
      </header>

      <section aria-label="À qui le tour" className="mt-5 border-l-4 border-ink-20 bg-white px-4 py-3">
        <p className="flex items-center gap-2 font-bold text-ink">
          <span aria-hidden="true" className={`h-3 w-3 rounded-full ${turn.dot}`} />
          {turn.label}
        </p>
        <p className="mt-0.5 text-sm text-ink-80">{turn.hint}</p>
      </section>

      {error && (
        <div className="mt-4">
          <ErrorNotice>{error}</ErrorNotice>
        </div>
      )}

      <div className="mt-8 grid gap-10 lg:grid-cols-[1fr_20rem]">
        <main className="min-w-0">
          <section aria-labelledby="description-title">
            <h2 id="description-title" className="text-xl font-semibold">
              Demande
            </h2>
            <p className="mt-2 whitespace-pre-wrap break-words text-ink">{ticket.description}</p>
          </section>

          {ticket.resolution_note && (
            <section aria-labelledby="resolution-title" className="mt-6 border-l-4 border-status-resolved bg-white px-4 py-3">
              <h2 id="resolution-title" className="font-bold">
                Note de résolution
              </h2>
              <p className="mt-1 whitespace-pre-wrap break-words text-ink">{ticket.resolution_note}</p>
            </section>
          )}

          <CommentSection key={ticket.id} ticket={ticket} onPosted={onPosted} />
        </main>

        <aside aria-label="Actions et informations">
          <TicketActions
            ticket={ticket}
            role={user.role}
            agentId={user.agent_id}
            agents={agents.data ?? []}
            categories={categories.data ?? []}
            busy={busy}
            run={run}
          />

          <dl className="mt-6 space-y-2 border-t border-ink-10 pt-4 text-sm">
            <div>
              <dt className="text-ink-60">Client</dt>
              <dd className="text-ink">{ticket.customer_name ?? "Inconnu"}</dd>
            </div>
            <div>
              <dt className="text-ink-60">Catégorie</dt>
              <dd className="text-ink">{categoryLabel(ticket.category)}</dd>
            </div>
            <div>
              <dt className="text-ink-60">Créé</dt>
              <dd className="text-ink">
                {formatRelative(ticket.created_at)}
                {ticket.created_by_ai ? " par l'assistant" : ""}
              </dd>
            </div>
            {firstResponse && (
              <div>
                <dt className="text-ink-60">Première réponse</dt>
                <dd className="text-ink">{firstResponse}</dd>
              </div>
            )}
            {resolutionDue && (
              <div>
                <dt className="text-ink-60">Résolution</dt>
                <dd className="text-ink">{resolutionDue}</dd>
              </div>
            )}
          </dl>

          <HistoryPanel history={ticket.history} agents={agents.data ?? []} categories={categories.data ?? []} />
        </aside>
      </div>
    </div>
  );
}
