import { request } from "./client";
import type { RegisterPayload, TokenResponse, User } from "./types";

export const authApi = {
  login: (email: string, password: string) =>
    request<TokenResponse>("/api/v1/auth/login", { method: "POST", body: { email, password }, auth: false }),

  register: (payload: RegisterPayload) =>
    request<User>("/api/v1/auth/register", { method: "POST", body: payload, auth: false }),

  logout: (refreshToken: string) =>
    request<void>("/api/v1/auth/logout", { method: "POST", body: { refresh_token: refreshToken }, auth: false }),

  me: () => request<User>("/api/v1/auth/me"),
};
