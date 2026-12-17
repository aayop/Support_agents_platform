import { describe, expect, it } from "vitest";
import { priorityLabel, reasonLabel } from "./escalation";

describe("libellés d'escalade", () => {
  it("traduit les raisons connues et garde les inconnues", () => {
    expect(reasonLabel("low_confidence")).toBe("Confiance faible");
    expect(reasonLabel("autre_raison")).toBe("autre_raison");
    expect(reasonLabel(null)).toBe("Non précisée");
  });

  it("traduit les priorités sans tenir compte de la casse", () => {
    expect(priorityLabel("High")).toBe("Haute");
    expect(priorityLabel("critical")).toBe("Critique");
    expect(priorityLabel("inconnue")).toBe("inconnue");
  });
});
