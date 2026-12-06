import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { apiError, callsTo, json, makeUser, mockApi, tokens } from "../test/helpers";
import { ApiError, onSessionEvent, request, session } from "./client";

const REFRESH = "POST /api/v1/auth/refresh";

beforeEach(() => {
  localStorage.clear();
  session.clear();
});
afterEach(() => vi.unstubAllGlobals());

describe("request", () => {
  it("renvoie le JSON et envoie le jeton d'accès", async () => {
    session.setTokens("access-1", "refresh-1");
    const mock = mockApi({ "GET /api/v1/tickets": () => json(200, { total: 0 }) });
    await expect(request("/api/v1/tickets")).resolves.toEqual({ total: 0 });
    const headers = (mock.mock.calls[0][1] as RequestInit).headers as Record<string, string>;
    expect(headers.Authorization).toBe("Bearer access-1");
  });

  it("n'envoie pas de jeton sur les routes publiques", async () => {
    session.setTokens("access-1", "refresh-1");
    const mock = mockApi({ "POST /api/v1/auth/login": () => json(200, {}) });
    await request("/api/v1/auth/login", { method: "POST", body: { a: 1 }, auth: false });
    const headers = (mock.mock.calls[0][1] as RequestInit).headers as Record<string, string>;
    expect(headers.Authorization).toBeUndefined();
    expect(headers["Content-Type"]).toBe("application/json");
  });

  it("convertit l'enveloppe d'erreur de l'API en ApiError", async () => {
    mockApi({ "GET /x": () => apiError(409, "TICKET_INVALID_TRANSITION", "Transition refusée") });
    const error = await request("/x").catch((e) => e);
    expect(error).toBeInstanceOf(ApiError);
    expect(error).toMatchObject({ status: 409, code: "TICKET_INVALID_TRANSITION", correlationId: "abc123" });
  });

  it("gère une réponse 204 sans corps", async () => {
    mockApi({ "POST /x": () => new Response(null, { status: 204 }) });
    await expect(request("/x", { method: "POST" })).resolves.toBeUndefined();
  });

  it("signale une panne réseau avec un code dédié", async () => {
    vi.stubGlobal("fetch", vi.fn().mockRejectedValue(new TypeError("Failed to fetch")));
    await expect(request("/x")).rejects.toMatchObject({ code: "NETWORK_ERROR", status: 0 });
  });

  it("gère une erreur sans enveloppe JSON", async () => {
    mockApi({ "GET /x": () => new Response("<html>Bad gateway</html>", { status: 502 }) });
    await expect(request("/x")).rejects.toMatchObject({ status: 502, code: "HTTP_502" });
  });
});

describe("rafraîchissement de session", () => {
  it("rafraîchit puis rejoue la requête une seule fois quand le jeton a expiré", async () => {
    session.setTokens("access-old", "refresh-old");
    let attempts = 0;
    const mock = mockApi({
      "GET /api/v1/tickets": (_url, init) => {
        attempts++;
        const auth = (init.headers as Record<string, string>).Authorization;
        return auth === "Bearer access-new" ? json(200, { ok: true }) : apiError(401, "TOKEN_EXPIRED");
      },
      [REFRESH]: () => json(200, tokens(makeUser(), "new")),
    });
    await expect(request("/api/v1/tickets")).resolves.toEqual({ ok: true });
    expect(attempts).toBe(2);
    expect(callsTo(mock, REFRESH)).toHaveLength(1);
    expect(session.getRefreshToken()).toBe("refresh-new"); // le jeton rotatif est remplacé
  });

  it("partage un seul rafraîchissement entre requêtes simultanées", async () => {
    session.setTokens("access-old", "refresh-old");
    const mock = mockApi({
      "GET /a": (_u, init) =>
        (init.headers as Record<string, string>).Authorization === "Bearer access-new" ? json(200, "a") : apiError(401, "TOKEN_EXPIRED"),
      "GET /b": (_u, init) =>
        (init.headers as Record<string, string>).Authorization === "Bearer access-new" ? json(200, "b") : apiError(401, "TOKEN_EXPIRED"),
      [REFRESH]: async () => {
        await new Promise((r) => setTimeout(r, 10));
        return json(200, tokens(makeUser(), "new"));
      },
    });
    await expect(Promise.all([request("/a"), request("/b")])).resolves.toEqual(["a", "b"]);
    expect(callsTo(mock, REFRESH)).toHaveLength(1); // un second appel aurait invalidé le jeton à usage unique
  });

  it("termine la session quand le rafraîchissement est refusé", async () => {
    session.setTokens("access-old", "refresh-old");
    const expired = vi.fn();
    const off = onSessionEvent((event) => event === "expired" && expired());
    mockApi({
      "GET /x": () => apiError(401, "TOKEN_EXPIRED"),
      [REFRESH]: () => apiError(401, "REFRESH_TOKEN_REUSED"),
    });
    await expect(request("/x")).rejects.toMatchObject({ code: "TOKEN_EXPIRED" });
    expect(expired).toHaveBeenCalledOnce();
    expect(session.hasRefreshToken()).toBe(false);
    off();
  });

  it("conserve le jeton si le réseau est coupé pendant le rafraîchissement", async () => {
    session.setTokens("access-old", "refresh-old");
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string) => {
        if (String(url).includes("/auth/refresh")) throw new TypeError("offline");
        return apiError(401, "TOKEN_EXPIRED");
      }),
    );
    await expect(request("/x")).rejects.toMatchObject({ code: "TOKEN_EXPIRED" });
    expect(session.getRefreshToken()).toBe("refresh-old");
  });

  it("ne rejoue pas indéfiniment : un deuxième 401 est renvoyé tel quel", async () => {
    session.setTokens("access-old", "refresh-old");
    const mock = mockApi({
      "GET /x": () => apiError(401, "TOKEN_EXPIRED"),
      [REFRESH]: () => json(200, tokens(makeUser(), "new")),
    });
    await expect(request("/x")).rejects.toMatchObject({ code: "TOKEN_EXPIRED" });
    expect(callsTo(mock, "GET /x")).toHaveLength(2);
  });

  it("ne tente aucun rafraîchissement sans jeton de rafraîchissement", async () => {
    const mock = mockApi({ "GET /x": () => apiError(401, "NOT_AUTHENTICATED") });
    await expect(request("/x")).rejects.toMatchObject({ code: "NOT_AUTHENTICATED" });
    expect(callsTo(mock, REFRESH)).toHaveLength(0);
  });
});
