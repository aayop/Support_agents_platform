import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useNavigate, useParams } from "react-router-dom";
import { conversationsApi } from "../../api/conversations";
import { ConversationList } from "../../components/chat/ConversationList";
import { ThreadView } from "../../components/chat/ThreadView";
import { ErrorNotice } from "../../components/Notice";
import { describeError } from "../../lib/errors";

/** Deux volets sur grand écran ; sur mobile, la liste ou la conversation selon l'adresse. */
export function ChatPage() {
  const { conversationId } = useParams();
  const navigate = useNavigate();
  const queryClient = useQueryClient();

  const list = useQuery({ queryKey: ["conversations"], queryFn: conversationsApi.list });
  const create = useMutation({
    mutationFn: () => conversationsApi.create(),
    onSuccess: async (conversation) => {
      await queryClient.invalidateQueries({ queryKey: ["conversations"] });
      navigate(`/chat/${conversation.id}`);
    },
  });

  return (
    <div className="grid h-[calc(100dvh-7.5rem)] gap-8 lg:h-[calc(100dvh-5rem)] lg:grid-cols-[19rem_1fr]">
      <div className={`${conversationId ? "hidden lg:block" : ""} min-h-0`}>
        {list.isPending ? (
          <p role="status" className="text-ink-60">Chargement de vos conversations…</p>
        ) : list.error ? (
          <ErrorNotice>{describeError(list.error).message}</ErrorNotice>
        ) : (
          <>
            {create.error && (
              <div className="mb-3">
                <ErrorNotice>{describeError(create.error).message}</ErrorNotice>
              </div>
            )}
            <ConversationList
              conversations={list.data.items}
              activeId={conversationId}
              creating={create.isPending}
              onCreate={() => create.mutate()}
            />
          </>
        )}
      </div>

      <div className={`${conversationId ? "" : "hidden lg:flex"} min-h-0 min-w-0 flex-col lg:border-l lg:border-ink-10 lg:pl-8`}>
        {conversationId ? (
          <>
            <button
              type="button"
              onClick={() => navigate("/chat")}
              className="mb-3 self-start font-bold text-brand-700 underline underline-offset-4 lg:hidden"
            >
              Toutes les conversations
            </button>
            <ThreadView key={conversationId} conversationId={conversationId} />
          </>
        ) : (
          <p className="max-w-md border-l-4 border-ink-20 pl-4 text-ink-80">
            Choisissez une conversation, ou démarrez-en une nouvelle pour poser votre question à l'assistant.
          </p>
        )}
      </div>
    </div>
  );
}
