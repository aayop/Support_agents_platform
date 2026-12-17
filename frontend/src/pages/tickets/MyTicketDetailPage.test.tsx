import { screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { session } from "../../api/client";
import type { TicketDetail } from "../../api/tickets";
import { apiError, callsTo, json, makeUser } from "../../test/helpers";
import { apiAs, at, makeTicket, renderDesk } from "../desk/ticketTestKit";

const GET = "GET /api/v1/tickets/t1";
const CUSTOMER = makeUser("customer", { id: "u-c" });

function bodyOf(mock: ReturnType<typeof apiAs>, key: string) {
  return JSON.parse(String((callsTo(mock, key)[0][1] as RequestInit).body));
}

function talkingServer(initial: Partial<TicketDetail> = {}) {
  const stored: TicketDetail["comments"] = [];
  return {
    [GET]: () => json(200, makeTicket({ ...initial, comments: stored })),
    "POST /api/v1/tickets/t1/comments": (_u: string, init: RequestInit) => {
      const body = JSON.parse(String(init.body));
      const comment = { id: `k${stored.length}`, author_id: "u-c", author_role: "customer" as const, is_internal: body.is_internal, content: body.content, created_at: at(0) };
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

describe("détail d'une demande côté client", () => {
  it("ne montre ni priorité, ni SLA, ni agent, ni notes internes", async () => {
    apiAs(CUSTOMER, {
      [GET]: () =>
        json(200, makeTicket({
          status: "in_progress",
          priority: "critical",
          assigned_agent_id: "a-1",
          assigned_agent_name: "agent1@example.com", // même si le serveur l'envoyait par erreur
          comments: [
            { id: "k1", author_id: "u-a", author_role: "support_agent", is_internal: false, content: "Nous regardons.", created_at: at(-5) },
            { id: "k2", author_id: "u-a", author_role: "support_agent", is_internal: true, content: "Client difficile, prudence.", created_at: at(-4) },
          ],
        })),
    });
    renderDesk("/tickets/t1");
    expect(await screen.findByRole("heading", { level: 1, name: "Imprimante en panne" })).toBeInTheDocument();
    expect(screen.getByText("Nous regardons.")).toBeInTheDocument();
    expect(screen.getByText("Équipe support")).toBeInTheDocument();
    expect(screen.queryByText("Client difficile, prudence.")).not.toBeInTheDocument();
    expect(screen.queryByText(/agent1@example.com/)).not.toBeInTheDocument();
    expect(screen.queryByText(/critique|SLA|Priorité|interne/i)).not.toBeInTheDocument();
    expect(screen.getByRole("region", { name: "Où en est ma demande" })).toHaveTextContent("En cours de traitement");
  });

  it("invite le client à répondre quand l'équipe attend sa réponse", async () => {
    const user = userEvent.setup();
    const mock = apiAs(CUSTOMER, talkingServer({ status: "pending_customer" }));
    renderDesk("/tickets/t1");
    const panel = await screen.findByRole("region", { name: "Où en est ma demande" });
    expect(panel).toHaveTextContent("À vous de répondre");
    await user.type(screen.getByLabelText("Votre réponse"), "Voici le numéro de série : 12345.");
    await user.click(screen.getByRole("button", { name: "Envoyer" }));
    expect(await screen.findByText("Voici le numéro de série : 12345.", { selector: "p" })).toBeInTheDocument();
    expect(screen.getByText("Vous")).toBeInTheDocument();
    // un client n'envoie jamais de note interne
    expect(bodyOf(mock, "POST /api/v1/tickets/t1/comments")).toEqual({ content: "Voici le numéro de série : 12345.", is_internal: false });
    expect(screen.getByLabelText("Votre réponse")).toHaveValue("");
  });

  it("permet d'ajouter une information à une demande en cours, pas de message vide", async () => {
    const user = userEvent.setup();
    apiAs(CUSTOMER, talkingServer({ status: "in_progress" }));
    renderDesk("/tickets/t1");
    const send = await screen.findByRole("button", { name: "Envoyer" });
    expect(screen.getByLabelText("Ajouter une information")).toBeInTheDocument();
    expect(send).toBeDisabled();
    await user.type(screen.getByLabelText("Ajouter une information"), "   ");
    expect(send).toBeDisabled();
  });

  it("garde le texte et explique l'erreur quand l'envoi échoue", async () => {
    const user = userEvent.setup();
    apiAs(CUSTOMER, {
      [GET]: () => json(200, makeTicket({ status: "in_progress" })),
      "POST /api/v1/tickets/t1/comments": () => apiError(409, "TICKET_CLOSED"),
    });
    renderDesk("/tickets/t1");
    await user.type(await screen.findByLabelText("Ajouter une information"), "Un message");
    await user.click(screen.getByRole("button", { name: "Envoyer" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("Ce ticket est clos");
    expect(screen.getByLabelText("Ajouter une information")).toHaveValue("Un message");
  });

  it("propose de confirmer la résolution ou de dire que ce n'est pas résolu, sans champ de message", async () => {
    const user = userEvent.setup();
    const resolved = makeTicket({ status: "resolved", assigned_agent_id: "a-1", resolution_note: "Pilote réinstallé." });
    const mock = apiAs(CUSTOMER, {
      [GET]: () => json(200, resolved),
      "POST /api/v1/tickets/t1/close": () => json(200, { ...resolved, status: "closed", closed_at: at(0) }),
    });
    renderDesk("/tickets/t1");
    expect(await screen.findByText("Pilote réinstallé.")).toBeInTheDocument();
    expect(screen.getByRole("heading", { name: "Réponse de l'équipe" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Envoyer" })).not.toBeInTheDocument();
    expect(screen.getByRole("region", { name: "Où en est ma demande" })).toHaveTextContent("À vous de confirmer");
    await user.click(screen.getByRole("button", { name: "Oui, c'est résolu" }));
    expect(await screen.findByText("Demande clôturée")).toBeInTheDocument();
    expect(callsTo(mock, "POST /api/v1/tickets/t1/close")).toHaveLength(1);
    expect(screen.queryByRole("button", { name: "Oui, c'est résolu" })).not.toBeInTheDocument();
  });

  it("rouvre une demande résolue quand ce n'est pas réglé", async () => {
    const user = userEvent.setup();
    const resolved = makeTicket({ status: "resolved", assigned_agent_id: "a-1", resolution_note: "Réglé" });
    const mock = apiAs(CUSTOMER, {
      [GET]: () => json(200, resolved),
      "POST /api/v1/tickets/t1/reopen": () => json(200, { ...resolved, status: "in_progress" }),
    });
    renderDesk("/tickets/t1");
    await user.click(await screen.findByRole("button", { name: "Non, ce n'est pas résolu" }));
    expect(await screen.findByRole("region", { name: "Où en est ma demande" })).toHaveTextContent("En cours de traitement");
    expect(callsTo(mock, "POST /api/v1/tickets/t1/reopen")).toHaveLength(1);
    expect(screen.getByLabelText("Ajouter une information")).toBeInTheDocument();
  });

  it("autorise de rouvrir une demande clôturée depuis moins de 7 jours", async () => {
    apiAs(CUSTOMER, { [GET]: () => json(200, makeTicket({ status: "closed", assigned_agent_id: "a-1", closed_at: at(-2 * 24 * 60) })) });
    renderDesk("/tickets/t1");
    expect(await screen.findByRole("button", { name: "Rouvrir la demande" })).toBeEnabled();
    expect(screen.queryByLabelText("Ajouter une information")).not.toBeInTheDocument();
  });

  it("oriente vers une nouvelle demande après 7 jours de clôture", async () => {
    apiAs(CUSTOMER, { [GET]: () => json(200, makeTicket({ status: "closed", assigned_agent_id: "a-1", closed_at: at(-10 * 24 * 60) })) });
    renderDesk("/tickets/t1");
    expect(await screen.findByRole("link", { name: "Créer une nouvelle demande" })).toHaveAttribute("href", "/tickets/new");
    expect(screen.queryByRole("button", { name: "Rouvrir la demande" })).not.toBeInTheDocument();
  });

  it("explique le refus du serveur et recharge l'état", async () => {
    const user = userEvent.setup();
    let reads = 0;
    apiAs(CUSTOMER, {
      [GET]: () => {
        reads += 1;
        return json(200, makeTicket(reads === 1 ? { status: "resolved", assigned_agent_id: "a-1" } : { status: "closed", closed_at: at(-1) }));
      },
      "POST /api/v1/tickets/t1/reopen": () => apiError(409, "REOPEN_WINDOW_EXPIRED"),
    });
    renderDesk("/tickets/t1");
    await user.click(await screen.findByRole("button", { name: "Non, ce n'est pas résolu" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("plus de 7 jours");
    expect(await screen.findByText("Demande clôturée")).toBeInTheDocument();
  });

  it("dit quand la demande a été créée par l'assistant et renvoie vers la conversation", async () => {
    apiAs(CUSTOMER, { [GET]: () => json(200, makeTicket({ created_by_ai: true, conversation_id: "conv-9" })) });
    renderDesk("/tickets/t1");
    const link = await screen.findByRole("link", { name: "votre conversation" });
    expect(link).toHaveAttribute("href", "/chat/conv-9");
    expect(screen.getByText(/créée par l'assistant/)).toBeInTheDocument();
  });

  it("explique quand la demande n'est pas accessible", async () => {
    apiAs(CUSTOMER, { "GET /api/v1/tickets/zzz": () => apiError(404, "TICKET_NOT_FOUND") });
    renderDesk("/tickets/zzz");
    expect(await screen.findByRole("alert")).toHaveTextContent("n'existe pas ou n'est plus accessible");
    expect(screen.getByRole("link", { name: "Retour à mes demandes" })).toHaveAttribute("href", "/tickets");
  });
});
