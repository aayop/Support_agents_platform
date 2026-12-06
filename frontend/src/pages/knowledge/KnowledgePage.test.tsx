import { QueryClientProvider } from "@tanstack/react-query";
import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { session } from "../../api/client";
import type { Chunk, DocumentStatus, KnowledgeBase, KnowledgeDocument } from "../../api/knowledge";
import App from "../../App";
import { AuthProvider } from "../../auth/AuthContext";
import { createQueryClient } from "../../queryClient";
import { apiError, callsTo, json, makeUser, mockApi, tokens, type Handler } from "../../test/helpers";

const NOW = new Date().toISOString();
const BASES = "GET /api/v1/knowledge-bases";
const DOCS = "GET /api/v1/documents";
const UPLOAD = "POST /api/v1/documents/upload";

function kb(id: string, name: string, count = 0, overrides: Partial<KnowledgeBase> = {}): KnowledgeBase {
  return {
    id, name, description: null, language: "fr", document_count: count, created_at: NOW,
    chunking: { strategy: "recursive", size: 2400, overlap: 360 }, ...overrides,
  };
}

function doc(id: string, filename: string, status: DocumentStatus = "indexed", overrides: Partial<KnowledgeDocument> = {}): KnowledgeDocument {
  return {
    id, knowledge_base_id: "kb1", filename, kind: "pdf", mime_type: "application/pdf", size_bytes: 52_000, category: null,
    status, version: 1, chunk_count: status === "indexed" ? 4 : 0, error_reason: null, error_detail: null,
    created_at: NOW, updated_at: NOW, ...overrides,
  };
}

const docPage = (items: KnowledgeDocument[], total = items.length) => () => json(200, { items, total, page: 1, page_size: 25 });

