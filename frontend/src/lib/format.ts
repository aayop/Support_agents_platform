/** Le backend renvoie parfois des dates sans fuseau (SQLite en développement) : elles sont en UTC. */
export function parseApiDate(value: string): Date {
  const hasZone = /(Z|[+-]\d{2}:?\d{2})$/.test(value);
  return new Date(hasZone ? value : `${value}Z`);
}

const timeFormat = new Intl.DateTimeFormat("fr-FR", { hour: "2-digit", minute: "2-digit" });
const dayFormat = new Intl.DateTimeFormat("fr-FR", { day: "numeric", month: "short" });

export function formatTime(value: string): string {
  return timeFormat.format(parseApiDate(value));
}

/** « à l'instant », « il y a 5 min », « il y a 3 h », « hier », puis la date. */
export function formatRelative(value: string, now: Date = new Date()): string {
  const date = parseApiDate(value);
  const minutes = Math.round((now.getTime() - date.getTime()) / 60000);
  if (minutes < 1) return "à l'instant";
  if (minutes < 60) return `il y a ${minutes} min`;
  const hours = Math.round(minutes / 60);
  if (hours < 24) return `il y a ${hours} h`;
  const days = Math.round(hours / 24);
  if (days === 1) return "hier";
  return dayFormat.format(date);
}
