import { useState, type FormEvent } from "react";
import type { Chunking, ChunkStrategy, KnowledgeBase, KnowledgeBaseInput } from "../../api/knowledge";
import type { Language } from "../../api/types";
import { describeError } from "../../lib/errors";
import { Button } from "../Button";
import { ErrorNotice } from "../Notice";
import { TextField } from "../TextField";

export const DEFAULT_CHUNKING: Chunking = { strategy: "recursive", size: 1600, overlap: 240 };

export interface KbErrors {
  name?: string;
  size?: string;
  overlap?: string;
}

/** Mêmes bornes que le serveur (le serveur reste l'autorité). */
export function validateKb(values: { name: string; size: number; overlap: number }): KbErrors {
  const errors: KbErrors = {};
  if (values.name.trim().length < 2) errors.name = "Saisissez un nom (2 caractères minimum).";
  if (!Number.isInteger(values.size) || values.size < 200 || values.size > 8000) {
    errors.size = "La taille doit être comprise entre 200 et 8 000 caractères.";
  } else if (!Number.isInteger(values.overlap) || values.overlap < 0 || values.overlap > Math.floor(values.size / 2)) {
    errors.overlap = "Le chevauchement doit être compris entre 0 et la moitié de la taille.";
  }
  return errors;
}

const LANGUAGES: { value: Language; label: string }[] = [
  { value: "fr", label: "Français" },
  { value: "en", label: "English" },
  { value: "ar", label: "العربية" },
];

interface Props {
  initial?: KnowledgeBase;
  onSubmit: (input: KnowledgeBaseInput) => Promise<void>;
  onCancel: () => void;
}

export function KnowledgeBaseForm({ initial, onSubmit, onCancel }: Props) {
  const [name, setName] = useState(initial?.name ?? "");
  const [description, setDescription] = useState(initial?.description ?? "");
  const [language, setLanguage] = useState<Language>(initial?.language ?? "fr");
  const [strategy, setStrategy] = useState<ChunkStrategy>(initial?.chunking.strategy ?? DEFAULT_CHUNKING.strategy);
  const [size, setSize] = useState(String(initial?.chunking.size ?? DEFAULT_CHUNKING.size));
  const [overlap, setOverlap] = useState(String(initial?.chunking.overlap ?? DEFAULT_CHUNKING.overlap));
  const [errors, setErrors] = useState<KbErrors>({});
  const [formError, setFormError] = useState<string | null>(null);
  const [pending, setPending] = useState(false);

  async function submit(event: FormEvent) {
    event.preventDefault();
    setFormError(null);
    const found = validateKb({ name, size: Number(size), overlap: Number(overlap) });
    setErrors(found);
    if (Object.keys(found).length) return;
    setPending(true);
    try {
      await onSubmit({
        name: name.trim(),
        description: description.trim() || null,
        language,
        chunking: { strategy, size: Number(size), overlap: Number(overlap) },
      });
    } catch (error) {
      setFormError(describeError(error).message);
      setPending(false);
    }
  }

  return (
    <form onSubmit={submit} noValidate className="space-y-4 border-l-4 border-brand-600 bg-white p-5" aria-label={initial ? "Modifier la base" : "Nouvelle base"}>
      <h2 className="text-lg font-semibold">{initial ? "Modifier la base" : "Nouvelle base de connaissances"}</h2>
      {formError && <ErrorNotice>{formError}</ErrorNotice>}
      <TextField label="Nom" value={name} onChange={(e) => setName(e.target.value)} error={errors.name} />
      <div>
        <label htmlFor="kb-description" className="mb-1.5 block font-bold">
          Description <span className="font-normal text-ink-60">(facultative)</span>
        </label>
        <textarea
          id="kb-description"
          rows={2}
          value={description}
          onChange={(e) => setDescription(e.target.value)}
          className="w-full rounded-control border border-ink-20 bg-white px-3 py-2 hover:border-ink-40"
        />
      </div>
      {initial ? (
        <p className="text-ink-80">
          Langue : <strong>{LANGUAGES.find((l) => l.value === initial.language)?.label}</strong> (non modifiable)
        </p>
      ) : (
        <div>
          <label htmlFor="kb-language" className="mb-1.5 block font-bold">
            Langue des documents
          </label>
          <select
            id="kb-language"
            value={language}
            onChange={(e) => setLanguage(e.target.value as Language)}
            className="h-11 w-full rounded-control border border-ink-20 bg-white px-3 hover:border-ink-40"
          >
            {LANGUAGES.map((l) => (
              <option key={l.value} value={l.value}>
                {l.label}
              </option>
            ))}
          </select>
        </div>
      )}

      <details className="border border-ink-10 p-3" open={Boolean(errors.size || errors.overlap)}>
        <summary className="cursor-pointer font-bold">Découpage des documents</summary>
        <div className="mt-3 space-y-4">
          <div>
            <label htmlFor="kb-strategy" className="mb-1.5 block font-bold">
              Méthode
            </label>
            <select
              id="kb-strategy"
              value={strategy}
              onChange={(e) => setStrategy(e.target.value as ChunkStrategy)}
              className="h-11 w-full rounded-control border border-ink-20 bg-white px-3 hover:border-ink-40"
            >
              <option value="recursive">Récursif (respecte paragraphes et phrases)</option>
              <option value="fixed">Taille fixe (simple, sert de référence)</option>
            </select>
          </div>
          <TextField
            label="Taille des extraits (caractères)"
            type="number"
            inputMode="numeric"
            hint="1 600 caractères correspondent à environ 400 tokens (le modèle d'embeddings en lit 512 au plus)."
            value={size}
            onChange={(e) => setSize(e.target.value)}
            error={errors.size}
          />
          <TextField
            label="Chevauchement (caractères)"
            type="number"
            inputMode="numeric"
            hint="Passage repris d'un extrait à l'autre. Au plus la moitié de la taille."
            value={overlap}
            onChange={(e) => setOverlap(e.target.value)}
            error={errors.overlap}
          />
          {initial && <p className="text-sm text-ink-60">Ces réglages s'appliquent à la prochaine indexation : réindexez les documents existants pour les appliquer.</p>}
        </div>
      </details>

      <div className="flex gap-3">
        <Button type="submit" disabled={pending}>
          {pending ? "Enregistrement…" : initial ? "Enregistrer" : "Créer la base"}
        </Button>
        <Button variant="ghost" onClick={onCancel} disabled={pending}>
          Annuler
        </Button>
      </div>
    </form>
  );
}
