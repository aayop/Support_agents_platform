import type { ReactNode } from "react";

/** Pages dont le backend existe déjà et dont l'interface arrive aux étapes suivantes. */
function Upcoming({ title, intro, items }: { title: string; intro: string; items: string[] }): ReactNode {
  return (
    <div className="max-w-2xl">
      <h1 className="text-3xl font-semibold">{title}</h1>
      <p className="mt-3 text-ink-80">{intro}</p>
      <div className="mt-8 border-l-4 border-ink-20 pl-5">
        <p className="font-bold">Cette page sera construite à une prochaine étape :</p>
        <ul className="mt-2 list-disc space-y-1 pl-5 text-ink-80">
          {items.map((item) => (
            <li key={item}>{item}</li>
          ))}
        </ul>
      </div>
    </div>
  );
}

export const MyTicketsPage = () => (
  <Upcoming
    title="Mes demandes"
    intro="Suivez l'avancement de vos demandes de support."
    items={["Liste filtrable de vos tickets", "Détail avec échanges et statut", "Création d'une demande"]}
  />
);

export const TicketQueuePage = () => (
  <Upcoming
    title="Demandes"
    intro="Traitez les demandes qui vous sont assignées ou qui attendent un agent."
    items={["File de tickets avec filtres et priorités", "Changement de statut et attribution", "Commentaires et notes internes"]}
  />
);

export const EscalationsPage = () => (
  <Upcoming
    title="Escalades"
    intro="Reprenez les conversations que l'assistant a transmises à un conseiller."
    items={["File des conversations escaladées", "Prise de contrôle et réponse au client", "Retour de la conversation à l'assistant"]}
  />
);
