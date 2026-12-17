import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { session } from "../../api/client";
import type { TicketDetail } from "../../api/tickets";
import { apiError, callsTo, json, makeUser } from "../../test/helpers";
import { apiAs, at, makeTicket, renderDesk } from "./ticketTestKit";

const GET = "GET /api/v1/tickets/t1";
const AGENT = makeUser("support_agent", { id: "u-agent", agent_id: "a-1" });
const ADMIN = makeUser("admin", { id: "u-admin" });

function bodyOf(mock: ReturnType<typeof apiAs>, key: string, index = 0) {
  return JSON.parse(String((callsTo(mock, key)[index][1] as RequestInit).body));
}


/** Faux serveur qui garde les commentaires postés, comme le vrai : le rechargement du ticket les renvoie. */
function commentingServer() {
  const stored: TicketDetail["comments"] = [];
  return {
    [GET]: () => json(200, makeTicket({ comments: stored })),
    "POST /api/v1/tickets/t1/comments": (_u: string, init: RequestInit) => {
      const body = JSON.parse(String(init.body));
      const comment = { id: `k${stored.length}`, author_id: "u-a", author_role: "support_agent" as const, is_internal: body.is_internal, content: body.content, created_at: at(0) };
      stored.push(comment);
      return json(201, comment);
    },
  };
}

beforeEach(() => {
  localStorage.clear();
  session.clear();
});
afterEach(() => vi.unstubAllGlobals());

describe("en-tête et contenu", () => {
  it("montre le ticket, ses états et à qui est le tour", async () => {
    apiAs(AGENT, {
      [GET]: () =>
        json(200, makeTicket({
          status: "pending_customer",
          priority: "high",
          assigned_agent_id: "a-1",
          assigned_agent_name: "agent1@example.com",
          resolution_note: null,
        })),
    });
    renderDesk("/desk/tickets/t1");
    expect(await screen.findByRole("heading", { level: 1, name: "Imprimante en panne" })).toBeInTheDocument();
    expect(screen.getByText("TCK-2026-000001")).toBeInTheDocument();
    expect(screen.getByText("En attente du client")).toBeInTheDocument();
    expect(screen.getByText("Priorité haute")).toBeInTheDocument();
    expect(screen.getByText("Dans les délais")).toBeInTheDocument();
    const turn = screen.getByRole("region", { name: "À qui le tour" });
    expect(within(turn).getByText("Au tour du client")).toBeInTheDocument();
    expect(screen.getByText("Elle ne démarre plus depuis hier.")).toBeInTheDocument();
  });

  it("distingue visuellement la réponse au client de la note interne", async () => {
    apiAs(AGENT, {
      [GET]: () =>
        json(200, makeTicket({
          comments: [
            { id: "k1", author_id: "u-c", author_role: "customer", is_internal: false, content: "Toujours rien.", created_at: at(-20) },
            { id: "k2", author_id: "u-a", author_role: "support_agent", is_internal: true, content: "Vérifier la garantie.", created_at: at(-10) },
            { id: "k3", author_id: "u-a", author_role: "support_agent", is_internal: false, content: "Nous regardons.", created_at: at(-5) },
          ],
        })),
    });
    renderDesk("/desk/tickets/t1");
    await screen.findByText("Toujours rien.");
    const note = screen.getByText("Vérifier la garantie.").closest("li") as HTMLElement;
    expect(within(note).getByText("Note interne : invisible du client")).toBeInTheDocument();
    const reply = screen.getByText("Nous regardons.").closest("li") as HTMLElement;
    expect(within(reply).queryByText(/Note interne/)).not.toBeInTheDocument();
    expect(within(reply).getByText("Conseiller")).toBeInTheDocument();
  });

  it("traduit l'historique avec les noms d'agents et de catégories", async () => {
    const user = userEvent.setup();
    apiAs(AGENT, {
      [GET]: () =>
        json(200, makeTicket({
          history: [
            { id: 1, actor_type: "customer", changed_by: "u-c", field: "created", old_value: null, new_value: "open", created_at: at(-60) },
            { id: 2, actor_type: "agent", changed_by: "u-a", field: "assigned_agent_id", old_value: null, new_value: "a-1", created_at: at(-50) },
            { id: 3, actor_type: "agent", changed_by: "u-a", field: "status", old_value: "open", new_value: "in_progress", created_at: at(-40) },
            { id: 4, actor_type: "agent", changed_by: "u-a", field: "category_id", old_value: "1", new_value: "3", created_at: at(-30) },
          ],
        })),
    });
    renderDesk("/desk/tickets/t1");
    await user.click(await screen.findByText("Historique (4)"));
    expect(screen.getByText("Ticket créé")).toBeInTheDocument();
    await waitFor(() => expect(screen.getByText("Assignation : personne → agent1@example.com")).toBeInTheDocument());
    expect(screen.getByText("Statut : Ouvert → En cours")).toBeInTheDocument();
    expect(screen.getByText("Catégorie : Problème technique → Facturation")).toBeInTheDocument();
  });

  it("explique quand le ticket n'est pas accessible", async () => {
    apiAs(AGENT, { "GET /api/v1/tickets/zzz": () => apiError(404, "TICKET_NOT_FOUND") });
    renderDesk("/desk/tickets/zzz");
    expect(await screen.findByRole("alert")).toHaveTextContent("Ce ticket n'existe pas ou n'est plus accessible.");
    expect(screen.getByRole("link", { name: "Retour aux demandes" })).toHaveAttribute("href", "/desk/tickets");
  });
});

