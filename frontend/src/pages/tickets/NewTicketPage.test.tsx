import { screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { session } from "../../api/client";
import { apiError, callsTo, json, makeUser } from "../../test/helpers";
import { apiAs, makeTicket, renderDesk } from "../desk/ticketTestKit";

const CREATE = "POST /api/v1/tickets";
const CUSTOMER = makeUser("customer", { id: "u-c" });

async function fill(user: ReturnType<typeof userEvent.setup>) {
  await user.type(screen.getByLabelText("Sujet"), "Imprimante en panne");
  await waitFor(() => expect(screen.getByRole("option", { name: "Problème technique" })).toBeInTheDocument());
  await user.selectOptions(screen.getByLabelText("Catégorie"), "1");
  await user.type(screen.getByLabelText("Description"), "Elle ne démarre plus.");
}

beforeEach(() => {
  localStorage.clear();
  session.clear();
});
afterEach(() => vi.unstubAllGlobals());

describe("nouvelle demande", () => {
  it("vérifie les champs avant d'appeler l'API", async () => {
    const user = userEvent.setup();
    const mock = apiAs(CUSTOMER, { [CREATE]: () => json(201, makeTicket()) });
    renderDesk("/tickets/new");
    await user.click(await screen.findByRole("button", { name: "Envoyer la demande" }));
    expect(screen.getByText("Indiquez un sujet d'au moins 3 caractères.")).toBeInTheDocument();
    expect(screen.getByText("Choisissez une catégorie.")).toBeInTheDocument();
    expect(screen.getByText("Décrivez votre demande.")).toBeInTheDocument();
    expect(callsTo(mock, CREATE)).toHaveLength(0);
  });

  it("propose les catégories en français", async () => {
    apiAs(CUSTOMER, {});
    renderDesk("/tickets/new");
    await waitFor(() => expect(screen.getByRole("option", { name: "Facturation" })).toBeInTheDocument());
    expect(screen.queryByRole("option", { name: "Billing" })).not.toBeInTheDocument();
  });

  it("crée la demande sans priorité ni identité client, puis ouvre son détail", async () => {
    const user = userEvent.setup();
    const mock = apiAs(CUSTOMER, {
      [CREATE]: () => json(201, makeTicket()),
      "GET /api/v1/tickets/t1": () => json(200, makeTicket()),
    });
    const router = renderDesk("/tickets/new");
    await screen.findByRole("heading", { name: "Nouvelle demande" });
    await fill(user);
    await user.click(screen.getByRole("button", { name: "Envoyer la demande" }));
    await waitFor(() => expect(router.state.location.pathname).toBe("/tickets/t1"));
    expect(JSON.parse(String((callsTo(mock, CREATE)[0][1] as RequestInit).body))).toEqual({
      subject: "Imprimante en panne",
      description: "Elle ne démarre plus.",
      category_id: 1,
    });
  });

  it("signale un doublon probable et laisse choisir de créer quand même", async () => {
    const user = userEvent.setup();
    let attempts = 0;
    const mock = apiAs(CUSTOMER, {
      [CREATE]: () => {
        attempts += 1;
        return attempts === 1
          ? apiError(409, "TICKET_DUPLICATE_SUSPECTED", "Un ticket similaire existe déjà (TCK-2026-000042).")
          : json(201, makeTicket());
      },
      "GET /api/v1/tickets/t1": () => json(200, makeTicket()),
    });
    const router = renderDesk("/tickets/new");
    await screen.findByRole("heading", { name: "Nouvelle demande" });
    await fill(user);
    await user.click(screen.getByRole("button", { name: "Envoyer la demande" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("TCK-2026-000042");
    await user.click(screen.getByRole("button", { name: "Créer quand même" }));
    await waitFor(() => expect(router.state.location.pathname).toBe("/tickets/t1"));
    expect(JSON.parse(String((callsTo(mock, CREATE)[1][1] as RequestInit).body)).allow_duplicate).toBe(true);
  });

  it("affiche l'erreur du serveur et garde la saisie", async () => {
    const user = userEvent.setup();
    apiAs(CUSTOMER, { [CREATE]: () => apiError(500, "INTERNAL_ERROR") });
    renderDesk("/tickets/new");
    await screen.findByRole("heading", { name: "Nouvelle demande" });
    await fill(user);
    await user.click(screen.getByRole("button", { name: "Envoyer la demande" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("Le serveur a rencontré une erreur");
    expect(screen.getByLabelText("Sujet")).toHaveValue("Imprimante en panne");
    expect(screen.getByRole("button", { name: "Envoyer la demande" })).toBeEnabled();
  });
});
