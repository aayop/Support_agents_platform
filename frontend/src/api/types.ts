export type Role = "customer" | "support_agent" | "admin";
export type Language = "fr" | "en" | "ar";
export type ConversationStatus = "active" | "escalated" | "closed" | "archived";
export type SenderType = "customer" | "ai" | "agent" | "system";

export interface User {
  id: string;
  email: string;
  role: Role;
  full_name: string | null;
  language: string | null;
  agent_id: string | null;
}

export interface TokenResponse {
  access_token: string;
  refresh_token: string;
  token_type: string;
  expires_in: number;
  user: User;
}

export interface RegisterPayload {
  full_name: string;
  email: string;
  password: string;
  language: Language;
}

export interface FieldIssue {
  field: string;
  message: string;
}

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
  interaction_id?: string | null;
  created_at: string;
}

export interface ConversationDetail extends Conversation {
  messages: Message[];
  total_messages: number;
  page: number;
  page_size: number;
  truncated: boolean;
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
