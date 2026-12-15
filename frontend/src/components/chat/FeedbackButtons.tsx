import { ThumbsDown, ThumbsUp } from "lucide-react";
import { useState } from "react";
import { conversationsApi } from "../../api/conversations";
import { describeError } from "../../lib/errors";

type Rating = 1 | -1;

/** Avis sur une réponse de l'assistant (FR-014). Le serveur garde un seul avis par réponse : le dernier clic l'emporte. */
export function FeedbackButtons({ interactionId }: { interactionId: string }) {
  const [rating, setRating] = useState<Rating | null>(null);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function send(next: Rating) {
    if (pending || next === rating) return;
    setPending(true);
    setError(null);
    try {
      await conversationsApi.feedback(interactionId, next);
      setRating(next);
    } catch (err) {
      setError(describeError(err).message);
    } finally {
      setPending(false);
    }
  }

  const base = "grid h-8 w-8 place-items-center rounded-control motion-safe:transition-colors disabled:opacity-50";
  const style = (active: boolean) => (active ? "bg-brand-100 text-brand-800" : "text-ink-60 hover:bg-ink-10 hover:text-ink");

  return (
    <div role="group" aria-label="Votre avis sur cette réponse" className="flex items-center gap-1">
      <button type="button" aria-label="Réponse utile" aria-pressed={rating === 1} disabled={pending} onClick={() => void send(1)} className={`${base} ${style(rating === 1)}`}>
        <ThumbsUp size={16} aria-hidden="true" />
      </button>
      <button type="button" aria-label="Réponse à améliorer" aria-pressed={rating === -1} disabled={pending} onClick={() => void send(-1)} className={`${base} ${style(rating === -1)}`}>
        <ThumbsDown size={16} aria-hidden="true" />
      </button>
      {rating !== null && !error && <span className="ml-1 text-sm text-ink-60" role="status">Merci pour votre avis.</span>}
      {error && <span className="ml-1 text-sm font-bold text-status-critical" role="alert">{error}</span>}
    </div>
  );
}
