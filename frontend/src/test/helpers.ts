import { vi } from "vitest";
import type { Role, TokenResponse, User } from "../api/types";

export function json(status: number, body?: unknown): Response {
  return new Response(body === undefined ? null : JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

export function apiError(status: number, code: string, message = "Erreur") {
  return json(status, { error: { code, message, correlation_id: "abc123" } });
}

export function makeUser(role: Role = "customer", overrides: Partial<User> = {}): User {
  return {
    id: "u-1",
    email: `${role}@example.com`,
    role,
    full_name: role === "customer" ? "Sara Benali" : null,
    language: "fr",
    agent_id: null,
    ...overrides,
  };
}

export function tokens(user: User, suffix = "1"): TokenResponse {
  return {
    access_token: `access-${suffix}`,
    refresh_token: `refresh-${suffix}`,
    token_type: "bearer",
    expires_in: 900,
    user,
  };
}

export type Handler = (url: string, init: RequestInit) => Response | Promise<Response>;

/** Remplace fetch par un routeur de test : handlers[`METHOD /chemin`]. Renvoie le mock pour vÃ©rifier les appels. */
export function mockApi(handlers: Record<string, Handler>) {
  const mock = vi.fn(async (input: RequestInfo | URL, init: RequestInit = {}) => {
    const url = String(input);
    const method = init.method ?? "GET";
    const handler = handlers[`${method} ${url}`] ?? handlers[`${method} ${url.split("?")[0]}`];
    const key = `${method} ${url}`;
    if (!handler) throw new Error(`Appel non prÃ©vu : ${key}`);
    return handler(url, init);
  });
  vi.stubGlobal("fetch", mock);
  return mock;
}

export function callsTo(mock: ReturnType<typeof mockApi>, key: string) {
  return mock.mock.calls.filter(([url, init]) => {
    const method = (init as RequestInit | undefined)?.method ?? "GET";
    return `${method} ${String(url)}` === key || `${method} ${String(url).split("?")[0]}` === key;
  });
}
