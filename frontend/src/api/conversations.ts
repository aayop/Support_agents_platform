import { request } from "./client";

export type ConversationStatus = "active" | "escalated" | "closed" | "archived";
export type SenderType = "customer" | "ai" | "agent" | "system";

export interface Conversation {
  id: string;
  customer_id: string;
  customer_name: string | null;
  status: ConversationStatus;
  title: string | null;
  assigned_agent_id: string | null;
  escalation_reason: string | null;
  escalated_at: string | null;
  created_at: string;
  updated_at: string;
}

export interface Source {
  title?: string;
  page?: number | null;
  score?: number;
}

export interface ChatAction {
  tool?: string;
  reference?: string;
  [key: string]: unknown;
}

export interface Message {
  id: number;
  conversation_id: string;
  sender_type: SenderType;
  content: string;
  sources: Source[];
  confidence: string | null;
  actions: ChatAction[];
  /** Identifiant de la trace de l'agent : permet de donner un avis sur la réponse. */
  interaction_id?: string | null;
  created_at: string;
}

export interface ConversationDetail extends Conversation {
  messages: Message[];
  total_messages: number;
  page: number;
  page_size: number;
  /** Vrai quand la conversation dépasse une page : seuls les messages les plus récents sont chargés. */
  truncated: boolean;
  /** Dossier d'escalade : rempli pour le personnel, null pour les clients. */
  dossier: {
    reason: string;
    priority_suggested: string;
    summary: string;
    customer: { id: string; name: string | null; language: string | null };
    analysis: { category: string; intent: string; sentiment: number; urgency: string; source: string } | null;
    rag_results: { title: string; page: number | null; score: number }[];
    actions: { tool: string; reference?: string }[];
    recent_messages: { sender: string; content: string }[];
    created_at: string;
  } | null;
}

export interface ConversationList {
  items: Conversation[];
  total: number;
  page: number;
  page_size: number;
}

export interface SendResult {
  user_message: Message;
  ai_message: Message | null;
  conversation_status: ConversationStatus;
}

const PAGE_SIZE = 200;

export const conversationsApi = {
  list: () => request<ConversationList>("/api/v1/conversations?page_size=100"),

  create: (title?: string) => request<Conversation>("/api/v1/conversations", { method: "POST", body: title ? { title } : {} }),

  async get(id: string): Promise<ConversationDetail> {
    const first = await request<Omit<ConversationDetail, "truncated">>(`/api/v1/conversations/${id}?page_size=${PAGE_SIZE}`);
    if (first.total_messages <= PAGE_SIZE) return { ...first, truncated: false };
    // Longue conversation : on affiche la dernière page, la plus récente.
    const lastPage = Math.ceil(first.total_messages / PAGE_SIZE);
    const last = await request<Omit<ConversationDetail, "truncated">>(
      `/api/v1/conversations/${id}?page_size=${PAGE_SIZE}&page=${lastPage}`,
    );
    return { ...last, truncated: true };
  },

  /** `clientMessageId` rend l'envoi idempotent : renvoyer la même clé ne crée jamais de doublon. */
  send: (id: string, content: string, clientMessageId: string) =>
    request<SendResult>(`/api/v1/conversations/${id}/messages`, {
      method: "POST",
      body: { content, client_message_id: clientMessageId },
    }),

  escalate: (id: string) =>
    request<Conversation>(`/api/v1/conversations/${id}/escalate`, { method: "POST", body: { reason: "customer_request" } }),

  /** Pouce haut (1) ou bas (-1) sur une réponse de l'assistant. Renvoyer un avis différent remplace le précédent. */
  feedback: (interactionId: string, rating: 1 | -1) =>
    request<{ interaction_id: string; rating: number; comment: string | null }>(
      `/api/v1/ai/interactions/${interactionId}/feedback`,
      { method: "POST", body: { rating } },
    ),

  archive: (id: string) => request<Conversation>(`/api/v1/conversations/${id}/archive`, { method: "POST" }),
};

/** API réservée au personnel (agents et admins) pour la gestion des escalades. */
export const staffConversationsApi = {
  /** Liste les conversations escaladées, triées FIFO (non assignées d'abord). */
  listEscalated: () =>
    request<ConversationList>(
      "/api/v1/conversations?status=escalated&page_size=100",
    ),

  /** Prend le contrôle d'une conversation escaladée (agent uniquement). */
  takeover: (id: string) =>
    request<Conversation>(`/api/v1/conversations/${id}/takeover`, {
      method: "POST",
    }),

  /** Rend la conversation à l'assistant (agent en contrôle ou admin). */
  release: (id: string) =>
    request<Conversation>(`/api/v1/conversations/${id}/release`, {
      method: "POST",
    }),
};
