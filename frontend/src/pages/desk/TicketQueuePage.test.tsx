import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { session } from "../../api/client";
import { apiError, callsTo, makeUser } from "../../test/helpers";
import { apiAs, at, listOf, makeTicket, params, renderDesk } from "./ticketTestKit";

const LIST = "GET /api/v1/tickets";
const AGENT = makeUser("support_agent", { id: "u-agent", agent_id: "a-1" });
const ADMIN = makeUser("admin", { id: "u-admin" });

function lastListParams(mock: ReturnType<typeof apiAs>) {
  const calls = callsTo(mock, LIST);
  return params(String(calls[calls.length - 1][0]));
}

beforeEach(() => {
  localStorage.clear();
  session.clear();
});
afterEach(() => vi.unstubAllGlobals());

describe("file de tickets", () => {
  it("affiche chaque ticket avec son statut, sa priorité, à qui le tour et son SLA", async () => {
    apiAs(AGENT, {
      [LIST]: listOf([
        makeTicket({ id: "t1", reference: "TCK-2026-000001", subject: "Imprimante en panne", priority: "critical", sla: { first_response_due_at: null, resolution_due_at: at(-120), first_response_at: null, state: "breached" } }),
        makeTicket({ id: "t2", reference: "TCK-2026-000002", subject: "Facture erronée", status: "pending_customer", assigned_agent_id: "a-1", assigned_agent_name: "agent1@example.com", created_by_ai: true }),
      ]),
    });
    renderDesk("/desk/tickets");
    const first = await screen.findByRole("link", { name: /Imprimante en panne/ });
    expect(within(first).getByText("Ouvert")).toBeInTheDocument();
    expect(within(first).getByText("Priorité critique")).toBeInTheDocument();
    expect(within(first).getByText("Au tour de l'équipe")).toBeInTheDocument();
    expect(within(first).getByText("SLA dépassé")).toBeInTheDocument();
    expect(within(first).getByText("Non assigné")).toBeInTheDocument();
    expect(within(first).getByText(/échéance dépassée de 2 h/)).toBeInTheDocument();
    const second = screen.getByRole("link", { name: /Facture erronée/ });
    expect(within(second).getByText("En attente du client")).toBeInTheDocument();
    expect(within(second).getByText("Au tour du client")).toBeInTheDocument();
    expect(within(second).getByText("agent1@example.com")).toBeInTheDocument();
    expect(within(second).getByText(/créé par l'assistant/)).toBeInTheDocument();
    expect(screen.getByText("2 demandes")).toBeInTheDocument();
  });

  it("trie par échéance par défaut et demande 20 tickets par page", async () => {
    const mock = apiAs(AGENT, { [LIST]: listOf([]) });
    renderDesk("/desk/tickets");
    await screen.findByText(/Aucune demande pour l'instant/);
    const p = lastListParams(mock);
    expect(p.get("sort")).toBe("due");
    expect(p.get("page_size")).toBe("20");
    expect(p.get("page")).toBe("1");
  });

  it("filtre par portée : mes tickets puis non assignés", async () => {
    const user = userEvent.setup();
    const mock = apiAs(AGENT, { [LIST]: listOf([makeTicket()]) });
    const router = renderDesk("/desk/tickets");
    await screen.findByRole("link", { name: /Imprimante/ });
    await user.click(screen.getByRole("button", { name: "Mes tickets" }));
    await waitFor(() => expect(lastListParams(mock).get("agent_id")).toBe("a-1"));
    expect(router.state.location.search).toContain("scope=mine");
    await user.click(screen.getByRole("button", { name: "Non assignés" }));
    await waitFor(() => expect(lastListParams(mock).get("unassigned")).toBe("true"));
    expect(lastListParams(mock).get("agent_id")).toBeNull();
    expect(screen.getByRole("button", { name: "Non assignés" })).toHaveAttribute("aria-pressed", "true");
  });

  it("n'offre pas « Mes tickets » à un admin (il n'a pas de profil agent)", async () => {
    apiAs(ADMIN, { [LIST]: listOf([]) });
    renderDesk("/desk/tickets");
    await screen.findByText(/Aucune demande pour l'instant/);
    expect(screen.queryByRole("button", { name: "Mes tickets" })).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Non assignés" })).toBeInTheDocument();
  });

  it("applique les filtres statut, priorité, catégorie et tri, et les garde dans l'URL", async () => {
    const user = userEvent.setup();
    const mock = apiAs(AGENT, { [LIST]: listOf([makeTicket()]) });
    const router = renderDesk("/desk/tickets");
    await screen.findByRole("link", { name: /Imprimante/ });
    await user.selectOptions(screen.getByLabelText("Statut"), "in_progress");
    await user.selectOptions(screen.getByLabelText("Priorité"), "high");
    await waitFor(() => expect(screen.getByRole("option", { name: "Facturation" })).toBeInTheDocument());
    await user.selectOptions(screen.getByLabelText("Catégorie"), "3");
    await user.selectOptions(screen.getByLabelText("Trier par"), "oldest");
    await waitFor(() => {
      const p = lastListParams(mock);
      expect(p.get("status")).toBe("in_progress");
      expect(p.get("priority")).toBe("high");
      expect(p.get("category_id")).toBe("3");
      expect(p.get("sort")).toBe("oldest");
    });
    expect(router.state.location.search).toContain("status=in_progress");
  });

  it("relit les filtres de l'URL au chargement, dont la recherche venant d'un dossier d'escalade", async () => {
    const mock = apiAs(AGENT, { [LIST]: listOf([makeTicket()]) });
    renderDesk("/desk/tickets?q=TCK-2026-000123&status=open");
    await screen.findByRole("link", { name: /Imprimante/ });
    const p = lastListParams(mock);
    expect(p.get("q")).toBe("TCK-2026-000123");
    expect(p.get("status")).toBe("open");
    expect(screen.getByLabelText("Rechercher")).toHaveValue("TCK-2026-000123");
  });

  it("attend la fin de la saisie avant de chercher", async () => {
    const user = userEvent.setup();
    const mock = apiAs(AGENT, { [LIST]: listOf([makeTicket()]) });
    renderDesk("/desk/tickets");
    await screen.findByRole("link", { name: /Imprimante/ });
    const before = callsTo(mock, LIST).length;
    await user.type(screen.getByLabelText("Rechercher"), "facture");
    expect(callsTo(mock, LIST).length).toBe(before); // rien tant que la frappe continue
    await waitFor(() => expect(lastListParams(mock).get("q")).toBe("facture"));
    expect(callsTo(mock, LIST).length).toBe(before + 1);
  });

  it("propose de réinitialiser quand aucun ticket ne correspond", async () => {
    const user = userEvent.setup();
    const mock = apiAs(AGENT, { [LIST]: listOf([]) });
    renderDesk("/desk/tickets?status=closed");
    expect(await screen.findByText("Aucune demande ne correspond à ces filtres.")).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Réinitialiser les filtres" }));
    await waitFor(() => expect(lastListParams(mock).get("status")).toBeNull());
    expect(await screen.findByText("Aucune demande pour l'instant.")).toBeInTheDocument();
  });

  it("pagine", async () => {
    const user = userEvent.setup();
    const mock = apiAs(AGENT, { [LIST]: listOf([makeTicket()], 45) });
    renderDesk("/desk/tickets");
    expect(await screen.findByText("Page 1 sur 3")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Précédent" })).toBeDisabled();
    await user.click(screen.getByRole("button", { name: "Suivant" }));
    await waitFor(() => expect(lastListParams(mock).get("page")).toBe("2"));
    expect(await screen.findByText("Page 2 sur 3")).toBeInTheDocument();
  });

  it("revient à la page 1 quand un filtre change", async () => {
    const user = userEvent.setup();
    const mock = apiAs(AGENT, { [LIST]: listOf([makeTicket()], 45) });
    renderDesk("/desk/tickets?page=3");
    await screen.findByText("Page 3 sur 3");
    await user.selectOptions(screen.getByLabelText("Priorité"), "low");
    await waitFor(() => expect(lastListParams(mock).get("page")).toBe("1"));
  });

  it("ouvre le détail d'un ticket", async () => {
    const user = userEvent.setup();
    apiAs(AGENT, { [LIST]: listOf([makeTicket()]), "GET /api/v1/tickets/t1": () => new Response(null, { status: 500 }) });
    const router = renderDesk("/desk/tickets");
    await user.click(await screen.findByRole("link", { name: /Imprimante/ }));
    expect(router.state.location.pathname).toBe("/desk/tickets/t1");
  });

  it("affiche l'erreur de chargement", async () => {
    apiAs(AGENT, { [LIST]: () => apiError(500, "INTERNAL_ERROR") });
    renderDesk("/desk/tickets");
    expect(await screen.findByRole("alert")).toBeInTheDocument();
  });
});
