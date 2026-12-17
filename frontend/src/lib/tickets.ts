import type { Priority, SlaState, Ticket, TicketCategory, TicketStatus } from "../api/tickets";
import type { Role } from "../api/types";
import { parseApiDate } from "./format";

/** Un état = un point de couleur ET un libellé. */
export const STATUS_VIEW: Record<TicketStatus, { label: string; dot: string }> = {
  open: { label: "Ouvert", dot: "bg-status-open" },
  in_progress: { label: "En cours", dot: "bg-status-progress" },
  pending_customer: { label: "En attente du client", dot: "bg-status-waiting" },
  pending_internal: { label: "En attente interne", dot: "bg-status-internal" },
  resolved: { label: "Résolu", dot: "bg-status-resolved" },
  closed: { label: "Clos", dot: "bg-status-closed" },
};

/** La priorité n'emprunte pas les couleurs des statuts : seule « Critique » est rouge. */
export const PRIORITY_VIEW: Record<Priority, { label: string; dot: string }> = {
  low: { label: "Basse", dot: "bg-ink-40" },
  medium: { label: "Moyenne", dot: "bg-ink-60" },
  high: { label: "Haute", dot: "bg-ink" },
  critical: { label: "Critique", dot: "bg-status-critical" },
};

export const STATUSES = Object.keys(STATUS_VIEW) as TicketStatus[];
export const PRIORITIES = Object.keys(PRIORITY_VIEW) as Priority[];

const CATEGORY_LABELS: Record<string, string> = {
  "Technical Issue": "Problème technique",
  "Account Problem": "Problème de compte",
  Billing: "Facturation",
  "Order and Delivery": "Commande et livraison",
  "Product Information": "Information produit",
  Complaint: "Réclamation",
  "Refund Request": "Demande de remboursement",
  Other: "Autre",
};

export function categoryLabel(category: Pick<TicketCategory, "name">): string {
  return CATEGORY_LABELS[category.name] ?? category.name;
}

// ---------------------------------------------------------------- à qui le tour

export type Turn = "agent" | "customer" | "team" | "none";

export interface TurnView {
  turn: Turn;
  label: string;
  hint: string;
  dot: string;
}

/** « Un état dit à qui est le tour » : déduit du statut, jamais saisi à la main. */
export function turnOf(ticket: Pick<Ticket, "status" | "assigned_agent_id">): TurnView {
  switch (ticket.status) {
    case "open":
      return ticket.assigned_agent_id
        ? { turn: "agent", label: "Au tour de l'agent", hint: "Le ticket est assigné mais pas encore commencé.", dot: "bg-status-progress" }
        : { turn: "team", label: "Au tour de l'équipe", hint: "Personne n'est assigné : un agent doit le prendre en charge.", dot: "bg-status-internal" };
    case "in_progress":
      return { turn: "agent", label: "Au tour de l'agent", hint: "L'agent assigné traite la demande.", dot: "bg-status-progress" };
    case "pending_customer":
      return { turn: "customer", label: "Au tour du client", hint: "On attend une réponse du client (relance à 5 jours, clôture à 10 jours).", dot: "bg-status-waiting" };
    case "pending_internal":
      return { turn: "team", label: "Au tour de l'équipe", hint: "On attend une information ou une décision en interne.", dot: "bg-status-internal" };
    case "resolved":
      return { turn: "customer", label: "Au tour du client", hint: "Le client confirme ou rouvre ; sans réponse, clôture automatique sous 3 jours.", dot: "bg-status-waiting" };
    case "closed":
      return { turn: "none", label: "Terminé", hint: "Réouverture possible pendant 7 jours.", dot: "bg-status-closed" };
  }
}

// ---------------------------------------------------------------- transitions

export type ActionKind = "patch" | "resolve" | "close" | "reopen";

export interface StatusAction {
  target: TicketStatus;
  label: string;
  kind: ActionKind;
  needsNote: boolean;
  /** Raison pour laquelle l'action est affichée mais indisponible. */
  blocked?: string;
}

const REOPEN_WINDOW_MS = 7 * 24 * 3600 * 1000;

/** Reflet de la matrice du serveur (tickets/rules.py), pour n'afficher que des actions possibles.
 *  Le serveur reste seul juge : il refuse toute transition interdite (409). */
const TRANSITIONS: Record<TicketStatus, { target: TicketStatus; label: string; admin?: boolean }[]> = {
  open: [
    { target: "in_progress", label: "Commencer le traitement" },
    { target: "pending_internal", label: "Mettre en attente interne" },
    { target: "closed", label: "Clore le ticket", admin: true },
  ],
  in_progress: [
    { target: "pending_customer", label: "Attendre le client" },
    { target: "pending_internal", label: "Mettre en attente interne" },
    { target: "resolved", label: "Marquer comme résolu" },
  ],
  pending_customer: [
    { target: "in_progress", label: "Reprendre le traitement" },
    { target: "resolved", label: "Marquer comme résolu" },
    { target: "closed", label: "Clore le ticket", admin: true },
  ],
  pending_internal: [
    { target: "in_progress", label: "Reprendre le traitement" },
    { target: "resolved", label: "Marquer comme résolu" },
  ],
  resolved: [
    { target: "closed", label: "Clore le ticket" },
    { target: "in_progress", label: "Rouvrir le ticket" },
  ],
  closed: [{ target: "in_progress", label: "Rouvrir le ticket" }],
};

