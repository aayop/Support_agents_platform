import { Plus } from "lucide-react";
import { useState } from "react";
import { Link } from "react-router-dom";
import type { Conversation } from "../../api/conversations";
import { formatRelative } from "../../lib/format";
import { Button } from "../Button";

function StatusLabel({ status }: { status: Conversation["status"] }) {
  if (status === "escalated") {
    return (
      <span className="flex items-center gap-1.5">
        <span aria-hidden="true" className="h-2 w-2 rounded-full bg-status-internal" />
        Avec un conseiller
      </span>
    );
  }
  if (status === "archived" || status === "closed") {
    return (
      <span className="flex items-center gap-1.5">
        <span aria-hidden="true" className="h-2 w-2 rounded-full bg-status-closed" />
        {status === "archived" ? "Archivée" : "Fermée"}
      </span>
    );
  }
  return null;
}

interface Props {
  conversations: Conversation[];
  activeId?: string;
  creating: boolean;
  onCreate: () => void;
}

export function ConversationList({ conversations, activeId, creating, onCreate }: Props) {
  const [showArchived, setShowArchived] = useState(false);
  const archivedCount = conversations.filter((c) => c.status === "archived").length;
  const visible = conversations.filter((c) => showArchived || c.status !== "archived");

  return (
    <div className="flex h-full flex-col">
      <h1 className="text-2xl font-semibold">Assistant</h1>
      <Button onClick={onCreate} disabled={creating} className="mb-5 mt-4 h-10 w-full">
        <Plus size={18} aria-hidden="true" />
        Nouvelle conversation
      </Button>

      {visible.length === 0 ? (
        <p className="border-l-4 border-ink-20 pl-4 text-ink-80">
          Aucune conversation pour l'instant. Démarrez-en une pour poser votre question.
        </p>
      ) : (
        <ul className="-mx-1 flex-1 space-y-1 overflow-y-auto px-1" aria-label="Vos conversations">
          {visible.map((conversation) => {
            const active = conversation.id === activeId;
            return (
              <li key={conversation.id}>
                <Link
                  to={`/chat/${conversation.id}`}
                  aria-current={active ? "page" : undefined}
                  className={`block rounded-control border-l-4 py-2.5 pl-3 pr-3 motion-safe:transition-colors ${
                    active ? "border-brand-600 bg-white" : "border-transparent hover:bg-ink-5"
                  }`}
                >
                  <span className={`block truncate ${active ? "font-bold" : ""}`}>{conversation.title ?? "Nouvelle conversation"}</span>
                  <span className="mt-0.5 flex flex-wrap items-center gap-x-3 text-sm text-ink-60">
                    <span>{formatRelative(conversation.updated_at)}</span>
                    <StatusLabel status={conversation.status} />
                  </span>
                </Link>
              </li>
            );
          })}
        </ul>
      )}

      {archivedCount > 0 && (
        <label className="mt-3 flex items-center gap-2 text-sm text-ink-80">
          <input type="checkbox" checked={showArchived} onChange={(e) => setShowArchived(e.target.checked)} className="h-4 w-4 accent-brand-600" />
          Afficher les conversations archivées ({archivedCount})
        </label>
      )}
    </div>
  );
}
