import { QueryClientProvider } from "@tanstack/react-query";
import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { session } from "../../api/client";
import type { Conversation, ConversationDetail, Message, SendResult } from "../../api/conversations";
import App from "../../App";
import { AuthProvider } from "../../auth/AuthContext";
import { mergeSendResult } from "../../components/chat/ThreadView";
import { createQueryClient } from "../../queryClient";
import { apiError, callsTo, json, makeUser, mockApi, tokens } from "../../test/helpers";

const REFRESH = "POST /api/v1/auth/refresh";
const LIST = "GET /api/v1/conversations";
const CREATE = "POST /api/v1/conversations";
const NOW = new Date().toISOString();

function conv(id: string, overrides: Partial<Conversation> = {}): Conversation {
  return {
    id, customer_id: "c-1", customer_name: null, status: "active", title: `Conversation ${id}`, assigned_agent_id: null,
    escalation_reason: null, escalated_at: null, created_at: NOW, updated_at: NOW, ...overrides,
  };
}

function msg(id: number, sender: Message["sender_type"], content: string, overrides: Partial<Message> = {}): Message {
  return { id, conversation_id: "c1", sender_type: sender, content, sources: [], confidence: null, actions: [], created_at: NOW, ...overrides };
}

function detail(c: Conversation, messages: Message[] = []) {
  return { ...c, messages, total_messages: messages.length, page: 1, page_size: 200 };
}

const list = (items: Conversation[]) => () => json(200, { items, total: items.length, page: 1, page_size: 100 });

