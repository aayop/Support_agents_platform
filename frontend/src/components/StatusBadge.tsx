/** Un état = un point de couleur ET un libellé : la couleur seule ne porte jamais l'information. */
export function StatusBadge({ label, dot, pulse = false }: { label: string; dot: string; pulse?: boolean }) {
  return (
    <span className="inline-flex items-center gap-2 whitespace-nowrap font-bold">
      <span aria-hidden="true" className={`h-2.5 w-2.5 rounded-full ${dot} ${pulse ? "motion-safe:animate-pulse" : ""}`} />
      {label}
    </span>
  );
}
