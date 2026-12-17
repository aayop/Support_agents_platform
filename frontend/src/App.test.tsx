import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { QueryClientProvider } from "@tanstack/react-query";
import { MemoryRouter } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { session } from "./api/client";
import type { Role } from "./api/types";
import App from "./App";
import { createQueryClient } from "./queryClient";
import { AuthProvider } from "./auth/AuthContext";
import { apiError, callsTo, json, makeUser, mockApi, tokens } from "./test/helpers";

const LOGIN = "POST /api/v1/auth/login";
const REGISTER = "POST /api/v1/auth/register";
const REFRESH = "POST /api/v1/auth/refresh";
const LOGOUT = "POST /api/v1/auth/logout";

function renderApp(route = "/") {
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

async function signIn(user: ReturnType<typeof userEvent.setup>, email = "sara@example.com", password = "Motdepasse123") {
  await user.type(screen.getByLabelText("Adresse email"), email);
  await user.type(screen.getByLabelText("Mot de passe"), password);
  await user.click(screen.getByRole("button", { name: "Se connecter" }));
}

function loginAs(role: Role) {
  return mockApi({
    [LOGIN]: () => json(200, tokens(makeUser(role))),
    "GET /api/v1/conversations": () => json(200, { items: [], total: 0, page: 1, page_size: 100 }),
  });
}

beforeEach(() => {
  localStorage.clear();
  session.clear();
});
afterEach(() => vi.unstubAllGlobals());

describe("accès et redirections", () => {
  it("renvoie un visiteur anonyme vers la connexion", async () => {
    mockApi({});
    renderApp("/chat");
    expect(await screen.findByRole("heading", { name: "Connexion" })).toBeInTheDocument();
  });

  it("renvoie aussi vers la connexion pour une adresse inconnue quand on n'est pas connecté", async () => {
    mockApi({});
    renderApp("/nimporte-quoi");
    expect(await screen.findByRole("heading", { name: "Connexion" })).toBeInTheDocument();
  });

  it("affiche la page introuvable à un utilisateur connecté", async () => {
    loginAs("customer");
    const user = userEvent.setup();
    renderApp("/nimporte-quoi");
    await signIn(user);
    expect(await screen.findByRole("heading", { name: "Page introuvable" })).toBeInTheDocument();
  });
});

describe("connexion", () => {
  it("connecte un client et l'envoie vers l'assistant", async () => {
    const mock = loginAs("customer");
    const user = userEvent.setup();
    renderApp("/login");
    await signIn(user);

    expect(await screen.findByRole("heading", { name: "Assistant" })).toBeInTheDocument();
    expect(JSON.parse((callsTo(mock, LOGIN)[0][1] as RequestInit).body as string)).toEqual({
      email: "sara@example.com",
      password: "Motdepasse123",
    });
    expect(session.getRefreshToken()).toBe("refresh-1");
  });

  it("envoie un agent vers la file de demandes", async () => {
    loginAs("support_agent");
    const user = userEvent.setup();
    renderApp("/login");
    await signIn(user, "agent@example.com");
    expect(await screen.findByRole("heading", { name: "Demandes" })).toBeInTheDocument();
  });

  it("revient à la page demandée avant la connexion", async () => {
    loginAs("customer");
    const user = userEvent.setup();
    renderApp("/tickets");
    await signIn(user);
    expect(await screen.findByRole("heading", { name: "Mes demandes" })).toBeInTheDocument();
  });

  it("affiche un message clair pour des identifiants incorrects", async () => {
    mockApi({ [LOGIN]: () => apiError(401, "INVALID_CREDENTIALS") });
    const user = userEvent.setup();
    renderApp("/login");
    await signIn(user);
    expect(await screen.findByRole("alert")).toHaveTextContent("Email ou mot de passe incorrect.");
    expect(screen.getByRole("heading", { name: "Connexion" })).toBeInTheDocument();
    expect(session.hasRefreshToken()).toBe(false);
  });

  it("prévient quand le compte est verrouillé", async () => {
    mockApi({ [LOGIN]: () => apiError(429, "ACCOUNT_TEMPORARILY_LOCKED") });
    const user = userEvent.setup();
    renderApp("/login");
    await signIn(user);
    expect(await screen.findByRole("alert")).toHaveTextContent("15 minutes");
  });

  it("explique quoi faire quand l'API est injoignable", async () => {
    vi.stubGlobal("fetch", vi.fn().mockRejectedValue(new TypeError("Failed to fetch")));
    const user = userEvent.setup();
    renderApp("/login");
    await signIn(user);
    expect(await screen.findByRole("alert")).toHaveTextContent("Impossible de joindre le serveur");
  });

  it("valide les champs avant d'appeler l'API", async () => {
    const mock = mockApi({});
    const user = userEvent.setup();
    renderApp("/login");
    await user.type(screen.getByLabelText("Adresse email"), "pas-un-email");
    await user.click(screen.getByRole("button", { name: "Se connecter" }));
    expect(screen.getByText("Saisissez une adresse email valide.")).toBeInTheDocument();
    expect(screen.getByText("Saisissez votre mot de passe.")).toBeInTheDocument();
    expect(mock).not.toHaveBeenCalled();
  });

  it("permet d'afficher le mot de passe", async () => {
    mockApi({});
    const user = userEvent.setup();
    renderApp("/login");
    const field = screen.getByLabelText("Mot de passe");
    expect(field).toHaveAttribute("type", "password");
    await user.click(screen.getByRole("button", { name: "Afficher" }));
    expect(field).toHaveAttribute("type", "text");
  });
});

describe("rôles et navigation", () => {
  it("refuse l'accès d'un client à l'espace agent", async () => {
    session.setTokens("stale", "refresh-0");
    mockApi({ [REFRESH]: () => json(200, tokens(makeUser("customer"), "2")) });
    renderApp("/desk/tickets");
    expect(await screen.findByRole("heading", { name: "Accès refusé" })).toBeInTheDocument();
  });

  it("montre la base de connaissances aux administrateurs seulement", async () => {
    loginAs("admin");
    const user = userEvent.setup();
    const { unmount } = renderApp("/login");
    await signIn(user, "admin@example.com");
    expect(await screen.findByRole("link", { name: "Base de connaissances" })).toBeInTheDocument();
    unmount();

    session.clear();
    loginAs("support_agent");
    renderApp("/login");
    await signIn(userEvent.setup(), "agent@example.com");
    await screen.findByRole("heading", { name: "Demandes" });
    expect(screen.queryByRole("link", { name: "Base de connaissances" })).not.toBeInTheDocument();
  });

  it("refuse l'espace administrateur à un agent", async () => {
    session.setTokens("stale", "refresh-0");
    mockApi({ [REFRESH]: () => json(200, tokens(makeUser("support_agent"), "2")) });
    renderApp("/admin/knowledge");
    expect(await screen.findByRole("heading", { name: "Accès refusé" })).toBeInTheDocument();
  });

  it("indique la page courante dans la navigation", async () => {
    loginAs("customer");
    const user = userEvent.setup();
    renderApp("/login");
    await signIn(user);
    await screen.findByRole("heading", { name: "Assistant" });
    expect(screen.getByRole("link", { name: "Assistant" })).toHaveAttribute("aria-current", "page");
  });
});

describe("session", () => {
  it("restaure la session après un rechargement grâce au jeton de rafraîchissement", async () => {
    session.setTokens("stale", "refresh-0");
    const mock = mockApi({
      [REFRESH]: () => json(200, tokens(makeUser("customer"), "2")),
      "GET /api/v1/conversations": () => json(200, { items: [], total: 0, page: 1, page_size: 100 }),
    });
    renderApp("/chat");
    expect(await screen.findByRole("heading", { name: "Assistant" })).toBeInTheDocument();
    expect(callsTo(mock, REFRESH)).toHaveLength(1);
    expect(session.getRefreshToken()).toBe("refresh-2");
  });

  it("renvoie vers la connexion quand le jeton est refusé", async () => {
    session.setTokens("stale", "refresh-0");
    mockApi({ [REFRESH]: () => apiError(401, "REFRESH_TOKEN_REUSED") });
    renderApp("/chat");
    expect(await screen.findByRole("heading", { name: "Connexion" })).toBeInTheDocument();
    expect(session.hasRefreshToken()).toBe(false);
  });

  it("déconnecte : appelle l'API, vide la session et revient à la connexion", async () => {
    const mock = mockApi({
      [LOGIN]: () => json(200, tokens(makeUser("customer"))),
      [LOGOUT]: () => new Response(null, { status: 204 }),
      "GET /api/v1/conversations": () => json(200, { items: [], total: 0, page: 1, page_size: 100 }),
    });
    const user = userEvent.setup();
    renderApp("/login");
    await signIn(user);
    await user.click(await screen.findByRole("button", { name: "Se déconnecter" }));
    expect(await screen.findByRole("heading", { name: "Connexion" })).toBeInTheDocument();
    expect(JSON.parse((callsTo(mock, LOGOUT)[0][1] as RequestInit).body as string)).toEqual({ refresh_token: "refresh-1" });
    expect(session.hasRefreshToken()).toBe(false);
  });

  it("après une déconnexion, un autre rôle arrive sur son espace et non sur « accès refusé »", async () => {
    let next: Role = "customer";
    mockApi({
      [LOGIN]: () => json(200, tokens(makeUser(next))),
      [LOGOUT]: () => new Response(null, { status: 204 }),
      "GET /api/v1/conversations": () => json(200, { items: [], total: 0, page: 1, page_size: 100 }),
    });
    const user = userEvent.setup();
    renderApp("/login");
    await signIn(user);
    await user.click(await screen.findByRole("button", { name: "Se déconnecter" }));
    await screen.findByRole("heading", { name: "Connexion" });
    next = "admin";
    await signIn(user, "admin@example.com");
    expect(await screen.findByRole("heading", { name: "Demandes" })).toBeInTheDocument();
    expect(screen.queryByRole("heading", { name: "Accès refusé" })).not.toBeInTheDocument();
  });

  it("déconnecte localement même si l'API est injoignable", async () => {
    loginAs("customer");
    const user = userEvent.setup();
    renderApp("/login");
    await signIn(user);
    const button = await screen.findByRole("button", { name: "Se déconnecter" });
    vi.stubGlobal("fetch", vi.fn().mockRejectedValue(new TypeError("offline")));
    await user.click(button);
    await waitFor(() => expect(screen.getByRole("heading", { name: "Connexion" })).toBeInTheDocument());
    expect(session.hasRefreshToken()).toBe(false);
  });

  it("n'affiche pas la connexion à un utilisateur déjà connecté", async () => {
    loginAs("customer");
    const user = userEvent.setup();
    renderApp("/login");
    await signIn(user);
    await screen.findByRole("heading", { name: "Assistant" });
    expect(screen.queryByRole("heading", { name: "Connexion" })).not.toBeInTheDocument();
  });
});

describe("inscription", () => {
  async function fillRegistration(user: ReturnType<typeof userEvent.setup>, password: string) {
    await user.type(screen.getByLabelText("Nom complet"), "Sara Benali");
    await user.type(screen.getByLabelText("Adresse email"), "sara@example.com");
    await user.type(screen.getByLabelText("Mot de passe"), password);
    await user.click(screen.getByRole("button", { name: "Créer mon compte" }));
  }

  it("bloque un mot de passe faible sans appeler l'API", async () => {
    const mock = mockApi({});
    const user = userEvent.setup();
    renderApp("/register");
    await fillRegistration(user, "court1");
    expect(screen.getByText(/au moins 10 caractères, avec une lettre et un chiffre/)).toBeInTheDocument();
    expect(mock).not.toHaveBeenCalled();
  });

  it("crée le compte puis connecte l'utilisateur", async () => {
    const mock = mockApi({
      [REGISTER]: () => json(201, makeUser("customer")),
      [LOGIN]: () => json(200, tokens(makeUser("customer"))),
      "GET /api/v1/conversations": () => json(200, { items: [], total: 0, page: 1, page_size: 100 }),
    });
    const user = userEvent.setup();
    renderApp("/register");
    await fillRegistration(user, "Motdepasse123");
    expect(await screen.findByRole("heading", { name: "Assistant" })).toBeInTheDocument();
    expect(JSON.parse((callsTo(mock, REGISTER)[0][1] as RequestInit).body as string)).toEqual({
      full_name: "Sara Benali",
      email: "sara@example.com",
      password: "Motdepasse123",
      language: "fr",
    });
  });

  it("signale un email déjà utilisé", async () => {
    mockApi({ [REGISTER]: () => apiError(409, "EMAIL_ALREADY_REGISTERED") });
    const user = userEvent.setup();
    renderApp("/register");
    await fillRegistration(user, "Motdepasse123");
    expect(await screen.findByRole("alert")).toHaveTextContent("Un compte existe déjà avec cet email");
  });

  it("propose le choix de la langue des réponses", async () => {
    const mock = mockApi({
      [REGISTER]: () => json(201, makeUser("customer")),
      [LOGIN]: () => json(200, tokens(makeUser("customer"))),
      "GET /api/v1/conversations": () => json(200, { items: [], total: 0, page: 1, page_size: 100 }),
    });
    const user = userEvent.setup();
    renderApp("/register");
    await user.selectOptions(screen.getByLabelText("Langue des réponses"), "ar");
    await fillRegistration(user, "Motdepasse123");
    await screen.findByRole("heading", { name: "Assistant" });
    expect(JSON.parse((callsTo(mock, REGISTER)[0][1] as RequestInit).body as string).language).toBe("ar");
  });
});
