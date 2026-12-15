import { useState, type FormEvent, type KeyboardEvent } from "react";
import { Button } from "../Button";

export const MAX_LENGTH = 4000;

interface Props {
  disabled: boolean;
  disabledReason: string | null;
  placeholder: string;
  onSend: (content: string) => void;
}

export function StaffComposer({
  disabled,
  disabledReason,
  placeholder,
  onSend,
}: Props) {
  const [value, setValue] = useState("");
  const canSend = !disabled && value.trim().length > 0;

  function submit(event?: FormEvent) {
    event?.preventDefault();
    if (!canSend) return;
    onSend(value.trim());
    setValue("");
  }

  function onKeyDown(event: KeyboardEvent<HTMLTextAreaElement>) {
    if (event.key === "Enter" && !event.shiftKey && !event.nativeEvent.isComposing) {
      event.preventDefault();
      submit();
    }
  }

  return (
    <form onSubmit={submit} className="border-t border-ink-10 bg-paper pt-4">
      <div className="flex items-end gap-3">
        <div className="flex-1">
          <label htmlFor="composer" className="sr-only">
            Votre message
          </label>
          <textarea
            id="composer"
            rows={2}
            maxLength={MAX_LENGTH}
            value={value}
            disabled={disabled}
            placeholder={placeholder}
            onChange={(e) => setValue(e.target.value)}
            onKeyDown={onKeyDown}
            className="max-h-40 min-h-[3.5rem] w-full resize-y rounded-control border border-ink-20 bg-white px-3 py-2.5 placeholder:text-ink-40 hover:border-ink-40 disabled:bg-ink-5"
          />
          {value.length > MAX_LENGTH - 500 && (
            <p className="mt-1 text-sm text-ink-60" aria-live="polite">
              {value.length} / {MAX_LENGTH}
            </p>
          )}
        </div>
        <Button type="submit" disabled={!canSend} className="h-14">
          Envoyer
        </Button>
      </div>
      {disabled && disabledReason && (
        <p className="mt-2 text-sm text-ink-60">{disabledReason}</p>
      )}
      {!disabled && (
        <p className="mt-2 text-sm text-ink-60">
          Entrée pour envoyer, Maj + Entrée pour aller à la ligne.
        </p>
      )}
    </form>
  );
}