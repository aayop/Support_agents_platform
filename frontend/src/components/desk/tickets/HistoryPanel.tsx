import type { SupportAgent, TicketCategory, TicketHistoryEntry } from "../../../api/tickets";
import { formatRelative } from "../../../lib/format";
import { ACTOR_LABELS, categoryLabel, PRIORITY_VIEW, STATUS_VIEW } from "../../../lib/tickets";

interface Props {
  history: TicketHistoryEntry[];
  agents: SupportAgent[];
  categories: TicketCategory[];
}

export function describeChange(entry: TicketHistoryEntry, agents: SupportAgent[], categories: TicketCategory[]): string {
  const status = (v: string | null) => (v && v in STATUS_VIEW ? STATUS_VIEW[v as keyof typeof STATUS_VIEW].label : v ?? "—");
  const priority = (v: string | null) => (v && v in PRIORITY_VIEW ? PRIORITY_VIEW[v as keyof typeof PRIORITY_VIEW].label : v ?? "—");
  const agent = (v: string | null) => (v === null ? "personne" : agents.find((a) => a.id === v)?.name ?? "un agent");
  const category = (v: string | null) => {
    const found = categories.find((c) => String(c.id) === v);
    return found ? categoryLabel(found) : v ?? "—";
  };
  switch (entry.field) {
    case "created":
      return "Ticket créé";
    case "status":
      return `Statut : ${status(entry.old_value)} → ${status(entry.new_value)}`;
    case "priority":
      return `Priorité : ${priority(entry.old_value)} → ${priority(entry.new_value)}`;
    case "assigned_agent_id":
      return `Assignation : ${agent(entry.old_value)} → ${agent(entry.new_value)}`;
    case "category_id":
      return `Catégorie : ${category(entry.old_value)} → ${category(entry.new_value)}`;
    default:
      return `${entry.field} : ${entry.old_value ?? "—"} → ${entry.new_value ?? "—"}`;
  }
}

export function HistoryPanel({ history, agents, categories }: Props) {
  if (history.length === 0) return null;
  const newestFirst = [...history].sort((a, b) => b.id - a.id);
  return (
    <details className="mt-6 rounded-panel border border-ink-10 bg-white">
      <summary className="cursor-pointer px-4 py-3 font-bold text-ink">Historique ({history.length})</summary>
      <ul className="space-y-2 px-4 pb-4 text-sm">
        {newestFirst.map((entry) => (
          <li key={entry.id} className="text-ink">
            {describeChange(entry, agents, categories)}
            <span className="block text-ink-60">
              {ACTOR_LABELS[entry.actor_type] ?? entry.actor_type} · {formatRelative(entry.created_at)}
            </span>
          </li>
        ))}
      </ul>
    </details>
  );
}
