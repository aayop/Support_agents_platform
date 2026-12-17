import { QueryClientProvider } from "@tanstack/react-query";
import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { createMemoryRouter, RouterProvider } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { session } from "../../api/client";
import type { Conversation, ConversationDetail, Message } from "../../api/conversations";
import App from "../../App";
import { AuthProvider } from "../../auth/AuthContext";
import { createQueryClient } from "../../queryClient";
import { apiError, callsTo, json, makeUser, mockApi, tokens } from "../../test/helpers";

const REFRESH = "POST /api/v1/auth/refresh";
const LIST = "GET /api/v1/conversations";
const AGENT = makeUser("support_agent", { id: "u-agent", agent_id: "a-1" });

function minutesAgo(n: number): string {
  return new Date(Date.now() - n * 60_000).toISOString();
}

function conv(id: string, overrides: Partial<Conversation> = {}): Conversation {
  return {
    id,
    customer_id: "c-1",
    customer_name: "Sara Benali",
    status: "escalated",
    title: `Demande ${id}`,
    assigned_agent_id: null,
    escalation_reason: "customer_request",
    escalated_at: minutesAgo(10),
    created_at: minutesAgo(60),
    updated_at: minutesAgo(10),
    ...overrides,
  };
}

function msg(id: number, sender: Message["sender_type"], content: string): Message {
  return {
    id,
    conversation_id: "c1",
    sender_type: sender,
    content,
    sources: [],
    confidence: null,
    actions: [],
    created_at: minutesAgo(5),
  };
}

function detail(c: Conversation, messages: Message[] = [msg(1, "customer", "Je veux parler à quelqu'un")]) {
  return {
    ...c,
    messages,
    total_messages: messages.length,
    page: 1,
    page_size: 200,
    dossier: {
      reason: "customer_request",
      priority_suggested: "medium",
      summary: "Le client demande un conseiller.",
      customer: { id: "c-1", name: "Sara Benali", language: "fr" },
      analysis: null,
      rag_results: [],
      actions: [],
      recent_messages: [{ sender: "customer", content: "Je veux parler à quelqu'un" }],
      created_at: minutesAgo(10),
    },
  } satisfies Omit<ConversationDetail, "truncated">;
}

const list = (items: Conversation[]) => () =>
  json(200, { items, total: items.length, page: 1, page_size: 100 });

