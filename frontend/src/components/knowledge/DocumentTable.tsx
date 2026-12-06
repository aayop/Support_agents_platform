import { useState } from "react";
import type { KnowledgeDocument } from "../../api/knowledge";
import { DOCUMENT_STATUS, failureMessage, formatSize, isBusy } from "../../lib/documentStatus";
import { formatRelative } from "../../lib/format";
import { StatusBadge } from "../StatusBadge";

interface Props {
  documents: KnowledgeDocument[];
  disabled: boolean;
  onViewChunks: (doc: KnowledgeDocument) => void;
  onReindex: (doc: KnowledgeDocument) => void;
  onApprove: (doc: KnowledgeDocument) => void;
  onReplace: (doc: KnowledgeDocument) => void;
  onDelete: (doc: KnowledgeDocument) => void;
}

const linkButton =
  "font-bold text-brand-700 underline underline-offset-4 hover:text-brand-800 disabled:cursor-not-allowed disabled:text-ink-40 disabled:no-underline";

export function DocumentTable({ documents, disabled, onViewChunks, onReindex, onApprove, onReplace, onDelete }: Props) {
  const [confirming, setConfirming] = useState<string | null>(null);

  return (
    <div className="overflow-x-auto">
      <table className="w-full min-w-[46rem] border-collapse text-left">
        <caption className="sr-only">Documents de la base</caption>
        <thead>
          <tr className="border-b-2 border-ink text-sm text-ink-80">
            <th scope="col" className="py-2 pr-4 font-bold">Document</th>
            <th scope="col" className="py-2 pr-4 font-bold">État</th>
            <th scope="col" className="py-2 pr-4 text-right font-bold">Extraits</th>
            <th scope="col" className="py-2 pr-4 font-bold">Mis à jour</th>
            <th scope="col" className="py-2 font-bold">Actions</th>
          </tr>
        </thead>
        <tbody>
          {documents.map((doc) => {
            const status = DOCUMENT_STATUS[doc.status];
            const busy = isBusy(doc);
            return (
              <tr key={doc.id} className="border-b border-ink-10 align-top">
                <th scope="row" className="max-w-[18rem] py-3 pr-4 font-normal">
                  <p className="break-words font-bold">{doc.filename}</p>
                  <p className="text-sm text-ink-60">
                    {doc.kind.toUpperCase()} · {formatSize(doc.size_bytes)} · version {doc.version}
                    {doc.category && ` · ${doc.category}`}
                  </p>
                </th>
                <td className="py-3 pr-4">
                  <StatusBadge label={status.label} dot={status.dot} pulse={busy} />
                  {(doc.status === "failed" || doc.status === "quarantined") && (
                    <div className="mt-1 max-w-xs text-sm text-ink-80">
                      <p>{failureMessage(doc)}</p>
                      {doc.status === "quarantined" && doc.error_detail && (
                        <p className="mt-1 break-words border-l-2 border-status-waiting pl-2 text-ink-60">{doc.error_detail}</p>
                      )}
                    </div>
                  )}
                </td>
                <td className="py-3 pr-4 text-right tabular-nums">{doc.chunk_count}</td>
                <td className="whitespace-nowrap py-3 pr-4 text-ink-80">{formatRelative(doc.updated_at)}</td>
                <td className="py-3">
                  {confirming === doc.id ? (
                    <div role="group" aria-label={`Confirmer la suppression de ${doc.filename}`} className="flex flex-wrap items-center gap-3">
                      <span className="font-bold">Supprimer définitivement ?</span>
                      <button
                        type="button"
                        className="font-bold text-status-critical underline underline-offset-4"
                        onClick={() => {
                          setConfirming(null);
                          onDelete(doc);
                        }}
                      >
                        Confirmer
                      </button>
                      <button type="button" className={linkButton} onClick={() => setConfirming(null)}>
                        Annuler
                      </button>
                    </div>
                  ) : (
                    <div className="flex flex-wrap gap-x-4 gap-y-1">
                      <button type="button" className={linkButton} onClick={() => onViewChunks(doc)} disabled={doc.chunk_count === 0}>
                        Extraits
                      </button>
                      {doc.status === "quarantined" ? (
                        <button type="button" className={linkButton} onClick={() => onApprove(doc)} disabled={disabled}>
                          Approuver et indexer
                        </button>
                      ) : (
                        <button type="button" className={linkButton} onClick={() => onReindex(doc)} disabled={disabled || busy}>
                          Réindexer
                        </button>
                      )}
                      <button type="button" className={linkButton} onClick={() => onReplace(doc)} disabled={disabled || busy}>
                        Remplacer
                      </button>
                      <button type="button" className={linkButton} onClick={() => setConfirming(doc.id)} disabled={disabled}>
                        Supprimer
                      </button>
                    </div>
                  )}
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}
