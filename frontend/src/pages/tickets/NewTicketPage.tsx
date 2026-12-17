import { useState, type FormEvent } from "react";
import { Link, useNavigate } from "react-router-dom";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { ApiError } from "../../api/client";
import { ticketsApi } from "../../api/tickets";
import { Button } from "../../components/Button";
import { ErrorNotice } from "../../components/Notice";
import { SelectField } from "../../components/SelectField";
import { TextField } from "../../components/TextField";
import { describeError } from "../../lib/errors";
import { categoryLabel } from "../../lib/tickets";

type Errors = { subject?: string; category?: string; description?: string };

/** Création d'une demande par le client : /tickets/new. La priorité est fixée par l'équipe, jamais par le client. */
export function NewTicketPage() {
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const categories = useQuery({ queryKey: ["ticket-categories"], queryFn: ticketsApi.categories, staleTime: 5 * 60_000 });

  const [subject, setSubject] = useState("");
  const [categoryId, setCategoryId] = useState("");
  const [description, setDescription] = useState("");
  const [errors, setErrors] = useState<Errors>({});
  const [formError, setFormError] = useState<string | null>(null);
  const [duplicate, setDuplicate] = useState<string | null>(null);
  const [pending, setPending] = useState(false);

  async function send(allowDuplicate: boolean) {
    setPending(true);
    setFormError(null);
    setDuplicate(null);
    try {
      const ticket = await ticketsApi.create({
        subject: subject.trim(),
        description: description.trim(),
        category_id: Number(categoryId),
        ...(allowDuplicate ? { allow_duplicate: true } : {}),
      });
      void queryClient.invalidateQueries({ queryKey: ["tickets"] });
      navigate(`/tickets/${ticket.id}`, { replace: true });
    } catch (error) {
      if (error instanceof ApiError && error.code === "TICKET_DUPLICATE_SUSPECTED") setDuplicate(error.message);
      else setFormError(describeError(error).message);
      setPending(false);
    }
  }

  function onSubmit(event: FormEvent) {
    event.preventDefault();
    const next: Errors = {};
    if (subject.trim().length < 3) next.subject = "Indiquez un sujet d'au moins 3 caractères.";
    if (!categoryId) next.category = "Choisissez une catégorie.";
    if (!description.trim()) next.description = "Décrivez votre demande.";
    setErrors(next);
    if (Object.keys(next).length) return;
    void send(false);
  }

  return (
    <div className="max-w-2xl">
      <p className="mb-4">
        <Link to="/tickets" className="font-bold text-brand-700 underline underline-offset-4">
          Retour à mes demandes
        </Link>
      </p>
      <h1 className="text-3xl font-semibold">Nouvelle demande</h1>
      <p className="mt-2 text-ink-80">
        Une réponse peut être immédiate : posez d'abord votre question à{" "}
        <Link to="/chat" className="font-bold text-brand-700 underline underline-offset-4">
          l'assistant
        </Link>
        . Sinon, décrivez votre problème ici et un conseiller vous répondra.
      </p>

      <form onSubmit={onSubmit} noValidate className="mt-6 space-y-5">
        {formError && <ErrorNotice>{formError}</ErrorNotice>}
        {duplicate && (
          <div role="alert" className="rounded-panel border-l-4 border-status-waiting bg-white px-4 py-3 text-ink">
            <p>{duplicate}</p>
            <Button variant="secondary" className="mt-3" disabled={pending} onClick={() => void send(true)}>
              Créer quand même
            </Button>
          </div>
        )}
        <TextField label="Sujet" value={subject} maxLength={200} onChange={(e) => setSubject(e.target.value)} error={errors.subject} />
        <SelectField label="Catégorie" value={categoryId} onChange={(e) => setCategoryId(e.target.value)} aria-invalid={errors.category ? true : undefined}>
          <option value="">Choisir une catégorie…</option>
          {categories.data?.map((c) => (
            <option key={c.id} value={c.id}>
              {categoryLabel(c)}
            </option>
          ))}
        </SelectField>
        {errors.category && <p className="-mt-3 text-sm font-bold text-status-critical">{errors.category}</p>}
        <div>
          <label htmlFor="ticket-description" className="mb-1.5 block font-bold text-ink">
            Description
          </label>
          <textarea
            id="ticket-description"
            rows={6}
            maxLength={5000}
            value={description}
            onChange={(e) => setDescription(e.target.value)}
            aria-invalid={errors.description ? true : undefined}
            className={`w-full resize-y rounded-control border bg-white px-3 py-2.5 text-ink ${errors.description ? "border-status-critical" : "border-ink-20 hover:border-ink-40"}`}
          />
          {errors.description && <p className="mt-1.5 text-sm font-bold text-status-critical">{errors.description}</p>}
        </div>
        <Button type="submit" disabled={pending}>
          {pending ? "Envoi…" : "Envoyer la demande"}
        </Button>
      </form>
    </div>
  );
}