function renderChat(route = "/chat") {
  const client = createQueryClient();
  client.setDefaultOptions({ queries: { retry: false } });
  return render(
    <QueryClientProvider client={client}>
      <MemoryRouter initialEntries={[route]}>
        <AuthProvider>
          <App />
        </AuthProvider>
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

/** Session déjÃ  ouverte (jeton de rafraîchissement présent) : l'application se restaure comme après un rechargement. */
function api(handlers: Record<string, (url: string, init: RequestInit) => Response | Promise<Response>>) {
  session.setTokens("stale", "refresh-0");
  return mockApi({ [REFRESH]: () => json(200, tokens(makeUser("customer"), "2")), ...handlers });
}

beforeEach(() => {
  localStorage.clear();
  session.clear();
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});
describe("liste des conversations", () => {
  it("affiche les conversations avec leur état", async () => {
    api({ [LIST]: list([conv("c1", { title: "Ma commande" }), conv("c2", { title: "Facture", status: "escalated" })]) });
    renderChat();
    expect(await screen.findByRole("link", { name: /Ma commande/ })).toBeInTheDocument();
    expect(screen.getByRole("link", { name: /Facture.*Avec un conseiller/ })).toBeInTheDocument();
    expect(screen.getByText(/Choisissez une conversation/)).toBeInTheDocument();
  });

  it("invite Ã  démarrer une conversation quand la liste est vide", async () => {
    api({ [LIST]: list([]) });
    renderChat();
    expect(await screen.findByText(/Aucune conversation pour l'instant/)).toBeInTheDocument();
  });

  it("masque les conversations archivées sauf demande", async () => {
    const user = userEvent.setup();
    api({ [LIST]: list([conv("c1", { title: "Active" }), conv("c2", { title: "Ancienne", status: "archived" })]) });
    renderChat();
    await screen.findByRole("link", { name: /Active/ });
    expect(screen.queryByRole("link", { name: /Ancienne/ })).not.toBeInTheDocument();
    await user.click(screen.getByLabelText(/Afficher les conversations archivées \(1\)/));
    expect(screen.getByRole("link", { name: /Ancienne.*Archivée/ })).toBeInTheDocument();
  });

  it("crée une conversation puis l'ouvre", async () => {
    const user = userEvent.setup();
    let created = false;
    const mock = api({
      [LIST]: () => list(created ? [conv("c9", { title: null })] : [])(),
      [CREATE]: () => {
        created = true;
        return json(201, conv("c9", { title: null }));
      },
      "GET /api/v1/conversations/c9": () => json(200, detail(conv("c9", { title: null }))),
    });
    renderChat();
    await user.click(await screen.findByRole("button", { name: "Nouvelle conversation" }));
    expect(await screen.findByText(/Posez votre question : l'assistant répond/)).toBeInTheDocument();
    expect(callsTo(mock, CREATE)).toHaveLength(1);
  });

  it("explique la limite de conversations ouvertes", async () => {
    const user = userEvent.setup();
    api({ [LIST]: list([]), [CREATE]: () => apiError(409, "CONVERSATION_LIMIT_REACHED") });
    renderChat();
    await user.click(await screen.findByRole("button", { name: "Nouvelle conversation" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("limite de conversations ouvertes");
  });
});

describe("fil de messages", () => {
  const c = conv("c1", { title: "Ma commande" });

  it("distingue client, assistant, conseiller et système, avec sources et ticket", async () => {
    api({
      [LIST]: list([c]),
      "GET /api/v1/conversations/c1": () =>
        json(200, detail(c, [
          msg(1, "customer", "Où est mon colis ?"),
          msg(2, "ai", "Le délai est de 5 jours ouvrés.", {
            sources: [{ title: "Politique de livraison", page: 3, score: 0.8 }],
            actions: [{ tool: "create_ticket", reference: "TCK-2026-000123" }],
            confidence: "medium",
          }),
          msg(3, "system", "Un conseiller a rejoint la conversation."),
          msg(4, "agent", "Bonjour, je regarde."),
        ])),
    });
    renderChat("/chat/c1");
    expect(await screen.findByText("Où est mon colis ?")).toBeInTheDocument();
    expect(screen.getByText("Politique de livraison, p. 3")).toBeInTheDocument();
    expect(screen.getByText("TCK-2026-000123")).toBeInTheDocument();
    expect(screen.getByText(/Réponse partielle/)).toBeInTheDocument();
    expect(screen.getByText("Un conseiller a rejoint la conversation.")).toBeInTheDocument();
    expect(screen.getByText("Conseiller")).toBeInTheDocument();
    expect(screen.getAllByText("Assistant").length).toBeGreaterThan(0);
  });

  it("explique quand la conversation n'existe pas", async () => {
    api({ [LIST]: list([]), "GET /api/v1/conversations/nope": () => apiError(404, "CONVERSATION_NOT_FOUND") });
    renderChat("/chat/nope");
    expect(await screen.findByRole("alert")).toHaveTextContent("n'existe pas");
  });

  it("signale une longue conversation tronquée et charge la dernière page", async () => {
    const mock = api({
      [LIST]: list([c]),
      "GET /api/v1/conversations/c1": (url) => {
        const page = Number(new URL(url, "http://x").searchParams.get("page") ?? 1);
        return json(200, { ...detail(c, [msg(450, "customer", "Dernier message")]), total_messages: 450, page });
      },
    });
    renderChat("/chat/c1");
    expect(await screen.findByText("Dernier message")).toBeInTheDocument();
    expect(screen.getByText(/Seuls les messages les plus récents/)).toBeInTheDocument();
    const calls = callsTo(mock, "GET /api/v1/conversations/c1");
    expect(String(calls[calls.length - 1][0])).toContain("page=3");
  });
});

describe("envoi de messages", () => {
  const c = conv("c1");

  function setup(sendHandler: (body: { content: string; client_message_id: string }) => Response | Promise<Response>) {
    const sent: { content: string; client_message_id: string }[] = [];
    let messages: Message[] = [];
    const mock = api({
      [LIST]: list([c]),
      "GET /api/v1/conversations/c1": () => json(200, detail(c, messages)),
      "POST /api/v1/conversations/c1/messages": async (_u, init) => {
        const body = JSON.parse(init.body as string);
        sent.push(body);
        return sendHandler(body);
      },
    });
    return { mock, sent, setMessages: (m: Message[]) => (messages = m) };
  }

  const ok = (): SendResult => ({
    user_message: msg(1, "customer", "Bonjour"),
    ai_message: msg(2, "ai", "Bonjour ! Comment puis-je vous aider ?", { sources: [{ title: "FAQ", page: 1 }] }),
    conversation_status: "active",
  });

  it("envoie le message avec une clé d'idempotence et affiche la réponse", async () => {
    const user = userEvent.setup();
    const { sent } = setup(() => json(201, ok()));
    renderChat("/chat/c1");
    const box = await screen.findByLabelText("Votre message");
    await user.type(box, "Bonjour");
    await user.click(screen.getByRole("button", { name: "Envoyer" }));

    expect(await screen.findByText("Bonjour ! Comment puis-je vous aider ?")).toBeInTheDocument();
    expect(screen.getByText("FAQ, p. 1")).toBeInTheDocument();
    expect(sent).toHaveLength(1);
    expect(sent[0].content).toBe("Bonjour");
    expect(sent[0].client_message_id).toMatch(/^[0-9a-f-]{20,}$/);
    expect(box).toHaveValue("");
    expect(screen.getAllByText("Bonjour")).toHaveLength(1); // pas de doublon avec le message en cours d'envoi
  });

  it("envoie avec Entrée, pas avec Maj+Entrée, jamais un message vide", async () => {
    const user = userEvent.setup();
    const { sent } = setup(() => json(201, ok()));
    renderChat("/chat/c1");
    const box = await screen.findByLabelText("Votre message");
    expect(screen.getByRole("button", { name: "Envoyer" })).toBeDisabled();
    await user.type(box, "   {Enter}");
    expect(sent).toHaveLength(0);
    await user.type(box, "ligne 1{Shift>}{Enter}{/Shift}ligne 2");
    expect(sent).toHaveLength(0);
    expect(box).toHaveValue("   ligne 1\nligne 2");
    await user.type(box, "{Enter}");
    await waitFor(() => expect(sent).toHaveLength(1));
    expect(sent[0].content).toBe("ligne 1\nligne 2");
  });

  it("garde le message et propose de relancer quand l'assistant est indisponible", async () => {
    const user = userEvent.setup();
    let calls = 0;
    const { sent, setMessages } = setup(() => {
      calls++;
      if (calls === 1) {
        setMessages([msg(1, "customer", "Bonjour")]); // le serveur a enregistré le message
        return apiError(503, "AI_UNAVAILABLE");
      }
      return json(200, ok());
    });
    renderChat("/chat/c1");
    await user.type(await screen.findByLabelText("Votre message"), "Bonjour{Enter}");

    const alert = await screen.findByRole("alert");
    expect(alert).toHaveTextContent("momentanément indisponible");
    expect(await screen.findByText("Bonjour")).toBeInTheDocument(); // rechargé depuis le serveur
    await user.click(within(alert).getByRole("button", { name: "Réessayer" }));

    expect(await screen.findByText("Bonjour ! Comment puis-je vous aider ?")).toBeInTheDocument();
    expect(sent).toHaveLength(2);
    expect(sent[1].client_message_id).toBe(sent[0].client_message_id); // même clé : le serveur ne crée pas de doublon
    await waitFor(() => expect(screen.queryByRole("alert")).not.toBeInTheDocument());
  });

  it("signale un message non envoyé après une coupure réseau et permet de réessayer", async () => {
    const user = userEvent.setup();
    let calls = 0;
    const { sent } = setup(() => {
      calls++;
      if (calls === 1) throw new TypeError("Failed to fetch");
      return json(201, ok());
    });
    renderChat("/chat/c1");
    await user.type(await screen.findByLabelText("Votre message"), "Bonjour{Enter}");
    expect(await screen.findByText(/Non envoyé/)).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Réessayer" }));
    expect(await screen.findByText("Bonjour ! Comment puis-je vous aider ?")).toBeInTheDocument();
    expect(sent[1].client_message_id).toBe(sent[0].client_message_id);
    expect(screen.queryByText(/Non envoyé/)).not.toBeInTheDocument();
  });

  it("permet de retirer un message non envoyé", async () => {
    const user = userEvent.setup();
    setup(() => {
      throw new TypeError("offline");
    });
    renderChat("/chat/c1");
    await user.type(await screen.findByLabelText("Votre message"), "Bonjour{Enter}");
    await screen.findByText(/Non envoyé/);
    await user.click(screen.getByRole("button", { name: "Retirer" }));
    expect(screen.queryByText("Bonjour")).not.toBeInTheDocument();
  });
});

describe("escalade et archivage", () => {
  it("transmet la conversation Ã  un conseiller", async () => {
    const user = userEvent.setup();
    let status: Conversation["status"] = "active";
    const mock = api({
      [LIST]: () => list([conv("c1", { status })])(),
      "GET /api/v1/conversations/c1": () => json(200, detail(conv("c1", { status }), [])),
      "POST /api/v1/conversations/c1/escalate": () => {
        status = "escalated";
        return json(202, conv("c1", { status }));
      },
    });
    renderChat("/chat/c1");
    await user.click(await screen.findByRole("button", { name: "Parler à un conseiller" }));
    expect(await screen.findByText(/En attente d'un conseiller/)).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Parler à un conseiller" })).not.toBeInTheDocument();
    expect(screen.getByLabelText("Votre message")).toHaveAttribute("placeholder", "Écrivez à votre conseiller…");
    expect(screen.getByRole("button", { name: "Archiver" })).toBeDisabled();
    expect(JSON.parse((callsTo(mock, "POST /api/v1/conversations/c1/escalate")[0][1] as RequestInit).body as string)).toEqual({ reason: "customer_request" });
  });

  it("indique qu'un conseiller a pris la main", async () => {
    const escalated = conv("c1", { status: "escalated", assigned_agent_id: "a-1" });
    api({ [LIST]: list([escalated]), "GET /api/v1/conversations/c1": () => json(200, detail(escalated)) });
    renderChat("/chat/c1");
    expect(await screen.findByText("Un conseiller a pris en charge votre conversation.")).toBeInTheDocument();
  });

  it("affiche les réponses du conseiller en interrogeant régulièrement le serveur", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "setInterval", "clearTimeout", "clearInterval"], shouldAdvanceTime: true });
    const escalated = conv("c1", { status: "escalated", assigned_agent_id: "a-1" });
    let messages: Message[] = [msg(1, "customer", "Bonjour")];
    const mock = api({
      [LIST]: list([escalated]),
      "GET /api/v1/conversations/c1": () => json(200, detail(escalated, messages)),
    });
    renderChat("/chat/c1");
    await screen.findByText("Bonjour");
    messages = [...messages, msg(2, "agent", "Je m'en occupe tout de suite.")];
    await vi.advanceTimersByTimeAsync(4500);
    expect(await screen.findByText("Je m'en occupe tout de suite.")).toBeInTheDocument();
    expect(callsTo(mock, "GET /api/v1/conversations/c1").length).toBeGreaterThanOrEqual(2);
  });

  it("archive une conversation puis revient Ã  la liste", async () => {
    const user = userEvent.setup();
    let archived = false;
    api({
      [LIST]: () => list([conv("c1", { status: archived ? "archived" : "active", title: "À archiver" })])(),
      "GET /api/v1/conversations/c1": () => json(200, detail(conv("c1", { title: "À archiver" }))),
      "POST /api/v1/conversations/c1/archive": () => {
        archived = true;
        return json(200, conv("c1", { status: "archived" }));
      },
    });
    renderChat("/chat/c1");
    await user.click(await screen.findByRole("button", { name: "Archiver" }));
    expect(await screen.findByText(/Choisissez une conversation/)).toBeInTheDocument();
    expect(screen.queryByRole("link", { name: /À archiver/ })).not.toBeInTheDocument();
    expect(screen.getByLabelText(/Afficher les conversations archivées \(1\)/)).toBeInTheDocument();
  });

  it("passe en lecture seule une conversation archivée", async () => {
    const archived = conv("c1", { status: "archived" });
    api({ [LIST]: list([archived]), "GET /api/v1/conversations/c1": () => json(200, detail(archived, [msg(1, "customer", "Ancien message")])) });
    renderChat("/chat/c1");
    expect(await screen.findByText(/en lecture seule/)).toBeInTheDocument();
    expect(screen.getByLabelText("Votre message")).toBeDisabled();
    expect(screen.getByRole("button", { name: "Parler à un conseiller" })).toBeDisabled();
  });
});

describe("mergeSendResult", () => {
  const base = detail(conv("c1"), [msg(1, "customer", "Bonjour")]) as unknown as ConversationDetail;

  it("ne duplique pas les messages déjÃ  présents lors d'un rejeu", () => {
    const merged = mergeSendResult(base, { user_message: msg(1, "customer", "Bonjour"), ai_message: msg(2, "ai", "Salut"), conversation_status: "active" });
    expect(merged.messages.map((m) => m.id)).toEqual([1, 2]);
    expect(merged.total_messages).toBe(2);
  });

  it("met Ã  jour le statut renvoyé par le serveur", () => {
    const merged = mergeSendResult(base, { user_message: msg(1, "customer", "Bonjour"), ai_message: null, conversation_status: "escalated" });
    expect(merged.status).toBe("escalated");
    expect(merged.messages).toHaveLength(1);
  });
});

describe("avis sur les réponses", () => {
  const c = conv("c1");
  const FEEDBACK = "POST /api/v1/ai/interactions/i-1/feedback";
  const thread = () => ({
    [LIST]: list([c]),
    "GET /api/v1/conversations/c1": () =>
      json(200, detail(c, [msg(1, "customer", "Délai ?"), msg(2, "ai", "Cinq jours [1].", { interaction_id: "i-1" }), msg(3, "ai", "Sans trace"), msg(4, "system", "Note")])),
  });

  it("propose un avis uniquement sur les réponses de l'assistant tracées", async () => {
    api(thread());
    renderChat("/chat/c1");
    await screen.findByText("Cinq jours [1].");
    expect(screen.getAllByRole("group", { name: "Votre avis sur cette réponse" })).toHaveLength(1);
  });

  it("envoie le pouce choisi puis permet de changer d'avis", async () => {
    const user = userEvent.setup();
    const sent: number[] = [];
    api({ ...thread(), [FEEDBACK]: (_u, init) => {
      const body = JSON.parse(init.body as string);
      sent.push(body.rating);
      return json(200, { interaction_id: "i-1", rating: body.rating, comment: null });
    } });
    renderChat("/chat/c1");
    const up = await screen.findByRole("button", { name: "Réponse utile" });
    const down = screen.getByRole("button", { name: "Réponse à améliorer" });
    expect(up).toHaveAttribute("aria-pressed", "false");

    await user.click(up);
    await waitFor(() => expect(up).toHaveAttribute("aria-pressed", "true"));
    expect(await screen.findByText("Merci pour votre avis.")).toBeInTheDocument();
    await user.click(down);
    await waitFor(() => expect(down).toHaveAttribute("aria-pressed", "true"));
    expect(up).toHaveAttribute("aria-pressed", "false");
    await user.click(down); // même avis : aucun nouvel envoi
    expect(sent).toEqual([1, -1]);
  });

  it("signale l'échec sans enregistrer l'avis", async () => {
    const user = userEvent.setup();
    api({ ...thread(), [FEEDBACK]: () => apiError(404, "INTERACTION_NOT_FOUND", "Réponse introuvable") });
    renderChat("/chat/c1");
    const up = await screen.findByRole("button", { name: "Réponse utile" });
    await user.click(up);
    expect(await screen.findByRole("alert")).toHaveTextContent("Réponse introuvable");
    expect(up).toHaveAttribute("aria-pressed", "false");
  });
});