describe("changement de statut", () => {
  it("passe en cours et met l'écran à jour avec la réponse du serveur", async () => {
    const user = userEvent.setup();
    const mock = apiAs(AGENT, {
      [GET]: () => json(200, makeTicket()),
      "PATCH /api/v1/tickets/t1": () => json(200, makeTicket({ status: "in_progress", assigned_agent_id: "a-1", assigned_agent_name: "agent1@example.com" })),
      "GET /api/v1/tickets": () => json(200, { items: [], total: 0, page: 1, page_size: 20 }),
    });
    renderDesk("/desk/tickets/t1");
    await user.click(await screen.findByRole("button", { name: "Commencer le traitement" }));
    expect(await screen.findByText("En cours")).toBeInTheDocument();
    expect(bodyOf(mock, "PATCH /api/v1/tickets/t1")).toEqual({ status: "in_progress" });
    expect(screen.getByRole("region", { name: "À qui le tour" })).toHaveTextContent("Au tour de l'agent");
    expect(screen.getByRole("button", { name: "Marquer comme résolu" })).toBeInTheDocument();
  });

  it("n'accepte de résoudre qu'avec une note de résolution", async () => {
    const user = userEvent.setup();
    const mock = apiAs(AGENT, {
      [GET]: () => json(200, makeTicket({ status: "in_progress", assigned_agent_id: "a-1" })),
      "POST /api/v1/tickets/t1/resolve": () =>
        json(200, makeTicket({ status: "resolved", assigned_agent_id: "a-1", resolution_note: "Pilote réinstallé." })),
    });
    renderDesk("/desk/tickets/t1");
    await user.click(await screen.findByRole("button", { name: "Marquer comme résolu" }));
    const confirm = screen.getByRole("button", { name: "Confirmer la résolution" });
    expect(confirm).toBeDisabled();
    await user.type(screen.getByLabelText(/Note de résolution/), "Pilote réinstallé.");
    expect(confirm).toBeEnabled();
    await user.click(confirm);
    expect(await screen.findByText("Résolu")).toBeInTheDocument();
    expect(bodyOf(mock, "POST /api/v1/tickets/t1/resolve")).toEqual({ resolution_note: "Pilote réinstallé." });
    expect(screen.getByRole("heading", { name: "Note de résolution" })).toBeInTheDocument();
    expect(screen.queryByLabelText(/Note de résolution \(obligatoire/)).not.toBeInTheDocument();
  });

  it("clôt un ticket résolu et le rouvre via les bons appels", async () => {
    const user = userEvent.setup();
    const resolved = makeTicket({ status: "resolved", assigned_agent_id: "a-1", resolution_note: "Réglé" });
    const mock = apiAs(AGENT, {
      [GET]: () => json(200, resolved),
      "POST /api/v1/tickets/t1/close": () => json(200, { ...resolved, status: "closed", closed_at: at(0) }),
      "POST /api/v1/tickets/t1/reopen": () => json(200, { ...resolved, status: "in_progress" }),
    });
    renderDesk("/desk/tickets/t1");
    await user.click(await screen.findByRole("button", { name: "Clore le ticket" }));
    expect(await screen.findByText("Clos")).toBeInTheDocument();
    expect(callsTo(mock, "POST /api/v1/tickets/t1/close")).toHaveLength(1);
    await user.click(screen.getByRole("button", { name: "Rouvrir le ticket" }));
    expect(await screen.findByText("En cours")).toBeInTheDocument();
    expect(callsTo(mock, "POST /api/v1/tickets/t1/reopen")).toHaveLength(1);
  });

  it("affiche l'erreur du serveur et recharge l'état quand la transition est refusée", async () => {
    const user = userEvent.setup();
    let reads = 0;
    apiAs(AGENT, {
      [GET]: () => {
        reads += 1;
        return json(200, makeTicket(reads === 1 ? {} : { status: "pending_internal" }));
      },
      "PATCH /api/v1/tickets/t1": () => apiError(409, "TICKET_INVALID_TRANSITION"),
    });
    renderDesk("/desk/tickets/t1");
    await user.click(await screen.findByRole("button", { name: "Commencer le traitement" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("Ce changement de statut n'est pas possible");
    expect(await screen.findByText("En attente interne")).toBeInTheDocument();
  });

  it("réserve la clôture d'un ticket ouvert à l'admin", async () => {
    apiAs(AGENT, { [GET]: () => json(200, makeTicket()) });
    renderDesk("/desk/tickets/t1");
    await screen.findByRole("button", { name: "Commencer le traitement" });
    expect(screen.queryByRole("button", { name: "Clore le ticket" })).not.toBeInTheDocument();
  });

  it("bloque le démarrage d'un ticket non assigné pour un admin et l'explique", async () => {
    apiAs(ADMIN, { [GET]: () => json(200, makeTicket()) });
    renderDesk("/desk/tickets/t1");
    const start = await screen.findByRole("button", { name: "Commencer le traitement" });
    expect(start).toBeDisabled();
    expect(screen.getByText("Assignez d'abord un agent.")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Clore le ticket" })).toBeEnabled();
  });
});

describe("assignation, priorité, catégorie", () => {
  it("permet à un agent de se l'assigner", async () => {
    const user = userEvent.setup();
    const mock = apiAs(AGENT, {
      [GET]: () => json(200, makeTicket()),
      "POST /api/v1/tickets/t1/assign": () => json(200, makeTicket({ assigned_agent_id: "a-1", assigned_agent_name: "agent1@example.com" })),
    });
    renderDesk("/desk/tickets/t1");
    await user.click(await screen.findByRole("button", { name: "Me l'assigner" }));
    await waitFor(() => expect(screen.queryByRole("button", { name: "Me l'assigner" })).not.toBeInTheDocument());
    expect(bodyOf(mock, "POST /api/v1/tickets/t1/assign")).toEqual({ agent_id: null });
    expect(screen.getByText("agent1@example.com", { selector: "p" })).toBeInTheDocument();
  });

  it("permet à un admin de choisir un agent, sans proposer un agent déjà à sa charge maximale", async () => {
    const user = userEvent.setup();
    const mock = apiAs(ADMIN, {
      [GET]: () => json(200, makeTicket()),
      "POST /api/v1/tickets/t1/assign": () => json(200, makeTicket({ assigned_agent_id: "a-1", assigned_agent_name: "agent1@example.com" })),
    });
    renderDesk("/desk/tickets/t1");
    await screen.findByRole("heading", { level: 1 });
    expect(screen.queryByRole("button", { name: "Me l'assigner" })).not.toBeInTheDocument();
    await waitFor(() => expect(screen.getByRole("option", { name: "agent1@example.com (2/10)" })).toBeInTheDocument());
    expect(screen.getByRole("option", { name: "agent2@example.com (10/10)" })).toBeDisabled();
    const assign = screen.getByRole("button", { name: "Assigner" });
    expect(assign).toBeDisabled();
    await user.selectOptions(screen.getByLabelText("Assigner à un agent"), "a-1");
    await user.click(assign);
    await waitFor(() => expect(bodyOf(mock, "POST /api/v1/tickets/t1/assign")).toEqual({ agent_id: "a-1" }));
  });

  it("explique le refus quand l'agent est surchargé", async () => {
    const user = userEvent.setup();
    apiAs(ADMIN, {
      [GET]: () => json(200, makeTicket()),
      "POST /api/v1/tickets/t1/assign": () => apiError(409, "AGENT_OVERLOADED"),
    });
    renderDesk("/desk/tickets/t1");
    await waitFor(() => expect(screen.getByRole("option", { name: "agent1@example.com (2/10)" })).toBeInTheDocument());
    await user.selectOptions(screen.getByLabelText("Assigner à un agent"), "a-1");
    await user.click(screen.getByRole("button", { name: "Assigner" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("charge maximale");
  });

  it("change la priorité et la catégorie", async () => {
    const user = userEvent.setup();
    const mock = apiAs(AGENT, {
      [GET]: () => json(200, makeTicket()),
      "PATCH /api/v1/tickets/t1": (_url, init) => {
        const body = JSON.parse(String(init.body));
        return json(200, makeTicket({ priority: body.priority ?? "medium", category: body.category_id === 3 ? { id: 3, name: "Billing", department: null } : makeTicket().category }));
      },
    });
    renderDesk("/desk/tickets/t1");
    await screen.findByRole("heading", { level: 1 });
    await user.selectOptions(screen.getByLabelText("Priorité"), "critical");
    expect(await screen.findByText("Priorité critique")).toBeInTheDocument();
    await waitFor(() => expect(screen.getByRole("option", { name: "Facturation" })).toBeInTheDocument());
    await user.selectOptions(screen.getByLabelText("Catégorie"), "3");
    await waitFor(() => expect(bodyOf(mock, "PATCH /api/v1/tickets/t1", 1)).toEqual({ category_id: 3 }));
    expect(bodyOf(mock, "PATCH /api/v1/tickets/t1", 0)).toEqual({ priority: "critical" });
  });
});

describe("échanges", () => {
  it("envoie une réponse visible du client par défaut", async () => {
    const user = userEvent.setup();
    const mock = apiAs(AGENT, commentingServer());
    renderDesk("/desk/tickets/t1");
    await screen.findByText("Aucun échange pour l'instant.");
    expect(screen.getByText("Le client verra ce message.")).toBeInTheDocument();
    await user.type(screen.getByLabelText("Votre message"), "Bonjour, nous regardons.");
    await user.click(screen.getByRole("button", { name: "Envoyer au client" }));
    expect(await screen.findByText("Bonjour, nous regardons.", { selector: "p" })).toBeInTheDocument();
    expect(bodyOf(mock, "POST /api/v1/tickets/t1/comments")).toEqual({ content: "Bonjour, nous regardons.", is_internal: false });
    expect(screen.getByLabelText("Votre message")).toHaveValue("");
  });

  it("envoie une note interne seulement après un choix explicite, puis revient à la réponse client", async () => {
    const user = userEvent.setup();
    const mock = apiAs(AGENT, commentingServer());
    renderDesk("/desk/tickets/t1");
    await screen.findByText("Aucun échange pour l'instant.");
    await user.click(screen.getByLabelText("Note interne (invisible du client)"));
    expect(screen.getByText("Seuls les agents et administrateurs verront cette note.")).toBeInTheDocument();
    await user.type(screen.getByLabelText("Votre message"), "Client déjà remboursé en 2025.");
    await user.click(screen.getByRole("button", { name: "Ajouter la note" }));
    expect(await screen.findByText("Note interne : invisible du client")).toBeInTheDocument();
    expect(bodyOf(mock, "POST /api/v1/tickets/t1/comments")).toEqual({ content: "Client déjà remboursé en 2025.", is_internal: true });
    expect(screen.getByLabelText("Réponse au client")).toBeChecked();
  });

  it("ne permet pas d'envoyer un message vide", async () => {
    const user = userEvent.setup();
    apiAs(AGENT, { [GET]: () => json(200, makeTicket()) });
    renderDesk("/desk/tickets/t1");
    const send = await screen.findByRole("button", { name: "Envoyer au client" });
    expect(send).toBeDisabled();
    await user.type(screen.getByLabelText("Votre message"), "   ");
    expect(send).toBeDisabled();
  });

  it("conserve le texte et affiche l'erreur quand l'envoi échoue", async () => {
    const user = userEvent.setup();
    apiAs(AGENT, {
      [GET]: () => json(200, makeTicket()),
      "POST /api/v1/tickets/t1/comments": () => apiError(409, "TICKET_CLOSED"),
    });
    renderDesk("/desk/tickets/t1");
    await user.type(await screen.findByLabelText("Votre message"), "Un message");
    await user.click(screen.getByRole("button", { name: "Envoyer au client" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("Ce ticket est clos");
    expect(screen.getByLabelText("Votre message")).toHaveValue("Un message");
  });
});

describe("ticket clos", () => {
  const closed = (daysAgo: number): TicketDetail =>
    makeTicket({ status: "closed", assigned_agent_id: "a-1", closed_at: at(-daysAgo * 24 * 60) });

  it("ne se modifie plus : pas de message, priorité et catégorie figées", async () => {
    apiAs(AGENT, { [GET]: () => json(200, closed(1)) });
    renderDesk("/desk/tickets/t1");
    expect(await screen.findByText(/Ce ticket est clos : rouvrez-le/)).toBeInTheDocument();
    expect(screen.queryByLabelText("Votre message")).not.toBeInTheDocument();
    expect(screen.getByLabelText("Priorité")).toBeDisabled();
    expect(screen.getByLabelText("Catégorie")).toBeDisabled();
    expect(screen.queryByRole("button", { name: "Assigner" })).not.toBeInTheDocument();
    expect(screen.getByRole("region", { name: "À qui le tour" })).toHaveTextContent("Terminé");
    expect(screen.getByRole("button", { name: "Rouvrir le ticket" })).toBeEnabled();
  });

  it("refuse la réouverture au-delà de 7 jours", async () => {
    apiAs(AGENT, { [GET]: () => json(200, closed(10)) });
    renderDesk("/desk/tickets/t1");
    expect(await screen.findByRole("button", { name: "Rouvrir le ticket" })).toBeDisabled();
    expect(screen.getByText("Le délai de réouverture de 7 jours est dépassé.")).toBeInTheDocument();
  });
});

describe("navigation", () => {
  it("revient à la file avec les filtres d'origine", async () => {
    const user = userEvent.setup();
    apiAs(AGENT, {
      "GET /api/v1/tickets": () => json(200, { items: [makeTicket()], total: 1, page: 1, page_size: 20 }),
      [GET]: () => json(200, makeTicket()),
    });
    const router = renderDesk("/desk/tickets?status=open&scope=unassigned");
    await user.click(await screen.findByRole("link", { name: /Imprimante en panne/ }));
    await user.click(await screen.findByRole("link", { name: "Retour aux demandes" }));
    expect(router.state.location.pathname).toBe("/desk/tickets");
    expect(router.state.location.search).toBe("?status=open&scope=unassigned");
  });
});
