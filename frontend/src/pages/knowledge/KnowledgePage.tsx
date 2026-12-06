import { keepPreviousData, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Plus } from "lucide-react";
import { useDeferredValue, useRef, useState } from "react";
import { useSearchParams } from "react-router-dom";
import { knowledgeApi, type DocumentStatus, type KnowledgeBase, type KnowledgeBaseInput, type KnowledgeDocument } from "../../api/knowledge";
import { Button } from "../../components/Button";
import { ChunksPanel } from "../../components/knowledge/ChunksPanel";
import { DocumentTable } from "../../components/knowledge/DocumentTable";
import { KnowledgeBaseForm } from "../../components/knowledge/KnowledgeBaseForm";
import { UploadZone } from "../../components/knowledge/UploadZone";
import { ErrorNotice } from "../../components/Notice";
import { describeError } from "../../lib/errors";
import { isBusy } from "../../lib/documentStatus";

const PAGE_SIZE = 25;
const POLL_MS = 2500;
const LANGUAGE_LABEL: Record<string, string> = { fr: "Français", en: "English", ar: "العربية" };

type Mode = "none" | "create" | "edit";

function describeChunking(kb: KnowledgeBase): string {
  const method = kb.chunking.strategy === "recursive" ? "récursif" : "taille fixe";
  return `${method}, ${kb.chunking.size.toLocaleString("fr-FR")} caractères, chevauchement ${kb.chunking.overlap}`;
}

