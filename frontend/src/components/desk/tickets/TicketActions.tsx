import { useState, type FormEvent, type ReactNode } from "react";
import { ticketsApi, type Priority, type SupportAgent, type TicketCategory, type TicketDetail } from "../../../api/tickets";
import type { Role } from "../../../api/types";
import { availableActions, categoryLabel, PRIORITIES, PRIORITY_VIEW, type StatusAction } from "../../../lib/tickets";
import { Button } from "../../Button";
import { SelectField } from "../../SelectField";

interface Props {
  ticket: TicketDetail;
  role: Role;
  agentId: string | null;
  agents: SupportAgent[];
  categories: TicketCategory[];
  busy: boolean;
  /** Exécute un appel qui renvoie le ticket à jour ; false si le serveur a refusé. */
  run: (action: () => Promise<TicketDetail>) => Promise<boolean>;
}

function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="border-t border-ink-10 pt-4 first:border-t-0 first:pt-0">
      <h3 className="mb-2 text-sm font-bold uppercase tracking-wider text-ink-60">{title}</h3>
      {children}
    </section>
  );
}

export function TicketActions({ ticket, role, agentId, agents, categories, busy, run }: Props) {
  const [noteAction, setNoteAction] = useState<StatusAction | null>(null);
  const [note, setNote] = useState("");
  const [chosenAgent, setChosenAgent] = useState("");
  const closed = ticket.status === "closed";
  const actions = availableActions(ticket, role);

  async function execute(action: StatusAction, resolutionNote?: string) {
    const ok = await run(() => {
      switch (action.kind) {
        case "resolve":
          return ticketsApi.resolve(ticket.id, resolutionNote ?? "");
        case "close":
          return ticketsApi.close(ticket.id);
        case "reopen":
          return ticketsApi.reopen(ticket.id);
        default:
          return ticketsApi.patch(ticket.id, { status: action.target });
      }
    });
    if (ok) {
      setNoteAction(null);
      setNote("");
    }
  }

  function submitNote(event: FormEvent) {
    event.preventDefault();
    if (noteAction && note.trim().length >= 3) void execute(noteAction, note.trim());
  }

  return (
    <div className="space-y-4">
      <Section title="Statut">
        <div className="flex flex-col gap-2">
          {actions.map((action) => (
            <div key={action.target + action.kind}>
              <Button
                variant={action.needsNote || action.kind === "patch" ? "secondary" : "primary"}
                className="w-full"
                disabled={busy || Boolean(action.blocked)}
                onClick={() => (action.needsNote ? setNoteAction(action) : void execute(action))}
              >
                {action.label}
              </Button>
              {action.blocked && <p className="mt-1 text-sm text-ink-60">{action.blocked}</p>}
            </div>
          ))}
        </div>
        {noteAction && (
          <form onSubmit={submitNote} className="mt-3 border-l-4 border-status-resolved bg-white p-3">
            <label htmlFor="resolution-note" className="mb-1 block text-sm font-bold text-ink">
              Note de résolution (obligatoire, visible par le client)
            </label>
            <textarea
              id="resolution-note"
              rows={3}
              maxLength={5000}
              value={note}
              onChange={(e) => setNote(e.target.value)}
              className="w-full resize-y rounded-control border border-ink-20 bg-white px-3 py-2 text-ink"
            />
            <div className="mt-2 flex gap-2">
              <Button type="submit" disabled={busy || note.trim().length < 3}>
                Confirmer la résolution
              </Button>
              <Button variant="ghost" onClick={() => setNoteAction(null)}>
                Annuler
              </Button>
            </div>
          </form>
        )}
      </Section>

      <Section title="Assignation">
        <p className="mb-2 text-ink">{ticket.assigned_agent_name ?? "Personne n'est assigné"}</p>
        {!closed && (
          <>
            {agentId && ticket.assigned_agent_id !== agentId && (
              <Button variant="secondary" className="mb-3 w-full" disabled={busy} onClick={() => void run(() => ticketsApi.assign(ticket.id, null))}>
                Me l'assigner
              </Button>
            )}
            <SelectField label="Assigner à un agent" value={chosenAgent} onChange={(e) => setChosenAgent(e.target.value)} disabled={busy}>
              <option value="">Choisir un agent…</option>
              {agents.map((a) => (
                <option key={a.id} value={a.id} disabled={a.active_tickets >= a.max_load && a.id !== ticket.assigned_agent_id}>
                  {a.name} ({a.active_tickets}/{a.max_load})
                </option>
              ))}
            </SelectField>
            <Button
              variant="secondary"
              className="mt-2 w-full"
              disabled={busy || !chosenAgent || chosenAgent === ticket.assigned_agent_id}
              onClick={async () => {
                if (await run(() => ticketsApi.assign(ticket.id, chosenAgent))) setChosenAgent("");
              }}
            >
              Assigner
            </Button>
          </>
        )}
      </Section>

      <Section title="Classement">
        <div className="space-y-3">
          <SelectField
            label="Priorité"
            value={ticket.priority}
            disabled={busy || closed}
            onChange={(e) => void run(() => ticketsApi.patch(ticket.id, { priority: e.target.value as Priority }))}
          >
            {PRIORITIES.map((p) => (
              <option key={p} value={p}>
                {PRIORITY_VIEW[p].label}
              </option>
            ))}
          </SelectField>
          <SelectField
            label="Catégorie"
            value={String(ticket.category.id)}
            disabled={busy || closed}
            onChange={(e) => void run(() => ticketsApi.patch(ticket.id, { category_id: Number(e.target.value) }))}
          >
            {categories.map((c) => (
              <option key={c.id} value={c.id}>
                {categoryLabel(c)}
              </option>
            ))}
          </SelectField>
          {closed && <p className="text-sm text-ink-60">Un ticket clos ne se modifie pas.</p>}
        </div>
      </Section>
    </div>
  );
}
