import { useQuery } from "@tanstack/react-query";
import { useState } from "react";
import { knowledgeApi, type KnowledgeDocument } from "../../api/knowledge";
import { describeError } from "../../lib/errors";
import { Button } from "../Button";

const PREVIEW = 300;

function ChunkCard({ index, page, section, size, content }: { index: number; page: number | null; section: string | null; size: number; content: string }) {
  const [open, setOpen] = useState(false);
  const long = content.length > PREVIEW;
  return (
    <li className="border-l-4 border-ink-20 bg-white px-4 py-3">
      <p className="text-sm text-ink-60">
        Extrait {index + 1}
        {page != null && ` · page ${page}`}
        {section && ` · ${section}`} · {size} caractères
      </p>
      <p className="mt-1 whitespace-pre-wrap break-words">{open || !long ? content : `${content.slice(0, PREVIEW)}…`}</p>
      {long && (
        <button type="button" onClick={() => setOpen((v) => !v)} className="mt-1 text-sm font-bold text-brand-700 underline underline-offset-4">
          {open ? "Réduire" : "Afficher tout"}
        </button>
      )}
    </li>
  );
}

export function ChunksPanel({ document, onClose }: { document: KnowledgeDocument; onClose: () => void }) {
  const [page, setPage] = useState(1);
  const query = useQuery({ queryKey: ["chunks", document.id, document.version, page], queryFn: () => knowledgeApi.chunks(document.id, page) });
  const lastPage = query.data ? Math.max(1, Math.ceil(query.data.total / query.data.page_size)) : 1;

  return (
    <section aria-label={`Extraits de ${document.filename}`} className="mt-6 border-t border-ink-10 pt-5">
      <div className="mb-3 flex flex-wrap items-center justify-between gap-3">
        <h3 className="text-lg font-semibold">
          Extraits de {document.filename} {query.data && <span className="font-normal text-ink-60">({query.data.total})</span>}
        </h3>
        <Button variant="ghost" className="h-10" onClick={onClose}>
          Fermer
        </Button>
      </div>
      {query.isPending ? (
        <p role="status" className="text-ink-60">Chargement des extraits…</p>
      ) : query.error ? (
        <p role="alert" className="font-bold text-status-critical">{describeError(query.error).message}</p>
      ) : query.data.items.length === 0 ? (
        <p className="text-ink-80">Aucun extrait pour ce document : il n'a pas encore été découpé.</p>
      ) : (
        <>
          <ul className="space-y-3">
            {query.data.items.map((chunk) => (
              <ChunkCard key={chunk.id} index={chunk.chunk_index} page={chunk.page} section={chunk.section} size={chunk.char_count} content={chunk.content} />
            ))}
          </ul>
          {lastPage > 1 && (
            <div className="mt-4 flex items-center gap-3">
              <Button variant="secondary" className="h-10" disabled={page <= 1} onClick={() => setPage((p) => p - 1)}>
                Précédents
              </Button>
              <span className="text-ink-80">
                Page {page} sur {lastPage}
              </span>
              <Button variant="secondary" className="h-10" disabled={page >= lastPage} onClick={() => setPage((p) => p + 1)}>
                Suivants
              </Button>
            </div>
          )}
        </>
      )}
    </section>
  );
}
