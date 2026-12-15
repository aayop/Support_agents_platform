import type { Message } from "../../api/conversations";
import { formatTime } from "../../lib/format";
import { FeedbackButtons } from "./FeedbackButtons";

function SourceChips({ message }: { message: Message }) {
  const tickets = message.actions.filter((a) => a.reference);
  if (!message.sources.length && !tickets.length) return null;
  return (
    <ul className="mt-3 flex flex-wrap gap-2 text-sm" aria-label="Sources et actions">
      {message.sources.map((source, index) => (
        <li key={`s-${index}`} className="rounded-control border border-white/40 px-2.5 py-1">
          {source.title ?? "Source"}
          {source.page != null ? `, p. ${source.page}` : ""}
        </li>
      ))}
      {tickets.map((action) => (
        <li key={action.reference} className="flex items-center gap-2 rounded-control bg-white px-2.5 py-1 font-bold text-ink">
          <span aria-hidden="true" className="h-2.5 w-2.5 rounded-full bg-status-open" />
          {action.reference}
        </li>
      ))}
    </ul>
  );
}

export function MessageBubble({ message, viewer = "customer" }: { message: Message; viewer?: "customer" | "staff" }) {
  if (message.sender_type === "system") {
    return (
      <li className="flex justify-center py-1">
        <p className="rounded-control border border-ink-10 bg-white px-3 py-1.5 text-center text-sm text-ink-60">{message.content}</p>
      </li>
    );
  }

  const isCustomer = message.sender_type === "customer";
  const isAgent = message.sender_type === "agent";
  const isAI = message.sender_type === "ai";

  // En mode staff : client à gauche ("Client"), assistant à gauche ("Assistant"), agent à droite ("Conseiller")
  const isMe = viewer === "staff" && isAgent;
  const style = isCustomer
    ? "ml-auto rounded-br-sm border border-ink-10 bg-white text-ink"
    : isMe
      ? "rounded-bl-sm bg-ink text-white ml-auto"
      : "rounded-bl-sm bg-brand-700 text-white";

  const label = isCustomer ? "Client" : isAI ? "Assistant" : "Conseiller";
  const labelIcon = isAgent ? "bg-status-internal" : isAI ? "bg-brand-700" : "bg-ink";

  return (
    <li className={`flex max-w-[88%] flex-col sm:max-w-[75%] ${isCustomer || isMe ? "ml-auto items-end" : "items-start"}`}>
      {!isCustomer && (
        <span className="mb-1 flex items-center gap-1.5 text-sm font-bold text-ink-80">
          <span aria-hidden="true" className={`h-2.5 w-2.5 rounded-full ${labelIcon}`} />
          {label}
        </span>
      )}
      <div className={`rounded-bubble px-4 py-3 ${style}`}>
        <p className="whitespace-pre-wrap break-words">{message.content}</p>
        {isAI && <SourceChips message={message} />}
        {isAI && message.confidence === "medium" && (
          <p className="mt-2 text-sm text-white/80">Réponse partielle : un conseiller peut vous aider à compléter.</p>
        )}
      </div>
      <div className="mt-1 flex items-center gap-3">
        <time dateTime={message.created_at} className="text-xs text-ink-60">
          {formatTime(message.created_at)}
        </time>
        {!viewer || viewer === "customer" ? (
          message.sender_type === "ai" && message.interaction_id && <FeedbackButtons interactionId={message.interaction_id} />
        ) : null}
      </div>
    </li>
  );
}
