import { request } from "./client";

export type TicketStatus = "open" | "in_progress" | "pending_customer" | "pending_internal" | "resolved" | "closed";
export type Priority = "low" | "medium" | "high" | "critical";
export type SlaState = "ok" | "at_risk" | "breached" | "met";
export type TicketSort = "newest" | "oldest" | "due";

export interface TicketCategory {
  id: number;
  name: string;
  department: string | null;
}

export interface Sla {
  first_response_due_at: string | null;
  resolution_due_at: string | null;
  first_response_at: string | null;
  state: SlaState;
}

export interface Ticket {
  id: string;
  reference: string;
  subject: string;
  description: string;
  status: TicketStatus;
  priority: Priority;
  category: TicketCategory;
  customer_id: string;
  customer_name: string | null;
  assigned_agent_id: string | null;
  assigned_agent_name: string | null;
  conversation_id: string | null;
  created_by_ai: boolean;
  resolution_note: string | null;
  sla: Sla;
  created_at: string;
  updated_at: string;
  resolved_at: string | null;
  closed_at: string | null;
}

export interface TicketComment {
  id: string;
  author_id: string;
  author_role: "customer" | "support_agent" | "admin";
  is_internal: boolean;
  content: string;
  created_at: string;
}

export interface TicketHistoryEntry {
  id: number;
  actor_type: "customer" | "agent" | "ai" | "system";
  changed_by: string | null;
  field: string;
  old_value: string | null;
  new_value: string | null;
  created_at: string;
}

export interface TicketDetail extends Ticket {
  comments: TicketComment[];
  /** Réservé au personnel : vide pour un client. */
  history: TicketHistoryEntry[];
}

export interface TicketList {
  items: Ticket[];
  total: number;
  page: number;
  page_size: number;
}

export interface SupportAgent {
  id: string;
  /** Adresse email : les agents n'ont pas encore de nom d'affichage. */
  name: string;
  department: string;
  active_tickets: number;
  max_load: number;
}

export interface TicketFilters {
  status?: TicketStatus;
  priority?: Priority;
  category_id?: number;
  agent_id?: string;
  unassigned?: boolean;
  sort?: TicketSort;
  q?: string;
  page?: number;
  page_size?: number;
}

function queryString(filters: TicketFilters): string {
  const params = new URLSearchParams();
  for (const [key, value] of Object.entries(filters)) {
    if (value === undefined || value === "" || value === false) continue;
    params.set(key, String(value));
  }
  const text = params.toString();
  return text ? `?${text}` : "";
}

const base = "/api/v1/tickets";

export const ticketsApi = {
  list: (filters: TicketFilters) => request<TicketList>(`${base}${queryString(filters)}`),

  create: (body: { subject: string; description: string; category_id: number; allow_duplicate?: boolean }) =>
    request<TicketDetail>(base, { method: "POST", body }),

  get: (id: string) => request<TicketDetail>(`${base}/${id}`),

  patch: (id: string, body: { status?: TicketStatus; priority?: Priority; category_id?: number }) =>
    request<TicketDetail>(`${base}/${id}`, { method: "PATCH", body }),

  /** `agentId` à null : l'agent connecté s'assigne le ticket (un admin doit toujours choisir un agent). */
  assign: (id: string, agentId: string | null) =>
    request<TicketDetail>(`${base}/${id}/assign`, { method: "POST", body: { agent_id: agentId } }),

  comment: (id: string, content: string, isInternal: boolean) =>
    request<TicketComment>(`${base}/${id}/comments`, { method: "POST", body: { content, is_internal: isInternal } }),

  resolve: (id: string, resolutionNote: string) =>
    request<TicketDetail>(`${base}/${id}/resolve`, { method: "POST", body: { resolution_note: resolutionNote } }),

  close: (id: string) => request<TicketDetail>(`${base}/${id}/close`, { method: "POST" }),

  reopen: (id: string) => request<TicketDetail>(`${base}/${id}/reopen`, { method: "POST" }),

  categories: () => request<TicketCategory[]>("/api/v1/ticket-categories"),

  agents: () => request<SupportAgent[]>("/api/v1/support-agents"),
};
