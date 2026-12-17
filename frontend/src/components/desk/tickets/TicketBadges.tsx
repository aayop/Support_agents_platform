import type { Priority, SlaState, Ticket, TicketStatus } from "../../../api/tickets";
import { PRIORITY_VIEW, SLA_VIEW, STATUS_VIEW, turnOf } from "../../../lib/tickets";
import { StatusBadge } from "../../StatusBadge";

/** Chaque pastille associe un point de couleur et un texte : la couleur seule ne dit jamais l'état. */
function Tag({ label, dot, title }: { label: string; dot: string; title?: string }) {
  return (
    <span className="inline-flex items-center gap-1.5 whitespace-nowrap" title={title}>
      <span aria-hidden="true" className={`h-2.5 w-2.5 rounded-full ${dot}`} />
      {label}
    </span>
  );
}

export function StatusPill({ status }: { status: TicketStatus }) {
  const view = STATUS_VIEW[status];
  return <StatusBadge label={view.label} dot={view.dot} />;
}

export function PriorityTag({ priority }: { priority: Priority }) {
  const view = PRIORITY_VIEW[priority];
  return <Tag label={`Priorité ${view.label.toLowerCase()}`} dot={view.dot} />;
}

export function SlaTag({ state }: { state: SlaState }) {
  const view = SLA_VIEW[state];
  return <Tag label={view.label} dot={view.dot} />;
}

export function TurnTag({ ticket }: { ticket: Pick<Ticket, "status" | "assigned_agent_id"> }) {
  const view = turnOf(ticket);
  return <Tag label={view.label} dot={view.dot} title={view.hint} />;
}
