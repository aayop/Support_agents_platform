import { useState, type FormEvent } from "react";
import { ticketsApi, type TicketComment, type TicketDetail } from "../../../api/tickets";
import { describeError } from "../../../lib/errors";
import { formatRelative } from "../../../lib/format";
import { AUTHOR_LABELS } from "../../../lib/tickets";
import { Button } from "../../Button";
import { ErrorNotice } from "../../Notice";

const MAX_LENGTH = 5000;

function CommentItem({ comment }: { comment: TicketComment }) {
  const internal = comment.is_internal;
  const author = AUTHOR_LABELS[comment.author_role] ?? comment.author_role;
  const dot = internal ? "bg-status-internal" : comment.author_role === "customer" ? "bg-status-waiting" : "bg-status-progress";
  return (
    <li className={`border-l-4 py-2 pl-4 ${internal ? "border-status-internal bg-white" : "border-ink-10"}`}>
      <p className="flex flex-wrap items-center gap-x-2 text-sm text-ink-60">
        <span className="inline-flex items-center gap-1.5 font-bold text-ink">
          <span aria-hidden="true" className={`h-2.5 w-2.5 rounded-full ${dot}`} />
          {author}
        </span>
        {internal && <span className="font-bold text-status-internal">Note interne : invisible du client</span>}
        <time dateTime={comment.created_at}>{formatRelative(comment.created_at)}</time>
      </p>
      <p className="mt-1 whitespace-pre-wrap break-words text-ink">{comment.content}</p>
    </li>
  );
}

interface Props {
  ticket: TicketDetail;
  onPosted: (comment: TicketComment) => void;
}

export function CommentSection({ ticket, onPosted }: Props) {
  const [mode, setMode] = useState<"reply" | "note">("reply");
  const [text, setText] = useState("");
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const closed = ticket.status === "closed";
  const canSend = !pending && text.trim().length > 0;

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (!canSend) return;
    setPending(true);
    setError(null);
    try {
      const comment = await ticketsApi.comment(ticket.id, text.trim(), mode === "note");
      onPosted(comment);
      setText("");
      setMode("reply");
    } catch (err) {
      setError(describeError(err).message);
    } finally {
      setPending(false);
    }
  }

  return (
    <section aria-labelledby="comments-title" className="mt-8">
      <h2 id="comments-title" className="text-xl font-semibold">
        Échanges
      </h2>
      {ticket.comments.length === 0 ? (
        <p className="mt-3 border-l-4 border-ink-20 pl-4 text-ink-80">Aucun échange pour l'instant.</p>
      ) : (
        <ul className="mt-3 space-y-3">
          {ticket.comments.map((c) => (
            <CommentItem key={c.id} comment={c} />
          ))}
        </ul>
      )}

      {closed ? (
        <p className="mt-4 border-l-4 border-status-closed pl-4 text-ink-80">Ce ticket est clos : rouvrez-le pour ajouter un message.</p>
      ) : (
        <form onSubmit={submit} className="mt-4 border-t border-ink-10 pt-4">
          <fieldset>
            <legend className="mb-2 text-sm font-bold text-ink">Type de message</legend>
            <div className="flex flex-wrap gap-x-6 gap-y-2">
              <label className="inline-flex items-center gap-2">
                <input type="radio" name="comment-mode" checked={mode === "reply"} onChange={() => setMode("reply")} />
                Réponse au client
              </label>
              <label className="inline-flex items-center gap-2">
                <input type="radio" name="comment-mode" checked={mode === "note"} onChange={() => setMode("note")} />
                Note interne (invisible du client)
              </label>
            </div>
          </fieldset>
          <label htmlFor="comment-text" className="sr-only">
            Votre message
          </label>
          <textarea
            id="comment-text"
            rows={3}
            maxLength={MAX_LENGTH}
            value={text}
            onChange={(e) => setText(e.target.value)}
            placeholder={mode === "note" ? "Information pour l'équipe uniquement…" : "Votre réponse sera visible par le client…"}
            className={`mt-3 w-full resize-y rounded-control border bg-white px-3 py-2.5 text-ink placeholder:text-ink-40 ${
              mode === "note" ? "border-status-internal" : "border-ink-20 hover:border-ink-40"
            }`}
          />
          {error && (
            <div className="mt-2">
              <ErrorNotice>{error}</ErrorNotice>
            </div>
          )}
          <div className="mt-3 flex items-center justify-between gap-3">
            <p className="text-sm text-ink-60">
              {mode === "note" ? "Seuls les agents et administrateurs verront cette note." : "Le client verra ce message."}
            </p>
            <Button type="submit" disabled={!canSend}>
              {pending ? "Envoi…" : mode === "note" ? "Ajouter la note" : "Envoyer au client"}
            </Button>
          </div>
        </form>
      )}
    </section>
  );
}
