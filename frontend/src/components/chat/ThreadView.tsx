import { Archive, UserRound } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { useNavigate } from "react-router-dom";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { ApiError } from "../../api/client";
import { conversationsApi, type ConversationDetail, type Message, type SendResult } from "../../api/conversations";
import { describeError } from "../../lib/errors";
import { Button } from "../Button";
import { ErrorNotice } from "../Notice";
import { Composer } from "./Composer";
import { MessageBubble } from "./MessageBubble";

export const ESCALATED_POLL_MS = 4000;

interface PendingMessage {
  key: string;
  content: string;
  status: "sending" | "failed";
  error?: string;
}

function newKey(): string {
  return globalThis.crypto?.randomUUID?.() ?? `${Date.now()}-${Math.random().toString(16).slice(2)}`;
}

/** Ajoute les messages renvoyés par l'API sans jamais dupliquer ceux déjà présents (rejeu d'une requête). */
export function mergeSendResult(detail: ConversationDetail, result: SendResult): ConversationDetail {
  const known = new Set(detail.messages.map((m) => m.id));
  const incoming = [result.user_message, result.ai_message].filter((m): m is Message => m !== null && !known.has(m.id));
  return {
    ...detail,
    status: result.conversation_status,
    messages: [...detail.messages, ...incoming].sort((a, b) => a.id - b.id),
    total_messages: detail.total_messages + incoming.length,
  };
}

