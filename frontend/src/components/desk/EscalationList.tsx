import { Link } from "react-router-dom";
import type { Conversation } from "../../api/conversations";
import { formatRelative } from "../../lib/format";

const REASON_LABELS: Record<string, string> = {
  customer_request: "Demande du client",
  low_confidence: "Confiance faible",
  complex_request: "Demande complexe",
  unhappy_customer: "Client mécontent",
  critical_issue: "Problème critique",
  sensitive_request: "Demande sensible",
  repeated_failures: "Échecs répétés",
};

function reasonLabel(reason: string | null): string {
  return reason ? REASON_LABELS[reason] ?? reason : "Non précisée";
}

function statusLabel(
  c: Conversation,
  agentId: string | null,
): { text: string; dot: string } {
  if (c.assigned_agent_id === agentId && agentId !== null) {
    return { text: "Pris par moi", dot: "bg-status-open" };
  }
  if (c.assigned_agent_id !== null) {
    return { text: "Pris par un autre agent", dot: "bg-status-closed" };
  }
  return { text: "En attente", dot: "bg-status-waiting" };
}

/** Ordre : non assignées d'abord (FIFO), puis les miennes. */
function sortConversations(
  conversations: Conversation[],
  agentId: string | null,
): Conversation[] {
  return [...conversations].sort((a, b) => {
    const aMine = a.assigned_agent_id === agentId && agentId !== null;
    const bMine = b.assigned_agent_id === agentId && agentId !== null;
    if (aMine !== bMine) return aMine ? 1 : -1;
    return (
      new Date(a.escalated_at ?? a.created_at).getTime() -
      new Date(b.escalated_at ?? b.created_at).getTime()
    );
  });
}

interface Props {
  conversations: Conversation[];
  activeId?: string;
  agentId: string | null;
  onSelect: (id: string) => void;
}

export function EscalationList({
  conversations,
  activeId,
  agentId,
  onSelect,
}: Props) {
  const sorted = sortConversations(conversations, agentId);
  const waitingCount = conversations.filter((c) => c.assigned_agent_id === null)
    .length;

  if (sorted.length === 0) {
    return (
      <p className="border-l-4 border-ink-20 pl-4 text-ink-80">
        Aucune conversation en attente.
      </p>
    );
  }

  return (
    <div className="flex-1 overflow-y-auto px-1 space-y-1" aria-label="Conversations escaladées">
      <ul role="list">
        {sorted.map((c) => {
          const active = c.id === activeId;
          const status = statusLabel(c, agentId);
          return (
            <li key={c.id}>
              <Link
                to={`/desk/escalations/${c.id}`}
                aria-current={active ? "page" : undefined}
                onClick={() => void onSelect(c.id)}
                className={`block rounded-control border-l-4 py-2.5 pl-3 pr-3 motion-safe:transition-colors ${
                  active
                    ? "border-brand-600 bg-white"
                    : "border-transparent hover:bg-ink-5"
                }`}
              >
                <span className="block truncate font-medium">
                  {c.customer_name ?? "Client inconnu"}
                </span>
                <span className="block truncate text-sm text-ink-60">
                  {c.title ?? "Sans titre"}
                </span>
                <span className="mt-0.5 flex flex-wrap items-center gap-x-3 text-xs text-ink-60">
                  <span>{formatRelative(c.escalated_at ?? c.created_at)}</span>
                  <span
                    className={`flex items-center gap-1.5`}
                    aria-label={status.text}
                  >
                    <span
                      aria-hidden="true"
                      className={`h-2 w-2 rounded-full ${status.dot}`}
                    />
                    {status.text}
                  </span>
                  <span className="text-ink-40">{reasonLabel(c.escalation_reason)}</span>
                </span>
              </Link>
            </li>
          );
        })}
      </ul>
      <p className="mt-3 text-xs text-ink-60 text-center">
        {waitingCount} conversation{waitingCount > 1 ? "s" : ""} en attente
      </p>
    </div>
  );
}