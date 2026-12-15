import { useLocation, useNavigate, useParams } from "react-router-dom";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useAuth } from "../../auth/AuthContext";
import { staffConversationsApi } from "../../api/conversations";
import { describeError } from "../../lib/errors";
import { ErrorNotice } from "../../components/Notice";
import { EscalationList } from "../../components/desk/EscalationList";
import { EscalationThread } from "../../components/desk/EscalationThread";

/** Page des escalades pour le personnel (support_agent, admin).
 *
 * Deux volets sur grand écran ; sur mobile, la liste ou le fil selon l'URL.
 * URL: /desk/escalations[/:conversationId]
 */
export function EscalationsPage() {
  const { conversationId } = useParams<{ conversationId?: string }>();
  const { pathname } = useLocation();
  const navigate = useNavigate();
  const { user } = useAuth();
  const queryClient = useQueryClient();
  const agentId = user?.agent_id ?? null;

  const list = useQuery({
    queryKey: ["escalations"],
    queryFn: staffConversationsApi.listEscalated,
    refetchInterval: 10_000,
  });

  const waitingCount = list.data?.items.filter(
    (c) => c.assigned_agent_id === null,
  ).length ?? 0;

  return (
    <div className="grid h-[calc(100dvh-7.5rem)] gap-8 lg:h-[calc(100dvh-5rem)] lg:grid-cols-[19rem_1fr]">
      {/* Volet gauche : liste des escalades */}
      <div className={`${conversationId ? "hidden lg:block" : ""} min-h-0`}>
        {list.isPending ? (
          <p role="status" className="text-ink-60">Chargement des escalades…</p>
        ) : list.error ? (
          <ErrorNotice>{describeError(list.error).message}</ErrorNotice>
        ) : (
          <>
            <h1 className="text-2xl font-semibold mb-3">
              Escalades ({waitingCount} en attente)
            </h1>
            <EscalationList
              conversations={list.data.items}
              activeId={conversationId ?? undefined}
              agentId={agentId}
              onSelect={(id) => {
                if (conversationId) {
                  navigate(`/desk/escalations/${id}`);
                } else {
                  navigate(`/desk/escalations/${id}`);
                }
              }}
            />
          </>
        )}
      </div>

      {/* Volet droit : fil de la conversation sélectionnée */}
      <div className={`${conversationId ? "" : "hidden lg:flex"} min-h-0 min-w-0 flex-col lg:border-l lg:border-ink-10 lg:pl-8`}>
        {conversationId ? (
          <>
            <button
              type="button"
              onClick={() => navigate("/desk/escalations")}
              className="mb-3 self-start font-bold text-brand-700 underline underline-offset-4 lg:hidden"
            >
              Retour à la liste des escalades
            </button>
            <EscalationThread
              conversationId={conversationId}
              agentId={agentId}
              onReleased={() => {
                navigate("/desk/escalations");
                queryClient.invalidateQueries({ queryKey: ["escalations"] });
              }}
              onError={() => {
                navigate("/desk/escalations");
              }}
            />
          </>
        ) : (
          <p className="max-w-md border-l-4 border-ink-20 pl-4 text-ink-80">
            Choisissez une conversation à gauche pour reprendre le contrôle.
          </p>
        )}
      </div>

      {/* Mobile : gestion du basculement liste <-> fil */}
      {conversationId && !pathname.includes("/desk/escalations/") ? null : null}
    </div>
  );
}