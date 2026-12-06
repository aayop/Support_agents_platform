import { Upload } from "lucide-react";
import { useRef, useState, type DragEvent } from "react";
import { knowledgeApi } from "../../api/knowledge";
import { describeError } from "../../lib/errors";
import { Button } from "../Button";

export const MAX_UPLOAD_BYTES = 20 * 1024 * 1024;

interface Outcome {
  name: string;
  error?: string;
}

interface Props {
  knowledgeBaseId: string;
  onUploaded: () => void;
}

/** Envoie les fichiers un par un : l'ordre est préservé et une erreur n'interrompt pas les suivants. */
export function UploadZone({ knowledgeBaseId, onUploaded }: Props) {
  const inputRef = useRef<HTMLInputElement>(null);
  const [category, setCategory] = useState("");
  const [dragging, setDragging] = useState(false);
  const [progress, setProgress] = useState<{ current: number; total: number } | null>(null);
  const [failures, setFailures] = useState<Outcome[]>([]);

  async function upload(files: File[]) {
    if (!files.length) return;
    setFailures([]);
    const errors: Outcome[] = [];
    for (const [index, file] of files.entries()) {
      setProgress({ current: index + 1, total: files.length });
      if (file.size > MAX_UPLOAD_BYTES) {
        errors.push({ name: file.name, error: "Fichier trop volumineux (20 Mo maximum)." });
        continue;
      }
      try {
        await knowledgeApi.upload(knowledgeBaseId, file, category);
        onUploaded();
      } catch (error) {
        errors.push({ name: file.name, error: describeError(error).message });
      }
    }
    setProgress(null);
    setFailures(errors);
    if (inputRef.current) inputRef.current.value = "";
  }

  function onDrop(event: DragEvent) {
    event.preventDefault();
    setDragging(false);
    void upload(Array.from(event.dataTransfer.files));
  }

  const uploading = progress !== null;

  return (
    <section aria-label="Importer des documents">
      <div
        onDragOver={(e) => {
          e.preventDefault();
          setDragging(true);
        }}
        onDragLeave={() => setDragging(false)}
        onDrop={onDrop}
        className={`flex flex-wrap items-center justify-between gap-4 border-2 border-dashed p-5 motion-safe:transition-colors ${
          dragging ? "border-brand-600 bg-brand-50" : "border-ink-20 bg-white"
        }`}
      >
        <div>
          <p className="font-bold">Glissez vos documents ici</p>
          <p className="text-sm text-ink-60">PDF, DOCX ou TXT, 20 Mo maximum chacun.</p>
        </div>
        <div className="flex flex-wrap items-end gap-3">
          <div>
            <label htmlFor="upload-category" className="mb-1 block text-sm font-bold">
              Catégorie <span className="font-normal text-ink-60">(facultative)</span>
            </label>
            <input
              id="upload-category"
              value={category}
              maxLength={50}
              onChange={(e) => setCategory(e.target.value)}
              className="h-10 w-44 rounded-control border border-ink-20 bg-white px-3 hover:border-ink-40"
            />
          </div>
          <Button onClick={() => inputRef.current?.click()} disabled={uploading}>
            <Upload size={18} aria-hidden="true" />
            Choisir des fichiers
          </Button>
          <input
            ref={inputRef}
            type="file"
            multiple
            accept=".pdf,.docx,.txt"
            aria-label="Fichiers à importer"
            tabIndex={-1}
            className="sr-only"
            onChange={(e) => void upload(Array.from(e.target.files ?? []))}
          />
        </div>
      </div>

      {progress && (
        <p role="status" className="mt-3 text-ink-80">
          Envoi en cours… ({progress.current} sur {progress.total})
        </p>
      )}
      {failures.length > 0 && (
        <div role="alert" className="mt-3 border-l-4 border-status-critical bg-white px-4 py-3">
          <p className="font-bold">{failures.length === 1 ? "1 fichier n'a pas été importé" : `${failures.length} fichiers n'ont pas été importés`}</p>
          <ul className="mt-1 list-disc space-y-0.5 pl-5">
            {failures.map((f) => (
              <li key={f.name}>
                <strong>{f.name}</strong> : {f.error}
              </li>
            ))}
          </ul>
        </div>
      )}
    </section>
  );
}
