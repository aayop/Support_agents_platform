export type Role = "customer" | "support_agent" | "admin";
export type Language = "fr" | "en" | "ar";

export interface User {
  id: string;
  email: string;
  role: Role;
  full_name: string | null;
  language: string | null;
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
