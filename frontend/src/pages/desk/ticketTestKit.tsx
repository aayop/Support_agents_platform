import { QueryClientProvider } from "@tanstack/react-query";
import { render } from "@testing-library/react";
import { createMemoryRouter, RouterProvider } from "react-router-dom";
import { session } from "../../api/client";
import type { TicketDetail } from "../../api/tickets";
import App from "../../App";
import { AuthProvider } from "../../auth/AuthContext";
import { createQueryClient } from "../../queryClient";
import { json, mockApi, tokens } from "../../test/helpers";
import type { User } from "../../api/types";

/** Outils partagés par les tests des écrans tickets du personnel. */
export const REFRESH = "POST /api/v1/auth/refresh";
export const CATEGORIES = [
  { id: 1, name: "Technical Issue", department: "Support technique" },
  { id: 3, name: "Billing", department: "Facturation" },
];
export const AGENTS = [
  { id: "a-1", name: "agent1@example.com", department: "Support technique", active_tickets: 2, max_load: 10 },
  { id: "a-2", name: "agent2@example.com", department: "Support technique", active_tickets: 10, max_load: 10 },
];

export function at(minutes: number): string {
  return new Date(Date.now() + minutes * 60_000).toISOString();
}

export function makeTicket(overrides: Partial<TicketDetail> = {}): TicketDetail {
  return {
    id: "t1",
    reference: "TCK-2026-000001",
    subject: "Imprimante en panne",
    description: "Elle ne démarre plus depuis hier.",
    status: "open",
    priority: "medium",
    category: CATEGORIES[0],
    customer_id: "c-1",
    customer_name: "Sara Benali",
    assigned_agent_id: null,
    assigned_agent_name: null,
    conversation_id: null,
    created_by_ai: false,
    resolution_note: null,
    sla: { first_response_due_at: at(60), resolution_due_at: at(600), first_response_at: null, state: "ok" },
    created_at: at(-30),
    updated_at: at(-30),
    resolved_at: null,
    closed_at: null,
    comments: [],
    history: [],
    ...overrides,
  };
}

export function listOf(items: TicketDetail[], total = items.length) {
  return () => json(200, { items, total, page: 1, page_size: 20 });
}

export function renderDesk(route: string) {
  const client = createQueryClient();
  client.setDefaultOptions({ queries: { retry: false } });
  const router = createMemoryRouter([{ path: "*", element: <App /> }], { initialEntries: [route] });
  render(
    <QueryClientProvider client={client}>
      <AuthProvider>
        <RouterProvider router={router} />
      </AuthProvider>
    </QueryClientProvider>,
  );
  return router;
}

export function apiAs(user: User, handlers: Parameters<typeof mockApi>[0]) {
  session.setTokens("stale", "refresh-0");
  return mockApi({
    [REFRESH]: () => json(200, tokens(user, "2")),
    "GET /api/v1/ticket-categories": () => json(200, CATEGORIES),
    "GET /api/v1/support-agents": () => json(200, AGENTS),
    ...handlers,
  });
}

export function params(url: string): URLSearchParams {
  return new URL(url, "http://localhost").searchParams;
}
