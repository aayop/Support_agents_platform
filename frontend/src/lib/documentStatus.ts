import type { DocumentStatus, KnowledgeDocument } from "../api/knowledge";

export const DOCUMENT_STATUS: Record<DocumentStatus, { label: string; dot: string; busy: boolean }> = {
  uploaded: { label: "En attente", dot: "bg-status-progress", busy: true },
  processing: { label: "Traitement", dot: "bg-status-progress", busy: true },
  indexing: { label: "Indexation", dot: "bg-status-progress", busy: true },
  indexed: { label: "Prêt", dot: "bg-status-resolved", busy: false },
  failed: { label: "Échec", dot: "bg-status-critical", busy: false },
  quarantined: { label: "Quarantaine", dot: "bg-status-waiting", busy: false },
};

export const isBusy = (doc: Pick<KnowledgeDocument, "status">) => DOCUMENT_STATUS[doc.status].busy;

const FAILURES: Record<string, string> = {
  corrupted: "Le fichier est illisible ou corrompu. Réexportez-le puis remplacez-le.",
  encrypted: "Le PDF est protégé par un mot de passe. Retirez la protection puis remplacez le fichier.",
  no_text: "Aucun texte exploitable : le document est vide ou scanné (l'OCR n'est pas encore pris en charge).",
  indexing_failed: "L'indexation a échoué après plusieurs tentatives. Vous pouvez relancer avec « Réindexer ».",
  timeout: "Le traitement a dépassé le délai autorisé. Vous pouvez relancer avec « Réindexer ».",
  processing_error: "Une erreur inattendue a interrompu le traitement. Vous pouvez relancer avec « Réindexer ».",
  quarantined: "Des consignes adressées à une IA ont été détectées dans ce document.",
};

export function failureMessage(doc: Pick<KnowledgeDocument, "error_reason">): string {
  return (doc.error_reason && FAILURES[doc.error_reason]) || "Le traitement a échoué.";
}

export function formatSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} o`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(0)} Ko`;
  return `${(bytes / (1024 * 1024)).toFixed(1).replace(".", ",")} Mo`;
}