export function ThreadView({ conversationId }: { conversationId: string }) {
  const queryClient = useQueryClient();
  const navigate = useNavigate();
  const detailKey = ["conversation", conversationId] as const;

  const { data, error, isPending } = useQuery({
    queryKey: detailKey,
    queryFn: () => conversationsApi.get(conversationId),
    // Une fois escaladée, la conversation reçoit les réponses d'un humain : on interroge régulièrement le serveur.
    refetchInterval: (query) => (query.state.data?.status === "escalated" ? ESCALATED_POLL_MS : false),
  });

  const [pending, setPending] = useState<PendingMessage[]>([]);
  const [aiError, setAiError] = useState<{ key: string; content: string } | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const logRef = useRef<HTMLDivElement>(null);

  // Défilement automatique vers le dernier message
  const messageCount = (data?.messages.length ?? 0) + pending.length;
  useEffect(() => {
    const el = logRef.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [messageCount, aiError]);

  async function send(content: string, key: string = newKey()) {
    setAiError(null);
    setActionError(null);
    setPending((list) => [...list.filter((p) => p.key !== key), { key, content, status: "sending" }]);
    try {
      const result = await conversationsApi.send(conversationId, content, key);
      queryClient.setQueryData<ConversationDetail>(detailKey, (old) => (old ? mergeSendResult(old, result) : old));
      void queryClient.invalidateQueries({ queryKey: ["conversations"] });
      setPending((list) => list.filter((p) => p.key !== key));
    } catch (err) {
      if (err instanceof ApiError && err.code === "AI_UNAVAILABLE") {
        // Le message client est enregistré côté serveur : on le recharge et on propose de relancer l'assistant.
        setPending((list) => list.filter((p) => p.key !== key));
        setAiError({ key, content });
        void queryClient.invalidateQueries({ queryKey: detailKey });
        return;
      }
      if (err instanceof ApiError && err.status >= 400 && err.status < 500) {
        void queryClient.invalidateQueries({ queryKey: detailKey }); // ex. conversation fermée entre-temps
      }
      setPending((list) => list.map((p) => (p.key === key ? { ...p, status: "failed", error: describeError(err).message } : p)));
    }
  }

  async function runAction(action: () => Promise<unknown>, after?: () => void) {
    setBusy(true);
    setActionError(null);
    try {
      await action();
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: detailKey }),
        queryClient.invalidateQueries({ queryKey: ["conversations"] }),
      ]);
      after?.();
    } catch (err) {
      setActionError(describeError(err).message);
    } finally {
      setBusy(false);
    }
  }

  if (isPending) return <p role="status" className="text-ink-60">Chargement de la conversation…</p>;
  if (error || !data) {
    return (
      <div role="alert" className="border-l-4 border-status-critical pl-4">
        <p className="font-bold">{describeError(error).message}</p>
        <button type="button" onClick={() => navigate("/chat")} className="mt-2 font-bold text-brand-700 underline underline-offset-4">
          Retourner à mes conversations
        </button>
      </div>
    );
  }

  const readOnly = data.status === "archived" || data.status === "closed";
  const escalated = data.status === "escalated";

  return (
    <section aria-label="Conversation" className="flex h-full min-h-0 flex-col">
      <header className="mb-3 flex flex-wrap items-center justify-between gap-3 border-b border-ink-10 pb-3">
        <h2 className="min-w-0 truncate text-xl font-semibold">{data.title ?? "Nouvelle conversation"}</h2>
        <div className="flex gap-2">
          {!escalated && (
            <Button
              variant="secondary"
              className="h-10 px-3.5"
              disabled={busy || readOnly}
              onClick={() => void runAction(() => conversationsApi.escalate(conversationId))}
            >
              <UserRound size={18} aria-hidden="true" />
              Parler à un conseiller
            </Button>
          )}
          <Button
            variant="ghost"
            className="h-10 px-3.5"
            disabled={busy || escalated || readOnly}
            onClick={() => void runAction(() => conversationsApi.archive(conversationId), () => navigate("/chat"))}
          >
            <Archive size={18} aria-hidden="true" />
            Archiver
          </Button>
        </div>
      </header>

      {escalated && (
        <p className="mb-3 border-l-4 border-status-internal bg-white px-4 py-2.5" role="status">
          {data.assigned_agent_id
            ? "Un conseiller a pris en charge votre conversation."
            : "En attente d'un conseiller. Vous pouvez continuer à écrire : il verra vos messages."}
        </p>
      )}
      {readOnly && (
        <p className="mb-3 border-l-4 border-status-closed bg-white px-4 py-2.5" role="status">
          Cette conversation est {data.status === "archived" ? "archivée" : "fermée"} : elle est en lecture seule.
        </p>
      )}
      {actionError && (
        <div className="mb-3">
          <ErrorNotice>{actionError}</ErrorNotice>
        </div>
      )}

      <div ref={logRef} className="min-h-0 flex-1 overflow-y-auto py-2" role="log" aria-label="Messages" aria-live="polite">
        {data.truncated && (
          <p className="mb-3 text-center text-sm text-ink-60">Seuls les messages les plus récents sont affichés.</p>
        )}
        {data.messages.length === 0 && pending.length === 0 ? (
          <p className="border-l-4 border-ink-20 pl-4 text-ink-80">
            Posez votre question : l'assistant répond à partir de la documentation de l'entreprise.
          </p>
        ) : (
          <ul className="space-y-4">
            {data.messages.map((message) => (
              <MessageBubble key={message.id} message={message} />
            ))}
            {pending.map((item) => (
              <li key={item.key} className="ml-auto flex max-w-[88%] flex-col items-end sm:max-w-[75%]">
                <div className="rounded-bubble rounded-br-sm border border-ink-10 bg-white px-4 py-3 text-ink">
                  <p className="whitespace-pre-wrap break-words">{item.content}</p>
                </div>
                {item.status === "sending" ? (
                  <span className="mt-1 text-xs text-ink-60">Envoi…</span>
                ) : (
                  <div className="mt-1 text-right text-sm">
                    <p className="font-bold text-status-critical">Non envoyé. {item.error}</p>
                    <div className="mt-1 flex justify-end gap-3">
                      <button type="button" className="font-bold text-brand-700 underline underline-offset-4" onClick={() => void send(item.content, item.key)}>
                        Réessayer
                      </button>
                      <button type="button" className="text-ink-80 underline underline-offset-4" onClick={() => setPending((l) => l.filter((p) => p.key !== item.key))}>
                        Retirer
                      </button>
                    </div>
                  </div>
                )}
              </li>
            ))}
          </ul>
        )}

        {aiError && (
          <div role="alert" className="mt-4 border-l-4 border-status-waiting bg-white px-4 py-3">
            <p className="font-bold">L'assistant est momentanément indisponible.</p>
            <p className="text-ink-80">Votre message est bien enregistré. Vous pouvez relancer la réponse ou demander un conseiller.</p>
            <button
              type="button"
              onClick={() => void send(aiError.content, aiError.key)}
              className="mt-2 font-bold text-brand-700 underline underline-offset-4"
            >
              Réessayer
            </button>
          </div>
        )}
      </div>

      <Composer
        key={conversationId}
        disabled={readOnly}
        placeholder={escalated ? "Écrivez à votre conseiller…" : "Posez votre question…"}
        onSend={(content) => void send(content)}
      />
    </section>
  );
}