export function KnowledgePage() {
  const queryClient = useQueryClient();
  const [params, setParams] = useSearchParams();
  const [mode, setMode] = useState<Mode>("none");
  const [confirmDeleteBase, setConfirmDeleteBase] = useState(false);
  const [statusFilter, setStatusFilter] = useState<DocumentStatus | "">("");
  const [search, setSearch] = useState("");
  const deferredSearch = useDeferredValue(search);
  const [page, setPage] = useState(1);
  const [chunksFor, setChunksFor] = useState<KnowledgeDocument | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const replaceInput = useRef<HTMLInputElement>(null);
  const replaceTarget = useRef<KnowledgeDocument | null>(null);

  const bases = useQuery({ queryKey: ["kbs"], queryFn: knowledgeApi.listBases });
  const selected = bases.data?.find((b) => b.id === params.get("base")) ?? bases.data?.[0];

  const documents = useQuery({
    queryKey: ["documents", selected?.id, statusFilter, deferredSearch, page],
    queryFn: () => knowledgeApi.listDocuments({ knowledgeBaseId: selected!.id, status: statusFilter, q: deferredSearch, page, pageSize: PAGE_SIZE }),
    enabled: Boolean(selected),
    placeholderData: keepPreviousData,
    // Tant qu'un document est en cours de traitement, on interroge le serveur pour suivre l'avancement.
    refetchInterval: (query) => (query.state.data?.items.some(isBusy) ? POLL_MS : false),
  });

  function refresh() {
    void queryClient.invalidateQueries({ queryKey: ["documents"] });
    void queryClient.invalidateQueries({ queryKey: ["kbs"] });
  }

  const run = useMutation({
    mutationFn: (action: () => Promise<unknown>) => action(),
    onMutate: () => setActionError(null),
    onSuccess: refresh,
    onError: (error) => setActionError(describeError(error).message),
  });

  function selectBase(id: string) {
    setParams({ base: id });
    setMode("none");
    setConfirmDeleteBase(false);
    setChunksFor(null);
    setStatusFilter("");
    setSearch("");
    setPage(1);
  }

  async function saveBase(input: KnowledgeBaseInput) {
    if (mode === "edit" && selected) {
      await knowledgeApi.updateBase(selected.id, { name: input.name, description: input.description, chunking: input.chunking });
      refresh();
    } else {
      const created = await knowledgeApi.createBase(input);
      refresh();
      selectBase(created.id);
    }
    setMode("none");
  }

  async function deleteBase(base: KnowledgeBase) {
    setActionError(null);
    try {
      await knowledgeApi.deleteBase(base.id, base.document_count > 0);
      setConfirmDeleteBase(false);
      setParams({});
      refresh();
    } catch (error) {
      setActionError(describeError(error).message);
    }
  }

  if (bases.isPending) return <p role="status" className="text-ink-60">Chargement des bases…</p>;
  if (bases.error) return <ErrorNotice>{describeError(bases.error).message}</ErrorNotice>;

  const docs = documents.data;
  const lastPage = docs ? Math.max(1, Math.ceil(docs.total / docs.page_size)) : 1;
  const filtering = statusFilter !== "" || deferredSearch.trim() !== "";

  return (
    <div className="max-w-6xl">
      <h1 className="text-3xl font-semibold">Base de connaissances</h1>
      <p className="mt-2 max-w-2xl text-ink-80">Les documents importés ici sont ceux que l'assistant utilise pour répondre aux clients.</p>

      <div className="mt-8 grid gap-8 lg:grid-cols-[17rem_1fr]">
        <nav aria-label="Bases de connaissances">
          <Button onClick={() => setMode(mode === "create" ? "none" : "create")} variant={mode === "create" ? "secondary" : "primary"} className="mb-4 h-10 w-full">
            <Plus size={18} aria-hidden="true" />
            Nouvelle base
          </Button>
          {bases.data.length === 0 ? (
            <p className="border-l-4 border-ink-20 pl-4 text-ink-80">Aucune base pour l'instant.</p>
          ) : (
            <ul className="space-y-1">
              {bases.data.map((base) => {
                const active = base.id === selected?.id;
                return (
                  <li key={base.id}>
                    <button
                      type="button"
                      onClick={() => selectBase(base.id)}
                      aria-current={active ? "true" : undefined}
                      className={`block w-full rounded-control border-l-4 py-2.5 pl-3 pr-3 text-left motion-safe:transition-colors ${
                        active ? "border-brand-600 bg-white" : "border-transparent hover:bg-ink-5"
                      }`}
                    >
                      <span className={`block truncate ${active ? "font-bold" : ""}`}>{base.name}</span>
                      <span className="text-sm text-ink-60">
                        {base.document_count} document{base.document_count > 1 ? "s" : ""} · {LANGUAGE_LABEL[base.language]}
                      </span>
                    </button>
                  </li>
                );
              })}
            </ul>
          )}
        </nav>

        <div className="min-w-0">
          {mode === "create" && <KnowledgeBaseForm onSubmit={saveBase} onCancel={() => setMode("none")} />}

          {mode !== "create" && !selected && (
            <p className="border-l-4 border-ink-20 pl-4 text-ink-80">
              Créez votre première base pour importer des documents. Le nom peut correspondre à un thème : « Livraison », « Facturation »…
            </p>
          )}

          {selected && mode !== "create" && (
            <>
              {mode === "edit" ? (
                <KnowledgeBaseForm key={selected.id} initial={selected} onSubmit={saveBase} onCancel={() => setMode("none")} />
              ) : (
                <header className="flex flex-wrap items-start justify-between gap-4">
                  <div className="min-w-0">
                    <h2 className="truncate text-2xl font-semibold">{selected.name}</h2>
                    {selected.description && <p className="mt-1 text-ink-80">{selected.description}</p>}
                    <p className="mt-1 text-sm text-ink-60">
                      {LANGUAGE_LABEL[selected.language]} · découpage {describeChunking(selected)}
                    </p>
                  </div>
                  <div className="flex gap-2">
                    <Button variant="secondary" className="h-10 px-3.5" onClick={() => setMode("edit")}>
                      Modifier
                    </Button>
                    <Button variant="ghost" className="h-10 px-3.5" onClick={() => setConfirmDeleteBase(true)}>
                      Supprimer
                    </Button>
                  </div>
                </header>
              )}

              {confirmDeleteBase && mode !== "edit" && (
                <div role="group" aria-label="Confirmer la suppression de la base" className="mt-4 border-l-4 border-status-critical bg-white px-4 py-3">
                  <p className="font-bold">
                    {selected.document_count > 0
                      ? `Supprimer « ${selected.name} » et ses ${selected.document_count} document${selected.document_count > 1 ? "s" : ""} ?`
                      : `Supprimer « ${selected.name} » ?`}
                  </p>
                  <p className="text-ink-80">Cette action est définitive : les documents, leurs extraits et l'index sont supprimés.</p>
                  <div className="mt-2 flex gap-4">
                    <button type="button" onClick={() => void deleteBase(selected)} className="font-bold text-status-critical underline underline-offset-4">
                      Confirmer la suppression
                    </button>
                    <button type="button" onClick={() => setConfirmDeleteBase(false)} className="font-bold text-brand-700 underline underline-offset-4">
                      Annuler
                    </button>
                  </div>
                </div>
              )}

              {actionError && (
                <div className="mt-4">
                  <ErrorNotice>{actionError}</ErrorNotice>
                </div>
              )}

              <div className="mt-6">
                <UploadZone key={selected.id} knowledgeBaseId={selected.id} onUploaded={refresh} />
              </div>

              <section aria-label="Documents" className="mt-8">
                <div className="mb-4 flex flex-wrap items-end justify-between gap-3">
                  <h3 className="text-xl font-semibold">
                    Documents {docs && <span className="font-normal text-ink-60">({docs.total})</span>}
                  </h3>
                  <div className="flex flex-wrap gap-3">
                    <div>
                      <label htmlFor="doc-search" className="mb-1 block text-sm font-bold">Rechercher</label>
                      <input
                        id="doc-search"
                        type="search"
                        value={search}
                        placeholder="Nom du fichier"
                        onChange={(e) => {
                          setSearch(e.target.value);
                          setPage(1);
                        }}
                        className="h-10 w-48 rounded-control border border-ink-20 bg-white px-3 placeholder:text-ink-40 hover:border-ink-40"
                      />
                    </div>
                    <div>
                      <label htmlFor="doc-status" className="mb-1 block text-sm font-bold">État</label>
                      <select
                        id="doc-status"
                        value={statusFilter}
                        onChange={(e) => {
                          setStatusFilter(e.target.value as DocumentStatus | "");
                          setPage(1);
                        }}
                        className="h-10 rounded-control border border-ink-20 bg-white px-3 hover:border-ink-40"
                      >
                        <option value="">Tous les états</option>
                        <option value="indexed">Prêts</option>
                        <option value="failed">En échec</option>
                        <option value="quarantined">En quarantaine</option>
                      </select>
                    </div>
                  </div>
                </div>

                {documents.isPending ? (
                  <p role="status" className="text-ink-60">Chargement des documents…</p>
                ) : documents.error ? (
                  <ErrorNotice>{describeError(documents.error).message}</ErrorNotice>
                ) : docs && docs.items.length === 0 ? (
                  <p className="border-l-4 border-ink-20 pl-4 text-ink-80">
                    {filtering ? "Aucun document ne correspond à ces critères." : "Cette base est vide. Importez un premier document ci-dessus."}
                  </p>
                ) : (
                  docs && (
                    <>
                      <DocumentTable
                        documents={docs.items}
                        disabled={run.isPending}
                        onViewChunks={setChunksFor}
                        onReindex={(doc) => run.mutate(() => knowledgeApi.reindex(doc.id))}
                        onApprove={(doc) => run.mutate(() => knowledgeApi.approve(doc.id))}
                        onReplace={(doc) => {
                          replaceTarget.current = doc;
                          replaceInput.current?.click();
                        }}
                        onDelete={(doc) => {
                          if (chunksFor?.id === doc.id) setChunksFor(null);
                          run.mutate(() => knowledgeApi.remove(doc.id));
                        }}
                      />
                      {lastPage > 1 && (
                        <div className="mt-4 flex items-center gap-3">
                          <Button variant="secondary" className="h-10" disabled={page <= 1} onClick={() => setPage((p) => p - 1)}>
                            Précédent
                          </Button>
                          <span className="text-ink-80">Page {page} sur {lastPage}</span>
                          <Button variant="secondary" className="h-10" disabled={page >= lastPage} onClick={() => setPage((p) => p + 1)}>
                            Suivant
                          </Button>
                        </div>
                      )}
                    </>
                  )
                )}
                <input
                  ref={replaceInput}
                  type="file"
                  accept=".pdf,.docx,.txt"
                  aria-label="Fichier de remplacement"
                  tabIndex={-1}
                  className="sr-only"
                  onChange={(e) => {
                    const file = e.target.files?.[0];
                    const doc = replaceTarget.current;
                    e.target.value = "";
                    if (file && doc) run.mutate(() => knowledgeApi.replace(doc.id, file));
                  }}
                />
              </section>

              {chunksFor && <ChunksPanel key={chunksFor.id} document={chunksFor} onClose={() => setChunksFor(null)} />}
            </>
          )}
        </div>
      </div>
    </div>
  );
}