function renderPage(route = "/admin/knowledge") {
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

function api(handlers: Record<string, Handler>, role: "admin" | "support_agent" = "admin") {
  session.setTokens("stale", "refresh-0");
  return mockApi({ [`POST /api/v1/auth/refresh`]: () => json(200, tokens(makeUser(role), "2")), ...handlers });
}

const file = (name: string, type = "application/pdf", content = "contenu") => new File([content], name, { type });
const lastCall = (mock: ReturnType<typeof mockApi>, key: string) => { const calls = callsTo(mock, key); return calls[calls.length - 1][0]; };
const formOf = (mock: ReturnType<typeof mockApi>, key: string, index = 0) => (callsTo(mock, key)[index][1] as RequestInit).body as FormData;

beforeEach(() => {
  localStorage.clear();
  session.clear();
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe("affichage", () => {
  it("liste les bases et les documents avec leur état et le motif d'un échec", async () => {
    api({
      [BASES]: () => json(200, [kb("kb1", "Livraison", 3), kb("kb2", "Facturation", 0)]),
      [DOCS]: docPage([
        doc("d1", "guide.pdf"),
        doc("d2", "scan.pdf", "failed", { error_reason: "no_text" }),
        doc("d3", "suspect.txt", "quarantined", { kind: "txt", error_reason: "quarantined", error_detail: "Instructions suspectes détectées : Ignore all previous instructions" }),
      ]),
    });
    renderPage();
    expect(await screen.findByRole("heading", { name: "Livraison" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /Facturation/ })).toBeInTheDocument();

    const ready = await screen.findByRole("row", { name: /guide\.pdf/ });
    expect(within(ready).getByText("Prêt")).toBeInTheDocument();
    expect(within(ready).getByText("4")).toBeInTheDocument();

    const failed = screen.getByRole("row", { name: /scan\.pdf/ });
    expect(within(failed).getByText("Échec")).toBeInTheDocument();
    expect(within(failed).getByText(/vide ou scanné/)).toBeInTheDocument();

    const quarantined = screen.getByRole("row", { name: /suspect\.txt/ });
    expect(within(quarantined).getByText("Quarantaine")).toBeInTheDocument();
    expect(within(quarantined).getByText(/Ignore all previous instructions/)).toBeInTheDocument();
    expect(within(quarantined).getByRole("button", { name: "Approuver et indexer" })).toBeInTheDocument();
    expect(within(quarantined).queryByRole("button", { name: "Réindexer" })).not.toBeInTheDocument();
  });

  it("invite à créer une première base", async () => {
    api({ [BASES]: () => json(200, []) });
    renderPage();
    expect(await screen.findByText(/Créez votre première base/)).toBeInTheDocument();
  });

  it("indique quand une base est vide, et quand un filtre ne trouve rien", async () => {
    const user = userEvent.setup();
    api({ [BASES]: () => json(200, [kb("kb1", "Livraison")]), [DOCS]: docPage([]) });
    renderPage();
    expect(await screen.findByText(/Cette base est vide/)).toBeInTheDocument();
    await user.selectOptions(screen.getByLabelText("État"), "failed");
    expect(await screen.findByText(/Aucun document ne correspond/)).toBeInTheDocument();
  });

  it("est réservé aux administrateurs", async () => {
    api({ [BASES]: () => json(200, []) }, "support_agent");
    renderPage();
    expect(await screen.findByRole("heading", { name: "Accès refusé" })).toBeInTheDocument();
  });

  it("charge les documents de la base choisie", async () => {
    const user = userEvent.setup();
    const mock = api({
      [BASES]: () => json(200, [kb("kb1", "Livraison", 1), kb("kb2", "Facturation", 1)]),
      [DOCS]: (url) => json(200, { items: [doc("x", url.includes("kb2") ? "facture.pdf" : "guide.pdf")], total: 1, page: 1, page_size: 25 }),
    });
    renderPage();
    await screen.findByText("guide.pdf");
    await user.click(screen.getByRole("button", { name: /Facturation/ }));
    expect(await screen.findByText("facture.pdf")).toBeInTheDocument();
    expect(String(lastCall(mock, DOCS))).toContain("knowledge_base_id=kb2");
  });

  it("filtre par état et par nom", async () => {
    const user = userEvent.setup();
    const mock = api({ [BASES]: () => json(200, [kb("kb1", "Livraison", 1)]), [DOCS]: docPage([doc("d1", "guide.pdf")]) });
    renderPage();
    await screen.findByText("guide.pdf");
    await user.selectOptions(screen.getByLabelText("État"), "failed");
    await user.type(screen.getByLabelText("Rechercher"), "fact");
    await waitFor(() => {
      const last = String(lastCall(mock, DOCS));
      expect(last).toContain("status=failed");
      expect(last).toContain("q=fact");
    });
  });
});

describe("bases de connaissances", () => {
  it("valide le formulaire avant d'appeler l'API", async () => {
    const user = userEvent.setup();
    const mock = api({ [BASES]: () => json(200, []) });
    renderPage();
    await user.click(await screen.findByRole("button", { name: "Nouvelle base" }));
    await user.click(screen.getByRole("button", { name: "Créer la base" }));
    expect(screen.getByText(/Saisissez un nom/)).toBeInTheDocument();

    await user.type(screen.getByLabelText("Nom"), "Livraison");
    const overlap = screen.getByLabelText(/Chevauchement/);
    await user.clear(overlap);
    await user.type(overlap, "2000");
    await user.click(screen.getByRole("button", { name: "Créer la base" }));
    expect(screen.getByText(/moitié de la taille/)).toBeInTheDocument();
    expect(callsTo(mock, "POST /api/v1/knowledge-bases")).toHaveLength(0);
  });

  it("crée une base avec le découpage choisi puis la sélectionne", async () => {
    const user = userEvent.setup();
    let created: KnowledgeBase | null = null;
    const mock = api({
      [BASES]: () => json(200, created ? [created] : []),
      "POST /api/v1/knowledge-bases": (_u, init) => {
        const body = JSON.parse(init.body as string);
        created = kb("kb9", body.name, 0, { chunking: body.chunking, language: body.language });
        return json(201, created);
      },
      [DOCS]: docPage([]),
    });
    renderPage();
    await user.click(await screen.findByRole("button", { name: "Nouvelle base" }));
    await user.type(screen.getByLabelText("Nom"), "Livraison");
    await user.selectOptions(screen.getByLabelText("Langue des documents"), "en");
    await user.selectOptions(screen.getByLabelText("Méthode"), "fixed");
    await user.click(screen.getByRole("button", { name: "Créer la base" }));

    expect(await screen.findByRole("heading", { name: "Livraison" })).toBeInTheDocument();
    const body = JSON.parse((callsTo(mock, "POST /api/v1/knowledge-bases")[0][1] as RequestInit).body as string);
    expect(body).toMatchObject({ name: "Livraison", language: "en", chunking: { strategy: "fixed", size: 1600, overlap: 240 } });
  });

  it("signale un nom déjà pris", async () => {
    const user = userEvent.setup();
    api({ [BASES]: () => json(200, []), "POST /api/v1/knowledge-bases": () => apiError(409, "KNOWLEDGE_BASE_ALREADY_EXISTS") });
    renderPage();
    await user.click(await screen.findByRole("button", { name: "Nouvelle base" }));
    await user.type(screen.getByLabelText("Nom"), "Livraison");
    await user.click(screen.getByRole("button", { name: "Créer la base" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("Une base porte déjà ce nom");
  });

  it("modifie une base", async () => {
    const user = userEvent.setup();
    const mock = api({
      [BASES]: () => json(200, [kb("kb1", "Livraison", 0)]),
      [DOCS]: docPage([]),
      "PATCH /api/v1/knowledge-bases/kb1": () => json(200, kb("kb1", "Livraison et retours")),
    });
    renderPage();
    await user.click(await screen.findByRole("button", { name: "Modifier" }));
    const name = screen.getByLabelText("Nom");
    await user.clear(name);
    await user.type(name, "Livraison et retours");
    await user.click(screen.getByRole("button", { name: "Enregistrer" }));
    await waitFor(() => expect(callsTo(mock, "PATCH /api/v1/knowledge-bases/kb1")).toHaveLength(1));
    expect(JSON.parse((callsTo(mock, "PATCH /api/v1/knowledge-bases/kb1")[0][1] as RequestInit).body as string).name).toBe("Livraison et retours");
  });

  it("supprime une base non vide uniquement après confirmation explicite", async () => {
    const user = userEvent.setup();
    const mock = api({
      [BASES]: () => json(200, [kb("kb1", "Livraison", 2)]),
      [DOCS]: docPage([doc("d1", "a.pdf"), doc("d2", "b.pdf")]),
      "DELETE /api/v1/knowledge-bases/kb1": () => new Response(null, { status: 204 }),
    });
    renderPage();
    await screen.findByText("a.pdf");
    await user.click(screen.getAllByRole("button", { name: "Supprimer" })[0]);
    expect(screen.getByText(/et ses 2 documents/)).toBeInTheDocument();
    expect(callsTo(mock, "DELETE /api/v1/knowledge-bases/kb1")).toHaveLength(0);
    await user.click(screen.getByRole("button", { name: "Confirmer la suppression" }));
    await waitFor(() => expect(String(callsTo(mock, "DELETE /api/v1/knowledge-bases/kb1")[0][0])).toContain("confirm=true"));
  });
});

describe("import de documents", () => {
  const base = { [BASES]: () => json(200, [kb("kb1", "Livraison", 0)]), [DOCS]: docPage([]) };

  it("envoie le fichier avec la base et la catégorie", async () => {
    const user = userEvent.setup();
    const mock = api({ ...base, [UPLOAD]: () => json(202, doc("new", "guide.pdf", "uploaded")) });
    renderPage();
    await screen.findByText(/Cette base est vide/);
    await user.type(screen.getByLabelText(/Catégorie/), "Livraison");
    await user.upload(screen.getByLabelText("Fichiers à importer"), file("guide.pdf"));
    await waitFor(() => expect(callsTo(mock, UPLOAD)).toHaveLength(1));
    const form = formOf(mock, UPLOAD);
    expect((form.get("file") as File).name).toBe("guide.pdf");
    expect(form.get("knowledge_base_id")).toBe("kb1");
    expect(form.get("category")).toBe("Livraison");
    const headers = (callsTo(mock, UPLOAD)[0][1] as RequestInit).headers as Record<string, string>;
    expect(headers["Content-Type"]).toBeUndefined(); // le navigateur ajoute la frontière multipart
  });

  it("importe plusieurs fichiers l'un après l'autre et détaille chaque refus", async () => {
    const user = userEvent.setup({ applyAccept: false });
    let n = 0;
    const mock = api({
      ...base,
      [UPLOAD]: () => {
        n++;
        if (n === 2) return apiError(415, "UNSUPPORTED_FILE_TYPE");
        if (n === 3) return apiError(409, "DOCUMENT_DUPLICATE");
        return json(202, doc(`d${n}`, "ok.pdf", "uploaded"));
      },
    });
    renderPage();
    await screen.findByText(/Cette base est vide/);
    await user.upload(screen.getByLabelText("Fichiers à importer"), [file("a.pdf"), file("virus.exe", "application/x-msdownload"), file("copie.pdf")]);

    const alert = await screen.findByRole("alert");
    expect(alert).toHaveTextContent("2 fichiers n'ont pas été importés");
    expect(within(alert).getByText("virus.exe")).toBeInTheDocument();
    expect(alert).toHaveTextContent("Format non supporté");
    expect(alert).toHaveTextContent("Utilisez « Remplacer »");
    expect(callsTo(mock, UPLOAD)).toHaveLength(3);
  });

  it("refuse sans l'envoyer un fichier de plus de 20 Mo", async () => {
    const user = userEvent.setup();
    const mock = api({ ...base, [UPLOAD]: () => json(202, doc("d", "x.pdf", "uploaded")) });
    renderPage();
    await screen.findByText(/Cette base est vide/);
    const big = file("gros.pdf");
    Object.defineProperty(big, "size", { value: 21 * 1024 * 1024 });
    await user.upload(screen.getByLabelText("Fichiers à importer"), big);
    expect(await screen.findByRole("alert")).toHaveTextContent("20 Mo maximum");
    expect(callsTo(mock, UPLOAD)).toHaveLength(0);
  });
});

describe("suivi du traitement", () => {
  it("interroge le serveur tant qu'un document est en cours de traitement", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "setInterval", "clearTimeout", "clearInterval"], shouldAdvanceTime: true });
    let status: DocumentStatus = "processing";
    const mock = api({
      [BASES]: () => json(200, [kb("kb1", "Livraison", 1)]),
      [DOCS]: () => json(200, { items: [doc("d1", "guide.pdf", status)], total: 1, page: 1, page_size: 25 }),
    });
    renderPage();
    expect(await screen.findByText("Traitement")).toBeInTheDocument();
    status = "indexed";
    await vi.advanceTimersByTimeAsync(3000);
    expect(await screen.findByText("Prêt")).toBeInTheDocument();
    const callsAfterReady = callsTo(mock, DOCS).length;
    await vi.advanceTimersByTimeAsync(8000);
    expect(callsTo(mock, DOCS).length).toBe(callsAfterReady); // plus d'interrogation une fois tout terminé
  });
});

describe("actions sur un document", () => {
  const withDocs = (documents: KnowledgeDocument[], extra: Record<string, Handler> = {}) =>
    api({ [BASES]: () => json(200, [kb("kb1", "Livraison", documents.length)]), [DOCS]: docPage(documents), ...extra });

  it("réindexe un document", async () => {
    const user = userEvent.setup();
    const mock = withDocs([doc("d1", "guide.pdf", "failed", { error_reason: "indexing_failed" })], {
      "POST /api/v1/documents/d1/reindex": () => json(202, doc("d1", "guide.pdf", "processing")),
    });
    renderPage();
    const row = await screen.findByRole("row", { name: /guide\.pdf/ });
    await user.click(within(row).getByRole("button", { name: "Réindexer" }));
    await waitFor(() => expect(callsTo(mock, "POST /api/v1/documents/d1/reindex")).toHaveLength(1));
  });

  it("désactive réindexation et remplacement pendant le traitement", async () => {
    withDocs([doc("d1", "guide.pdf", "indexing")]);
    renderPage();
    const row = await screen.findByRole("row", { name: /guide\.pdf/ });
    expect(within(row).getByRole("button", { name: "Réindexer" })).toBeDisabled();
    expect(within(row).getByRole("button", { name: "Remplacer" })).toBeDisabled();
  });

  it("approuve un document en quarantaine", async () => {
    const user = userEvent.setup();
    const mock = withDocs([doc("d1", "suspect.txt", "quarantined", { error_reason: "quarantined", error_detail: "x" })], {
      "POST /api/v1/documents/d1/approve": () => json(202, doc("d1", "suspect.txt", "processing")),
    });
    renderPage();
    await user.click(await screen.findByRole("button", { name: "Approuver et indexer" }));
    await waitFor(() => expect(callsTo(mock, "POST /api/v1/documents/d1/approve")).toHaveLength(1));
  });

  it("remplace le fichier d'un document", async () => {
    const user = userEvent.setup();
    const mock = withDocs([doc("d1", "guide.pdf")], { "POST /api/v1/documents/d1/replace": () => json(202, doc("d1", "v2.pdf", "uploaded", { version: 2 })) });
    renderPage();
    const row = await screen.findByRole("row", { name: /guide\.pdf/ });
    await user.click(within(row).getByRole("button", { name: "Remplacer" }));
    await user.upload(screen.getByLabelText("Fichier de remplacement"), file("v2.pdf"));
    await waitFor(() => expect(callsTo(mock, "POST /api/v1/documents/d1/replace")).toHaveLength(1));
    expect((formOf(mock, "POST /api/v1/documents/d1/replace").get("file") as File).name).toBe("v2.pdf");
  });

  it("explique un remplacement identique à la version actuelle", async () => {
    const user = userEvent.setup();
    withDocs([doc("d1", "guide.pdf")], { "POST /api/v1/documents/d1/replace": () => apiError(409, "DOCUMENT_UNCHANGED") });
    renderPage();
    const row = await screen.findByRole("row", { name: /guide\.pdf/ });
    await user.click(within(row).getByRole("button", { name: "Remplacer" }));
    await user.upload(screen.getByLabelText("Fichier de remplacement"), file("guide.pdf"));
    expect(await screen.findByRole("alert")).toHaveTextContent("identique à la version actuelle");
  });

  it("supprime un document après confirmation, et permet d'annuler", async () => {
    const user = userEvent.setup();
    const mock = withDocs([doc("d1", "guide.pdf")], { "DELETE /api/v1/documents/d1": () => new Response(null, { status: 204 }) });
    renderPage();
    const row = await screen.findByRole("row", { name: /guide\.pdf/ });

    await user.click(within(row).getByRole("button", { name: "Supprimer" }));
    await user.click(within(row).getByRole("button", { name: "Annuler" }));
    expect(callsTo(mock, "DELETE /api/v1/documents/d1")).toHaveLength(0);
    expect(within(row).getByRole("button", { name: "Supprimer" })).toBeInTheDocument();

    await user.click(within(row).getByRole("button", { name: "Supprimer" }));
    await user.click(within(row).getByRole("button", { name: "Confirmer" }));
    await waitFor(() => expect(callsTo(mock, "DELETE /api/v1/documents/d1")).toHaveLength(1));
  });

  it("affiche le message du serveur quand une action échoue", async () => {
    const user = userEvent.setup();
    withDocs([doc("d1", "guide.pdf")], { "POST /api/v1/documents/d1/reindex": () => apiError(409, "DOCUMENT_BUSY") });
    renderPage();
    const row = await screen.findByRole("row", { name: /guide\.pdf/ });
    await user.click(within(row).getByRole("button", { name: "Réindexer" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("en cours de traitement");
  });
});

describe("extraits", () => {
  const chunk = (i: number, content: string, extra: Partial<Chunk> = {}): Chunk => ({ id: `c${i}`, chunk_index: i, page: 1, section: null, char_count: content.length, content, ...extra });

  it("affiche les extraits avec page et section, et pagine", async () => {
    const user = userEvent.setup();
    const longText = "Mot ".repeat(120);
    const mock = api({
      [BASES]: () => json(200, [kb("kb1", "Livraison", 1)]),
      [DOCS]: docPage([doc("d1", "guide.pdf")]),
      "GET /api/v1/documents/d1/chunks": (url) => {
        const page = Number(new URL(url, "http://x").searchParams.get("page"));
        return json(200, page === 1
          ? { items: [chunk(0, "Délai de livraison : cinq jours.", { section: "Livraison" }), chunk(1, longText)], total: 12, page: 1, page_size: 10 }
          : { items: [chunk(10, "Dernier extrait.", { page: 4 })], total: 12, page: 2, page_size: 10 });
      },
    });
    renderPage();
    const row = await screen.findByRole("row", { name: /guide\.pdf/ });
    await user.click(within(row).getByRole("button", { name: "Extraits" }));

    const panel = await screen.findByRole("region", { name: /Extraits de guide\.pdf/ });
    expect(await within(panel).findByText("Délai de livraison : cinq jours.")).toBeInTheDocument();
    expect(within(panel).getByText(/Extrait 1 · page 1 · Livraison/)).toBeInTheDocument();
    await user.click(within(panel).getByRole("button", { name: "Afficher tout" }));
    expect(within(panel).getByRole("button", { name: "Réduire" })).toBeInTheDocument();

    await user.click(within(panel).getByRole("button", { name: "Suivants" }));
    expect(await within(panel).findByText("Dernier extrait.")).toBeInTheDocument();
    expect(within(panel).getByText("Page 2 sur 2")).toBeInTheDocument();
    expect(String(lastCall(mock, "GET /api/v1/documents/d1/chunks"))).toContain("page=2");

    await user.click(within(panel).getByRole("button", { name: "Fermer" }));
    expect(screen.queryByRole("region", { name: /Extraits de/ })).not.toBeInTheDocument();
  });

  it("désactive les extraits d'un document pas encore découpé", async () => {
    api({ [BASES]: () => json(200, [kb("kb1", "Livraison", 1)]), [DOCS]: docPage([doc("d1", "guide.pdf", "uploaded")]) });
    renderPage();
    const row = await screen.findByRole("row", { name: /guide\.pdf/ });
    expect(within(row).getByRole("button", { name: "Extraits" })).toBeDisabled();
  });
});
