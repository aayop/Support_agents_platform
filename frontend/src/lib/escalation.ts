const REASON_LABELS: Record<string, string> = {
  customer_request: "Demande du client",
  low_confidence: "Confiance faible",
  complex_request: "Demande complexe",
  unhappy_customer: "Client mécontent",
  critical_issue: "Problème critique",
  sensitive_request: "Demande sensible",
  repeated_failures: "Échecs répétés",
};

const PRIORITY_LABELS: Record<string, string> = {
  low: "Basse",
  medium: "Moyenne",
  high: "Haute",
  critical: "Critique",
};

/** Libellé français d'une raison d'escalade ; une valeur inconnue est affichée telle quelle. */
export function reasonLabel(reason: string | null): string {
  return reason ? REASON_LABELS[reason] ?? reason : "Non précisée";
}

export function priorityLabel(priority: string): string {
  return PRIORITY_LABELS[priority.toLowerCase()] ?? priority;
}
