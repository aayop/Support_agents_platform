import type { ConversationDetail } from "../../api/conversations";
import { priorityLabel, reasonLabel } from "../../lib/escalation";
import { formatRelative } from "../../lib/format";

function sentimentWord(value: number | null): string {
  if (value === null) return "non évalué";
  const v = Math.round(value);
  if (v <= -1) return "mécontent";
  if (v === 0) return "neutre";
  return "satisfait";
}

interface Props {
  detail: ConversationDetail;
}

export function DossierPanel({ detail }: Props) {
  const d = detail.dossier;
  if (!d) return null;

  const ticketRefs = d.actions.filter((a) => a.reference);

  return (
    <details className="mt-4 border rounded-panel border-ink-10 bg-white">
      <summary
        className="flex items-center justify-between px-4 py-3 cursor-pointer list-none font-bold text-ink"
      >
        Dossier de l'escalade
      </summary>
      <div className="px-4 pb-4 space-y-4">
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 text-sm">
          <div>
            <p className="text-xs text-ink-60 uppercase tracking-wider">Raison</p>
            <p className="text-ink">{reasonLabel(d.reason)}</p>
          </div>
          <div>
            <p className="text-xs text-ink-60 uppercase tracking-wider">Priorité suggérée</p>
            <p className="text-ink font-medium">{priorityLabel(d.priority_suggested)}</p>
          </div>
          <div>
            <p className="text-xs text-ink-60 uppercase tracking-wider">Client</p>
            <p className="text-ink">{d.customer.name ?? "Inconnu"}</p>
          </div>
          <div>
            <p className="text-xs text-ink-60 uppercase tracking-wider">Langue</p>
            <p className="text-ink">{d.customer.language ?? "—"}</p>
          </div>
        </div>

        {d.summary && (
          <div>
            <p className="text-xs text-ink-60 uppercase tracking-wider mb-1">Résumé</p>
            <p className="text-sm text-ink whitespace-pre-wrap">{d.summary}</p>
          </div>
        )}

        <div>
          <p className="text-xs text-ink-60 uppercase tracking-wider mb-1">Analyse de l'assistant</p>
          {d.analysis ? (
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-2 text-xs text-ink-80">
              <span>Catégorie : {d.analysis.category}</span>
              <span>Intention : {d.analysis.intent}</span>
              <span>Urgence : {d.analysis.urgency}</span>
              <span>Sentiment : {sentimentWord(d.analysis.sentiment)}</span>
              <span>Source : {d.analysis.source}</span>
            </div>
          ) : (
            <p className="text-ink-60">Non disponible</p>
          )}
        </div>

        {d.rag_results.length > 0 && (
          <div>
            <p className="text-xs text-ink-60 uppercase tracking-wider mb-1">Documents consultés</p>
            <ul className="space-y-1 text-sm">
              {d.rag_results.map((r, i) => (
                <li key={i} className="text-ink">
                  [{r.title}]{r.page != null ? `, p. ${r.page}` : ""} — score {r.score.toFixed(2)}
                </li>
              ))}
            </ul>
          </div>
        )}

        {ticketRefs.length > 0 && (
          <div>
            <p className="text-xs text-ink-60 uppercase tracking-wider mb-1">Actions déjà réalisées</p>
            <ul className="space-y-1 text-sm">
              {ticketRefs.map((a) => (
                <li key={a.reference} className="text-ink">
                  {a.tool} :
                  <a
                    href={`/desk/tickets?q=${encodeURIComponent(a.reference ?? "")}`}
                    className="font-bold text-brand-700 underline underline-offset-4"
                    target="_blank"
                    rel="noopener noreferrer"
                  >
                    {a.reference}
                  </a>
                </li>
              ))}
            </ul>
          </div>
        )}

        <div className="border-t border-ink-10 pt-3">
          <p className="text-xs text-ink-60 uppercase tracking-wider mb-1">Derniers messages du client</p>
          <ul className="space-y-1 text-sm">
            {d.recent_messages.map((m, i) => (
              <li key={i} className="truncate text-ink-80">
                {m.sender === "customer" ? "Client : " : "Assistant : "}
                {m.content}
              </li>
            ))}
          </ul>
        </div>

        <p className="text-xs text-ink-50">
          Dossier créé le {formatRelative(d.created_at)}
        </p>
      </div>
    </details>
  );
}