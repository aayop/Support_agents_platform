import { useState } from "react";
import { Link, useParams } from "react-router-dom";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { ticketsApi, type TicketComment, type TicketDetail } from "../../api/tickets";
import { Button } from "../../components/Button";
import { ErrorNotice } from "../../components/Notice";
import { StatusBadge } from "../../components/StatusBadge";
import { CustomerThread } from "../../components/tickets/CustomerThread";
import { describeError } from "../../lib/errors";
import { formatRelative } from "../../lib/format";
import { categoryLabel, CUSTOMER_STATUS_VIEW, customerActions, customerTurnOf } from "../../lib/tickets";

/** Détail d'une demande côté client : /tickets/:ticketId. Ne montre ni SLA, ni priorité, ni identité d'agent. */
export function MyTicketDetailPage() {
  const { ticketId = "" } = useParams();
  const queryClient = useQueryClient();
  const key = ["ticket", ticketId] as const;
  const query = useQuery({ queryKey: key, queryFn: () => ticketsApi.get(ticketId), refetchInterval: 30_000 });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const backLink = (
    <Link to="/tickets" className="font-bold text-brand-700 underline underline-offset-4">
      Retour à mes demandes
    </Link>
  );

  async function run(action: () => Promise<TicketDetail>) {
    setBusy(true);
    setError(null);
    try {
      queryClient.setQueryData(key, await action());
      void queryClient.invalidateQueries({ queryKey: ["tickets"] });
    } catch (err) {
      setError(describeError(err).message);
      void queryClient.invalidateQueries({ queryKey: key });
    } finally {
      setBusy(false);
    }
  }

  function onPosted(comment: TicketComment) {
    queryClient.setQueryData<TicketDetail>(key, (old) => (old ? { ...old, comments: [...old.comments, comment] } : old));
    void queryClient.invalidateQueries({ queryKey: key }); // une réponse peut faire repasser la demande « en cours »
    void queryClient.invalidateQueries({ queryKey: ["tickets"] });
  }

  if (query.isPending) return <p role="status" className="text-ink-60">Chargement de votre demande…</p>;
  if (query.error || !query.data) {
    return (
      <div className="max-w-xl space-y-3">
        <ErrorNotice>{describeError(query.error).message}</ErrorNotice>
        {backLink}
      </div>
    );
  }

  const ticket = query.data;
  const view = CUSTOMER_STATUS_VIEW[ticket.status];
  const turn = customerTurnOf(ticket.status);
  const actions = customerActions(ticket);

  return (
    <div className="max-w-3xl">
      <p className="mb-4">{backLink}</p>

      <header>
        <p className="font-mono text-sm text-ink-60">{ticket.reference}</p>
        <h1 className="mt-1 text-3xl font-semibold">{ticket.subject}</h1>
        <p className="mt-2 text-sm text-ink-60">
          {categoryLabel(ticket.category)} · créée {formatRelative(ticket.created_at)}
        </p>
        <div className="mt-3">
          <StatusBadge label={view.label} dot={view.dot} />
        </div>
      </header>

      <section
        aria-label="Où en est ma demande"
        className={`mt-5 border-l-4 bg-white px-4 py-3 ${turn.yourTurn ? "border-status-waiting" : "border-ink-20"}`}
      >
        <p className="flex items-center gap-2 font-bold text-ink">
          <span aria-hidden="true" className={`h-3 w-3 rounded-full ${turn.dot}`} />
          {turn.label}
        </p>
        <p className="mt-0.5 text-sm text-ink-80">{turn.hint}</p>

        {(actions.canConfirm || actions.canReopen) && (
          <div className="mt-3 flex flex-wrap gap-2">
            {actions.canConfirm && (
              <Button disabled={busy} onClick={() => void run(() => ticketsApi.close(ticket.id))}>
                Oui, c'est résolu
              </Button>
            )}
            <Button variant="secondary" disabled={busy} onClick={() => void run(() => ticketsApi.reopen(ticket.id))}>
              {ticket.status === "closed" ? "Rouvrir la demande" : "Non, ce n'est pas résolu"}
            </Button>
          </div>
        )}
        {actions.reopenExpired && (
          <p className="mt-2 text-sm text-ink-80">
            Elle est clôturée depuis plus de 7 jours.{" "}
            <Link to="/tickets/new" className="font-bold text-brand-700 underline underline-offset-4">
              Créer une nouvelle demande
            </Link>
          </p>
        )}
      </section>

      {error && (
        <div className="mt-4">
          <ErrorNotice>{error}</ErrorNotice>
        </div>
      )}

      <section aria-labelledby="description-title" className="mt-8">
        <h2 id="description-title" className="text-xl font-semibold">
          Votre demande
        </h2>
        <p className="mt-2 whitespace-pre-wrap break-words text-ink">{ticket.description}</p>
        {ticket.created_by_ai && (
          <p className="mt-2 text-sm text-ink-60">
            Cette demande a été créée par l'assistant
            {ticket.conversation_id && (
              <>
                {" "}
                à partir de{" "}
                <Link to={`/chat/${ticket.conversation_id}`} className="font-bold text-brand-700 underline underline-offset-4">
                  votre conversation
                </Link>
              </>
            )}
            .
          </p>
        )}
      </section>

      {ticket.resolution_note && (
        <section aria-labelledby="resolution-title" className="mt-6 border-l-4 border-status-resolved bg-white px-4 py-3">
          <h2 id="resolution-title" className="font-bold">
            Réponse de l'équipe
          </h2>
          <p className="mt-1 whitespace-pre-wrap break-words text-ink">{ticket.resolution_note}</p>
        </section>
      )}

      <CustomerThread key={ticket.id} ticket={ticket} canReply={actions.canReply} onPosted={onPosted} />
    </div>
  );
}
