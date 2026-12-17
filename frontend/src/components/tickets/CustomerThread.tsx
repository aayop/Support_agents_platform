import { useState, type FormEvent } from "react";
import { ticketsApi, type TicketComment, type TicketDetail } from "../../api/tickets";
import { describeError } from "../../lib/errors";
import { formatRelative } from "../../lib/format";
import { Button } from "../Button";
import { ErrorNotice } from "../Notice";

function Message({ comment }: { comment: TicketComment }) {
  const mine = comment.author_role === "customer";
  return (
    <li className={`border-l-4 py-2 pl-4 ${mine ? "border-ink-20" : "border-status-progress bg-white"}`}>
      <p className="flex flex-wrap items-center gap-x-2 text-sm text-ink-60">
        <span className="inline-flex items-center gap-1.5 font-bold text-ink">
          <span aria-hidden="true" className={`h-2.5 w-2.5 rounded-full ${mine ? "bg-ink-60" : "bg-status-progress"}`} />
          {mine ? "Vous" : "Équipe support"}
        </span>
        <time dateTime={comment.created_at}>{formatRelative(comment.created_at)}</time>
      </p>
      <p className="mt-1 whitespace-pre-wrap break-words text-ink">{comment.content}</p>
    </li>
  );
}

interface Props {
  ticket: TicketDetail;
  /** Autorise l'envoi d'un message (faux quand la demande est résolue ou clôturée). */
  canReply: boolean;
  onPosted: (comment: TicketComment) => void;
}

export function CustomerThread({ ticket, canReply, onPosted }: Props) {
  const [text, setText] = useState("");
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // Défense en profondeur : le serveur n'envoie jamais de note interne à un client, et on n'en affiche aucune.
  const messages = ticket.comments.filter((c) => !c.is_internal);
  const canSend = !pending && text.trim().length > 0;

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (!canSend) return;
    setPending(true);
    setError(null);
    try {
      onPosted(await ticketsApi.comment(ticket.id, text.trim(), false));
      setText("");
    } catch (err) {
      setError(describeError(err).message);
    } finally {
      setPending(false);
    }
  }

  return (
    <section aria-labelledby="thread-title" className="mt-8">
      <h2 id="thread-title" className="text-xl font-semibold">
        Échanges
      </h2>
      {messages.length === 0 ? (
        <p className="mt-3 border-l-4 border-ink-20 pl-4 text-ink-80">Aucun échange pour l'instant.</p>
      ) : (
        <ul className="mt-3 space-y-3">
          {messages.map((c) => (
            <Message key={c.id} comment={c} />
          ))}
        </ul>
      )}

      {canReply && (
        <form onSubmit={submit} className="mt-4 border-t border-ink-10 pt-4">
          <label htmlFor="customer-reply" className="mb-1.5 block font-bold text-ink">
            {ticket.status === "pending_customer" ? "Votre réponse" : "Ajouter une information"}
          </label>
          <textarea
            id="customer-reply"
            rows={4}
            maxLength={5000}
            value={text}
            onChange={(e) => setText(e.target.value)}
            className="w-full resize-y rounded-control border border-ink-20 bg-white px-3 py-2.5 text-ink hover:border-ink-40"
          />
          {error && (
            <div className="mt-2">
              <ErrorNotice>{error}</ErrorNotice>
            </div>
          )}
          <div className="mt-3 flex justify-end">
            <Button type="submit" disabled={!canSend}>
              {pending ? "Envoi…" : "Envoyer"}
            </Button>
          </div>
        </form>
      )}
    </section>
  );
}
