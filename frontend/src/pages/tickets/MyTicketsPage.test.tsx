import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { session } from "../../api/client";
import { apiError, callsTo, makeUser } from "../../test/helpers";
import { apiAs, listOf, makeTicket, params, renderDesk } from "../desk/ticketTestKit";

const LIST = "GET /api/v1/tickets";
const CUSTOMER = makeUser("customer", { id: "u-c" });

beforeEach(() => {
  localStorage.clear();
  session.clear();
});
afterEach(() => vi.unstubAllGlobals());

describe("Mes demandes", () => {
  it("affiche chaque demande avec un vocabulaire client et signale celles qui attendent le client", async () => {
    apiAs(CUSTOMER, {
      [LIST]: listOf([
        makeTicket({ id: "t1", subject: "Imprimante en panne", status: "pending_internal", priority: "critical", assigned_agent_id: "a-1" }),
        makeTicket({ id: "t2", reference: "TCK-2026-000002", subject: "Facture erronée", status: "pending_customer" }),
        makeTicket({ id: "t3", reference: "TCK-2026-000003", subject: "Colis arrivé", status: "resolved" }),
      ]),
    });
    renderDesk("/tickets");
    const internal = await screen.findByRole("link", { name: /Imprimante en panne/ });
    // « attente interne » n'existe pas pour un client ; ni priorité, ni SLA, ni agent
    expect(within(internal).getByText("En cours de traitement")).toBeInTheDocument();
    expect(within(internal).queryByText(/interne|critique|SLA|Au tour/i)).not.toBeInTheDocument();
    expect(within(internal).queryByText("À vous d'agir")).not.toBeInTheDocument();
    const waiting = screen.getByRole("link", { name: /Facture erronée/ });
    expect(within(waiting).getByText("Réponse attendue de votre part")).toBeInTheDocument();
    expect(within(waiting).getByText("À vous d'agir")).toBeInTheDocument();
    const resolved = screen.getByRole("link", { name: /Colis arrivé/ });
    expect(within(resolved).getByText("Résolue")).toBeInTheDocument();
    expect(within(resolved).getByText("À vous d'agir")).toBeInTheDocument();
    expect(within(waiting).getByText(/Problème technique/)).toBeInTheDocument();
  });

  it("filtre par état et revient à la première page", async () => {
    const user = userEvent.setup();
    const mock = apiAs(CUSTOMER, { [LIST]: listOf([makeTicket()], 45) });
    renderDesk("/tickets?page=3");
    await screen.findByText("Page 3 sur 3");
    await user.selectOptions(screen.getByLabelText("Afficher"), "pending_customer");
    await waitFor(() => {
      const calls = callsTo(mock, LIST);
      const p = params(String(calls[calls.length - 1][0]));
      expect(p.get("status")).toBe("pending_customer");
      expect(p.get("page")).toBe("1");
    });
  });

  it("pagine", async () => {
    const user = userEvent.setup();
    const mock = apiAs(CUSTOMER, { [LIST]: listOf([makeTicket()], 45) });
    renderDesk("/tickets");
    await screen.findByText("Page 1 sur 3");
    await user.click(screen.getByRole("button", { name: "Suivant" }));
    await waitFor(() => {
      const calls = callsTo(mock, LIST);
      expect(params(String(calls[calls.length - 1][0])).get("page")).toBe("2");
    });
  });

  it("guide un nouveau client vers l'assistant et la création d'une demande", async () => {
    apiAs(CUSTOMER, { [LIST]: listOf([]) });
    renderDesk("/tickets");
    expect(await screen.findByText("Vous n'avez pas encore de demande.")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "l'assistant" })).toHaveAttribute("href", "/chat");
    expect(screen.getByRole("link", { name: "Nouvelle demande" })).toHaveAttribute("href", "/tickets/new");
  });

  it("ouvre le détail d'une demande", async () => {
    const user = userEvent.setup();
    apiAs(CUSTOMER, { [LIST]: listOf([makeTicket()]), "GET /api/v1/tickets/t1": () => apiError(500, "INTERNAL_ERROR") });
    const router = renderDesk("/tickets");
    await user.click(await screen.findByRole("link", { name: /Imprimante/ }));
    expect(router.state.location.pathname).toBe("/tickets/t1");
  });

  it("affiche l'erreur de chargement", async () => {
    apiAs(CUSTOMER, { [LIST]: () => apiError(500, "INTERNAL_ERROR") });
    renderDesk("/tickets");
    expect(await screen.findByRole("alert")).toBeInTheDocument();
  });

  it("ferme l'accès de l'écran du personnel à un client", async () => {
    apiAs(CUSTOMER, { [LIST]: listOf([]) });
    renderDesk("/desk/tickets");
    expect(await screen.findByRole("heading", { name: "Accès refusé" })).toBeInTheDocument();
  });
});
