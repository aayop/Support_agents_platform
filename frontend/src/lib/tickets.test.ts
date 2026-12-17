import { describe, expect, it } from "vitest";
import { availableActions, categoryLabel, CUSTOMER_STATUS_VIEW, customerActions, customerTurnOf, formatDue, turnOf } from "./tickets";

const NOW = new Date("2026-12-16T12:00:00Z");
const base = { assigned_agent_id: "a-1", closed_at: null };

describe("turnOf : à qui le tour", () => {
  it("se déduit du statut", () => {
    expect(turnOf({ status: "in_progress", assigned_agent_id: "a-1" }).turn).toBe("agent");
    expect(turnOf({ status: "pending_customer", assigned_agent_id: "a-1" }).turn).toBe("customer");
    expect(turnOf({ status: "resolved", assigned_agent_id: "a-1" }).turn).toBe("customer");
    expect(turnOf({ status: "pending_internal", assigned_agent_id: "a-1" }).turn).toBe("team");
    expect(turnOf({ status: "closed", assigned_agent_id: "a-1" }).turn).toBe("none");
  });

  it("distingue un ticket ouvert assigné ou non", () => {
    expect(turnOf({ status: "open", assigned_agent_id: null }).turn).toBe("team");
    expect(turnOf({ status: "open", assigned_agent_id: "a-1" }).turn).toBe("agent");
  });
});

describe("availableActions : reflet de la matrice du serveur", () => {
  const targets = (status: Parameters<typeof availableActions>[0]["status"], role: "support_agent" | "admin") =>
    availableActions({ ...base, status }, role, NOW).map((a) => a.target);

  it("propose à l'agent les transitions de son rôle", () => {
    expect(targets("open", "support_agent")).toEqual(["in_progress", "pending_internal"]);
    expect(targets("in_progress", "support_agent")).toEqual(["pending_customer", "pending_internal", "resolved"]);
    expect(targets("resolved", "support_agent")).toEqual(["closed", "in_progress"]);
  });

  it("réserve à l'admin la clôture d'un ticket ouvert ou en attente du client", () => {
    expect(targets("open", "admin")).toContain("closed");
    expect(targets("pending_customer", "admin")).toContain("closed");
    expect(targets("pending_customer", "support_agent")).not.toContain("closed");
  });

  it("n'offre rien à un client", () => {
    expect(availableActions({ ...base, status: "resolved" }, "customer", NOW)).toEqual([]);
  });

  it("exige une note pour résoudre et choisit le bon appel", () => {
    const actions = availableActions({ ...base, status: "in_progress" }, "support_agent", NOW);
    expect(actions.find((a) => a.target === "resolved")).toMatchObject({ needsNote: true, kind: "resolve" });
    expect(availableActions({ ...base, status: "resolved" }, "support_agent", NOW).map((a) => a.kind)).toEqual(["close", "reopen"]);
  });

  it("bloque le démarrage d'un ticket non assigné pour un admin sans profil agent", () => {
    const [start] = availableActions({ status: "open", assigned_agent_id: null, closed_at: null }, "admin", NOW);
    expect(start.blocked).toMatch(/Assignez d'abord/);
    const [agentStart] = availableActions({ status: "open", assigned_agent_id: null, closed_at: null }, "support_agent", NOW);
    expect(agentStart.blocked).toBeUndefined();
  });

  it("bloque la réouverture après 7 jours", () => {
    const recent = availableActions({ ...base, status: "closed", closed_at: "2026-12-12T12:00:00Z" }, "support_agent", NOW);
    const old = availableActions({ ...base, status: "closed", closed_at: "2026-12-01T12:00:00Z" }, "support_agent", NOW);
    expect(recent[0].blocked).toBeUndefined();
    expect(old[0].blocked).toMatch(/7 jours/);
  });
});

describe("formatDue", () => {
  it("dit si l'échéance est devant ou derrière", () => {
    expect(formatDue("2026-12-16T15:00:00Z", NOW)).toBe("dans 3 h");
    expect(formatDue("2026-12-16T10:00:00Z", NOW)).toBe("dépassée de 2 h");
    expect(formatDue("2026-12-16T12:20:00Z", NOW)).toBe("dans 20 min");
    expect(formatDue(null, NOW)).toBeNull();
  });
});

describe("categoryLabel", () => {
  it("traduit les catégories par défaut et garde les autres", () => {
    expect(categoryLabel({ name: "Billing" })).toBe("Facturation");
    expect(categoryLabel({ name: "Sur mesure" })).toBe("Sur mesure");
  });
});

describe("vue client", () => {
  it("n'expose aucune notion interne dans les statuts", () => {
    expect(CUSTOMER_STATUS_VIEW.pending_internal.label).toBe(CUSTOMER_STATUS_VIEW.in_progress.label);
    expect(Object.values(CUSTOMER_STATUS_VIEW).some((v) => /interne/i.test(v.label))).toBe(false);
  });

  it("dit au client quand c'est à lui d'agir", () => {
    expect(customerTurnOf("pending_customer").yourTurn).toBe(true);
    expect(customerTurnOf("resolved").yourTurn).toBe(true);
    expect(customerTurnOf("in_progress").yourTurn).toBe(false);
    expect(customerTurnOf("pending_internal").yourTurn).toBe(false);
    expect(customerTurnOf("closed").yourTurn).toBe(false);
  });

  it("limite les actions du client selon l'état", () => {
    expect(customerActions({ status: "open", closed_at: null }, NOW)).toMatchObject({ canReply: true, canConfirm: false, canReopen: false });
    expect(customerActions({ status: "resolved", closed_at: null }, NOW)).toMatchObject({ canReply: false, canConfirm: true, canReopen: true });
    expect(customerActions({ status: "closed", closed_at: "2026-12-14T12:00:00Z" }, NOW)).toMatchObject({ canReply: false, canReopen: true, reopenExpired: false });
    expect(customerActions({ status: "closed", closed_at: "2026-12-01T12:00:00Z" }, NOW)).toMatchObject({ canReopen: false, reopenExpired: true });
  });
});