export function availableActions(
  ticket: Pick<Ticket, "status" | "assigned_agent_id" | "closed_at">,
  role: Role,
  now: Date = new Date(),
): StatusAction[] {
  if (role === "customer") return [];
  const actions: StatusAction[] = [];
  for (const t of TRANSITIONS[ticket.status]) {
    if (t.admin && role !== "admin") continue;
    const reopening = t.target === "in_progress" && (ticket.status === "resolved" || ticket.status === "closed");
    const kind: ActionKind = t.target === "resolved" ? "resolve" : t.target === "closed" ? "close" : reopening ? "reopen" : "patch";
    const action: StatusAction = { target: t.target, label: t.label, kind, needsNote: t.target === "resolved" };
    if (t.target === "in_progress" && ticket.assigned_agent_id === null && role === "admin") {
      action.blocked = "Assignez d'abord un agent.";
    }
    if (ticket.status === "closed" && t.target === "in_progress") {
      const closedAt = ticket.closed_at ? parseApiDate(ticket.closed_at).getTime() : 0;
      if (now.getTime() - closedAt > REOPEN_WINDOW_MS) action.blocked = "Le délai de réouverture de 7 jours est dépassé.";
    }
    actions.push(action);
  }
  return actions;
}

// ---------------------------------------------------------------- SLA

export const SLA_VIEW: Record<SlaState, { label: string; dot: string }> = {
  ok: { label: "Dans les délais", dot: "bg-status-resolved" },
  at_risk: { label: "SLA à risque", dot: "bg-status-waiting" },
  breached: { label: "SLA dépassé", dot: "bg-status-critical" },
  met: { label: "SLA respecté", dot: "bg-status-resolved" },
};

function duration(ms: number): string {
  const minutes = Math.max(1, Math.round(ms / 60000));
  if (minutes < 60) return `${minutes} min`;
  const hours = Math.round(minutes / 60);
  if (hours < 48) return `${hours} h`;
  return `${Math.round(hours / 24)} j`;
}

/** « dans 3 h » ou « dépassée de 2 h ». */
export function formatDue(value: string | null, now: Date = new Date()): string | null {
  if (!value) return null;
  const diff = parseApiDate(value).getTime() - now.getTime();
  return diff >= 0 ? `dans ${duration(diff)}` : `dépassée de ${duration(-diff)}`;
}

// ---------------------------------------------------------------- historique

export const ACTOR_LABELS: Record<string, string> = {
  customer: "Client",
  agent: "Agent",
  ai: "Assistant",
  system: "Système",
};

export const AUTHOR_LABELS: Record<string, string> = {
  customer: "Client",
  support_agent: "Conseiller",
  admin: "Administrateur",
};

// ---------------------------------------------------------------- vue client

/** Vocabulaire côté client : aucune notion interne (attente interne, SLA, priorité). */
export const CUSTOMER_STATUS_VIEW: Record<TicketStatus, { label: string; dot: string }> = {
  open: { label: "Reçue", dot: "bg-status-open" },
  in_progress: { label: "En cours de traitement", dot: "bg-status-progress" },
  pending_internal: { label: "En cours de traitement", dot: "bg-status-progress" },
  pending_customer: { label: "Réponse attendue de votre part", dot: "bg-status-waiting" },
  resolved: { label: "Résolue", dot: "bg-status-resolved" },
  closed: { label: "Clôturée", dot: "bg-status-closed" },
};

export interface CustomerTurnView {
  label: string;
  hint: string;
  dot: string;
  /** Vrai quand c'est au client d'agir. */
  yourTurn: boolean;
}

export function customerTurnOf(status: TicketStatus): CustomerTurnView {
  switch (status) {
    case "open":
      return { label: "Demande reçue", hint: "Un conseiller va la prendre en charge. Vous pouvez ajouter des informations ci-dessous.", dot: "bg-status-open", yourTurn: false };
    case "in_progress":
    case "pending_internal":
      return { label: "En cours de traitement", hint: "Un conseiller s'en occupe. Sa réponse apparaîtra ici.", dot: "bg-status-progress", yourTurn: false };
    case "pending_customer":
      return { label: "À vous de répondre", hint: "Un conseiller attend votre réponse pour continuer.", dot: "bg-status-waiting", yourTurn: true };
    case "resolved":
      return { label: "À vous de confirmer", hint: "Dites-nous si c'est bien résolu. Sans réponse de votre part, la demande sera clôturée automatiquement sous 3 jours.", dot: "bg-status-waiting", yourTurn: true };
    case "closed":
      return { label: "Demande clôturée", hint: "Cette demande est terminée.", dot: "bg-status-closed", yourTurn: false };
  }
}

export interface CustomerActions {
  /** Ajouter une information ou répondre. */
  canReply: boolean;
  /** Confirmer qu'une demande résolue est bien réglée. */
  canConfirm: boolean;
  /** Dire que ce n'est pas résolu, ou rouvrir une demande clôturée récemment. */
  canReopen: boolean;
  /** Clôturée depuis plus de 7 jours : il faut créer une nouvelle demande. */
  reopenExpired: boolean;
}

/** Ce qu'un client peut faire. Le serveur reste seul juge (matrice de transitions, fenêtre de 7 jours). */
export function customerActions(ticket: Pick<Ticket, "status" | "closed_at">, now: Date = new Date()): CustomerActions {
  const none: CustomerActions = { canReply: false, canConfirm: false, canReopen: false, reopenExpired: false };
  switch (ticket.status) {
    case "resolved":
      return { ...none, canConfirm: true, canReopen: true };
    case "closed": {
      const closedAt = ticket.closed_at ? parseApiDate(ticket.closed_at).getTime() : 0;
      const expired = now.getTime() - closedAt > REOPEN_WINDOW_MS;
      return { ...none, canReopen: !expired, reopenExpired: expired };
    }
    default:
      return { ...none, canReply: true };
  }
}