function renderDesk(route = "/desk/escalations") {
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

function api(handlers: Parameters<typeof mockApi>[0], user = AGENT) {
  session.setTokens("stale", "refresh-0");
  return mockApi({ [REFRESH]: () => json(200, tokens(user, "2")), ...handlers });
}

beforeEach(() => {
  localStorage.clear();
  session.clear();
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe("liste des escalades", () => {
  it("compte les conversations en attente et les trie : plus anciennes d'abord, les miennes en dernier", async () => {
    api({
      [LIST]: list([
        conv("mine", { title: "Ma conversation", assigned_agent_id: "a-1", escalated_at: minutesAgo(90) }),
        conv("recent", { title: "Récente", escalated_at: minutesAgo(5) }),
        conv("old", { title: "Ancienne", escalated_at: minutesAgo(40) }),
      ]),
    });
    renderDesk();
    expect(await screen.findByRole("heading", { name: /Escalades \(2 en attente\)/ })).toBeInTheDocument();
    const links = screen.getAllByRole("link").filter((l) => l.getAttribute("href")?.startsWith("/desk/escalations/"));
    expect(links.map((l) => l.textContent)).toEqual([
      expect.stringContaining("Ancienne"),
      expect.stringContaining("Récente"),
      expect.stringContaining("Ma conversation"),
    ]);
    expect(within(links[2]).getByText("Pris par moi")).toBeInTheDocument();
    expect(within(links[0]).getByText("En attente")).toBeInTheDocument();
    expect(within(links[0]).getByText("Demande du client")).toBeInTheDocument();
  });

  it("affiche un état vide", async () => {
    api({ [LIST]: list([]) });
    renderDesk();
    expect(await screen.findByText(/Aucune conversation en attente/)).toBeInTheDocument();
    expect(screen.getByText(/Choisissez une conversation à gauche/)).toBeInTheDocument();
  });

  it("affiche l'erreur de chargement de la liste", async () => {
    api({ [LIST]: () => apiError(500, "INTERNAL_ERROR") });
    renderDesk();
    expect(await screen.findByRole("alert")).toBeInTheDocument();
  });

  it("ajoute une seule entrée d'historique quand on ouvre une conversation", async () => {
    const user = userEvent.setup();
    const c = conv("c1", { title: "Retard de livraison" });
    api({ [LIST]: list([c]), "GET /api/v1/conversations/c1": () => json(200, detail(c)) });
    const router = renderDesk();
    await user.click(await screen.findByRole("link", { name: /Retard de livraison/ }));
    await screen.findByRole("heading", { name: "Retard de livraison" });
    expect(router.state.location.pathname).toBe("/desk/escalations/c1");
    await router.navigate(-1);
    expect(router.state.location.pathname).toBe("/desk/escalations");
  });
});

describe("accès", () => {
  it("renvoie un client hors de l'écran des escalades", async () => {
    api({ "GET /api/v1/conversations": list([]) }, makeUser("customer"));
    renderDesk();
    await waitFor(() => expect(screen.queryByText(/Escalades/)).not.toBeInTheDocument());
    expect(screen.queryByText(/Choisissez une conversation à gauche/)).not.toBeInTheDocument();
  });
});

describe("fil d'une escalade", () => {
  const c = conv("c1", { title: "Retard de livraison" });

  it("montre le dossier, les messages et un champ de réponse bloqué tant que la conversation n'est pas prise", async () => {
    const user = userEvent.setup();
    api({ [LIST]: list([c]), "GET /api/v1/conversations/c1": () => json(200, detail(c)) });
    renderDesk("/desk/escalations/c1");
    expect(await screen.findByRole("heading", { name: "Retard de livraison" })).toBeInTheDocument();
    expect(screen.getByText("Je veux parler à quelqu'un", { selector: "p" })).toBeInTheDocument();
    expect(screen.getByText("Dossier de l'escalade")).toBeInTheDocument();
    expect(screen.getByLabelText("Votre message")).toBeDisabled();
    expect(screen.getByText("Prenez en charge la conversation pour répondre.")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Prendre en charge" })).toBeEnabled();
    expect(screen.queryByRole("button", { name: "Rendre à l'assistant" })).not.toBeInTheDocument();
    await user.click(screen.getByText("Dossier de l'escalade"));
    expect(screen.getByText("Le client demande un conseiller.")).toBeInTheDocument();
    expect(screen.getByText("Moyenne")).toBeInTheDocument();
    expect(screen.getAllByText("Demande du client").length).toBeGreaterThan(0);
    expect(screen.queryByText("customer_request")).not.toBeInTheDocument();
  });

  it("prend en charge la conversation puis autorise la réponse", async () => {
    const user = userEvent.setup();
    let taken = false;
    const mock = api({
      [LIST]: list([c]),
      "GET /api/v1/conversations/c1": () => json(200, detail({ ...c, assigned_agent_id: taken ? "a-1" : null })),
      "POST /api/v1/conversations/c1/takeover": () => {
        taken = true;
        return json(200, { ...c, assigned_agent_id: "a-1" });
      },
    });
    renderDesk("/desk/escalations/c1");
    await user.click(await screen.findByRole("button", { name: "Prendre en charge" }));
    await waitFor(() => expect(screen.getByLabelText("Votre message")).toBeEnabled());
    expect(callsTo(mock, "POST /api/v1/conversations/c1/takeover")).toHaveLength(1);
    expect(screen.queryByRole("button", { name: "Prendre en charge" })).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Rendre à l'assistant" })).toBeInTheDocument();
  });

  it("explique qu'un autre agent a pris la conversation (409)", async () => {
    const user = userEvent.setup();
    api({
      [LIST]: list([c]),
      "GET /api/v1/conversations/c1": () => json(200, detail(c)),
      "POST /api/v1/conversations/c1/takeover": () => apiError(409, "CONVERSATION_ALREADY_TAKEN"),
    });
    renderDesk("/desk/escalations/c1");
    await user.click(await screen.findByRole("button", { name: "Prendre en charge" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("Un autre agent a déjà pris cette conversation.");
  });

  it("envoie une réponse avec une clé d'idempotence et l'affiche", async () => {
    const user = userEvent.setup();
    const mine = { ...c, assigned_agent_id: "a-1" };
    const mock = api({
      [LIST]: list([mine]),
      "GET /api/v1/conversations/c1": () => json(200, detail(mine)),
      "POST /api/v1/conversations/c1/messages": (_url, init) => {
        const body = JSON.parse(String(init.body));
        return json(201, {
          user_message: { ...msg(2, "agent", body.content), client_message_id: body.client_message_id },
          ai_message: null,
          conversation_status: "escalated",
        });
      },
    });
    renderDesk("/desk/escalations/c1");
    const box = await screen.findByLabelText("Votre message");
    await waitFor(() => expect(box).toBeEnabled());
    await user.type(box, "Bonjour, je regarde votre dossier");
    await user.keyboard("{Enter}");
    expect(await screen.findByText("Bonjour, je regarde votre dossier")).toBeInTheDocument();
    const [call] = callsTo(mock, "POST /api/v1/conversations/c1/messages");
    const body = JSON.parse(String((call[1] as RequestInit).body));
    expect(body.content).toBe("Bonjour, je regarde votre dossier");
    expect(body.client_message_id).toMatch(/\S{8,}/);
    expect(screen.getByLabelText("Votre message")).toHaveValue("");
  });

  it("garde le message en échec et permet de réessayer avec la même clé", async () => {
    const user = userEvent.setup();
    const mine = { ...c, assigned_agent_id: "a-1" };
    let attempts = 0;
    const mock = api({
      [LIST]: list([mine]),
      "GET /api/v1/conversations/c1": () => json(200, detail(mine)),
      "POST /api/v1/conversations/c1/messages": (_url, init) => {
        attempts += 1;
        if (attempts === 1) return apiError(500, "INTERNAL_ERROR");
        const body = JSON.parse(String(init.body));
        return json(201, { user_message: msg(2, "agent", body.content), ai_message: null, conversation_status: "escalated" });
      },
    });
    renderDesk("/desk/escalations/c1");
    const box = await screen.findByLabelText("Votre message");
    await waitFor(() => expect(box).toBeEnabled());
    await user.type(box, "Un instant");
    await user.keyboard("{Enter}");
    await user.click(await screen.findByRole("button", { name: "Réessayer" }));
    await waitFor(() => expect(screen.queryByRole("button", { name: "Réessayer" })).not.toBeInTheDocument());
    const calls = callsTo(mock, "POST /api/v1/conversations/c1/messages");
    expect(calls).toHaveLength(2);
    const keys = calls.map(([, init]) => JSON.parse(String((init as RequestInit).body)).client_message_id);
    expect(keys[0]).toBe(keys[1]);
  });

  it("confirme le retour à l'assistant quand la conversation devient invisible pour l'agent", async () => {
    const user = userEvent.setup();
    let released = false;
    const mine = { ...c, assigned_agent_id: "a-1" };
    api({
      [LIST]: list([mine]),
      // Comme le backend : une fois rendue à l'assistant, l'agent n'y a plus accès.
      "GET /api/v1/conversations/c1": () =>
        released ? apiError(404, "CONVERSATION_NOT_FOUND") : json(200, detail(mine)),
      "POST /api/v1/conversations/c1/release": () => {
        released = true;
        return json(200, { ...mine, status: "active", assigned_agent_id: null });
      },
    });
    renderDesk("/desk/escalations/c1");
    await user.click(await screen.findByRole("button", { name: "Rendre à l'assistant" }));
    expect(await screen.findByText("Conversation rendue à l'assistant.")).toBeInTheDocument();
    expect(screen.queryByText(/n'existe pas ou n'est plus accessible/)).not.toBeInTheDocument();
  });

  it("propose de revenir à la liste quand la conversation n'est pas accessible", async () => {
    api({ [LIST]: list([]), "GET /api/v1/conversations/zzz": () => apiError(404, "CONVERSATION_NOT_FOUND") });
    const router = renderDesk("/desk/escalations/zzz");
    expect(await screen.findByText(/n'existe pas ou n'est plus accessible/)).toBeInTheDocument();
    await userEvent.setup().click(screen.getAllByRole("button", { name: "Retour à la liste des escalades" })[0]);
    await waitFor(() => expect(router.state.location.pathname).toBe("/desk/escalations"));
  });
});
