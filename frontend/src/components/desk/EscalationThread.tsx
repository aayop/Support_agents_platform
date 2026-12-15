import { useEffect, useRef, useState } from "react";
import { useNavigate } from "react-router-dom";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { ApiError } from "../../api/client";
import {
  staffConversationsApi,
  conversationsApi,
  type ConversationDetail,
  type ConversationStatus,
  type Message,
} from "../../api/conversations";
import { describeError } from "../../lib/errors";
import { Button } from "../../components/Button";
import { ErrorNotice } from "../../components/Notice";
import { StaffComposer } from "./StaffComposer";
import { MessageBubble } from "../../components/chat/MessageBubble";
import { DossierPanel } from "./DossierPanel";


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

interface Props {
  conversationId: string;
  agentId: string | null;
  onReleased: () => void;
  onError: () => void;
}

export function EscalationThread({
  conversationId,
  agentId,
  onReleased,
  onError,
}: Props) {
  const queryClient = useQueryClient();
  const navigate = useNavigate();
  const detailKey = ["conversation", conversationId] as const;

  const { data, error, isPending } = useQuery({
    queryKey: detailKey,
    queryFn: () => conversationsApi.get(conversationId),
    refetchInterval: (query) =>
      query.state.data?.status === "escalated" ? ESCALATED_POLL_MS : false,
  });

  const [pending, setPending] = useState<PendingMessage[]>([]);
  const [actionError, setActionError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const logRef = useRef<HTMLDivElement>(null);
  const [releaseConfirmed, setReleaseConfirmed] = useState(false);

  const messageCount = (data?.messages.length ?? 0) + pending.length;
  useEffect(() => {
    const el = logRef.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [messageCount]);

  if (isPending) {
    return <p role="status" className="text-ink-60">Chargement de la conversation…</p>;
  }

  if (error || !data) {
    if (error instanceof ApiError && error.code === "CONVERSATION_NOT_FOUND") {
      return (
        <div role="alert" className="border-l-4 border-status-critical pl-4">
          <p className="font-bold">{describeError(error).message}</p>
          <button
            type="button"
            onClick={() => {
              navigate("/desk/escalations");
              onError();
            }}
            className="mt-2 font-bold text-brand-700 underline underline-offset-4"
          >
            Retour à la liste des escalades
          </button>
        </div>
      );
    }
    return (
      <div role="alert" className="border-l-4 border-status-critical pl-4">
        <p className="font-bold">{describeError(error).message}</p>
        <button
          type="button"
          onClick={() => navigate("/desk/escalations")}
          className="mt-2 font-bold text-brand-700 underline underline-offset-4"
        >
          Retour à la liste des escalades
        </button>
      </div>
    );
  }

  const conv = data;
  const escalated = conv.status === "escalated";
  const canTakeover = agentId !== null && escalated && conv.assigned_agent_id === null;
  const canRelease = agentId !== null && escalated && conv.assigned_agent_id === agentId;
  const canWrite = escalated && conv.assigned_agent_id === agentId;
  async function send(content: string, key: string = newKey()) {
    setActionError(null);
    setPending((list) => [...list.filter((p) => p.key !== key), { key, content, status: "sending" }]);
    try {
      const result = await conversationsApi.send(conversationId, content, key);
      queryClient.setQueryData<ConversationDetail>(detailKey, (old) =>
        old ? mergeSendResult(old, result) : old
      );
      void queryClient.invalidateQueries({ queryKey: ["escalations"] });
      setPending((list) => list.filter((p) => p.key !== key));
    } catch (err) {
      if (err instanceof ApiError && err.code === "AI_UNAVAILABLE") {
        setPending((list) => list.filter((p) => p.key !== key));
        void queryClient.invalidateQueries({ queryKey: detailKey });
        return;
      }
      setPending((list) =>
        list.map((p) =>
          p.key === key ? { ...p, status: "failed", error: describeError(err).message } : p
        )
      );
    }
  }

  async function runTakeover() {
    setBusy(true);
    setActionError(null);
    try {
      await staffConversationsApi.takeover(conversationId);
      await queryClient.invalidateQueries({ queryKey: detailKey });
      void queryClient.invalidateQueries({ queryKey: ["escalations"] });
    } catch (err) {
      if (err instanceof ApiError && err.code === "CONVERSATION_ALREADY_TAKEN") {
        setActionError("Un autre agent a déjà pris cette conversation.");
      } else {
        setActionError(describeError(err).message);
      }
      void queryClient.invalidateQueries({ queryKey: detailKey });
      void queryClient.invalidateQueries({ queryKey: ["escalations"] });
    } finally {
      setBusy(false);
    }
  }

  async function runRelease() {
    setBusy(true);
    setActionError(null);
    try {
      await staffConversationsApi.release(conversationId);
      await queryClient.invalidateQueries({ queryKey: detailKey });
      void queryClient.invalidateQueries({ queryKey: ["escalations"] });
      setReleaseConfirmed(true);
      setTimeout(() => {
        setReleaseConfirmed(false);
        navigate("/desk/escalations");
        onReleased();
      }, 1500);
    } catch (err) {
      setActionError(describeError(err).message);
    } finally {
      setBusy(false);
    }
  }

  if (releaseConfirmed) {
    return (
      <div className="flex flex-col items-center justify-center h-full text-ink-80">
        <p className="font-bold">Conversation rendue à l'assistant.</p>
        <button
          type="button"
          onClick={() => navigate("/desk/escalations")}
          className="mt-4 font-bold text-brand-700 underline underline-offset-4"
        >
          Retour à la liste
        </button>
      </div>
    );
  }

  const readOnly = conv.status === "archived" || conv.status === "closed";
  return (
    <section aria-label="Conversation" className="flex h-full min-h-0 flex-col">
      <header className="mb-3 flex flex-wrap items-center justify-between gap-3 border-b border-ink-10 pb-3">
        <div>
          <h2 className="min-w-0 truncate text-xl font-semibold">
            {conv.title ?? "Nouvelle conversation"}
          </h2>
          <p className="text-sm text-ink-60">
            {conv.customer_name ?? "Client inconnu"}
            {conv.escalation_reason ? ` • ${conv.escalation_reason}` : ""}
          </p>
        </div>
        <div className="flex gap-2">
          {canTakeover && (
            <Button
              variant="primary"
              className="h-10 px-3.5"
              disabled={busy}
              onClick={() => void runTakeover()}
            >
              Prendre en charge
            </Button>
          )}
          {canRelease && (
            <Button
              variant="ghost"
              className="h-10 px-3.5"
              disabled={busy}
              onClick={() => void runRelease()}
            >
              Rendre à l'assistant
            </Button>
          )}
        </div>
      </header>

      <DossierPanel detail={conv} />

      {actionError && (
        <div className="mb-3">
          <ErrorNotice>{actionError}</ErrorNotice>
        </div>
      )}

      {!escalated && (
        <p className="mb-3 border-l-4 border-status-closed bg-white px-4 py-2.5" role="status">
          Cette conversation n'est plus escaladée.
        </p>
      )}

      <div ref={logRef} className="min-h-0 flex-1 overflow-y-auto py-2" role="log" aria-live="polite">
        {conv.messages.length === 0 && pending.length === 0 ? (
          <p className="border-l-4 border-ink-20 pl-4 text-ink-80">
            Aucun message pour l'instant.
          </p>
        ) : (
          <ul className="space-y-4">
            {conv.messages.map((message) => (
              <MessageBubble key={message.id} message={message} viewer="staff" />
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
                      <button
                        type="button"
                        className="font-bold text-brand-700 underline underline-offset-4"
                        onClick={() => void send(item.content, item.key)}
                      >
                        Réessayer
                      </button>
                      <button
                        type="button"
                        className="text-ink-80 underline underline-offset-4"
                        onClick={() => setPending((l) => l.filter((p) => p.key !== item.key))}
                      >
                        Retirer
                      </button>
                    </div>
                  </div>
                )}
              </li>
            ))}
          </ul>
        )}
      </div>

      <StaffComposer
        key={conversationId}
        disabled={!canWrite || readOnly}
        disabledReason={
          !escalated
            ? "Cette conversation n'est plus escaladée."
            : !canWrite
              ? "Prenez en charge la conversation pour répondre."
              : null
        }
        placeholder={
          !escalated
            ? "Conversation fermée"
            : !canWrite
              ? "Prenez le contrôle pour répondre."
              : "Écrivez à votre conseiller…"
        }
        onSend={(content) => void send(content)}
      />
    </section>
  );
}

function mergeSendResult(detail: ConversationDetail, result: { user_message: Message; ai_message: Message | null; conversation_status: string }): ConversationDetail {
  const known = new Set(detail.messages.map((m) => m.id));
  const incoming = [result.user_message, result.ai_message].filter(
    (m): m is Message => m !== null && !known.has(m.id)
  );
  return {
    ...detail,
    status: result.conversation_status as ConversationStatus,
    messages: [...detail.messages, ...incoming].sort((a, b) => a.id - b.id),
    total_messages: detail.total_messages + incoming.length,
  };
}