import { describe, expect, it } from "vitest";
import { formatRelative, parseApiDate } from "./format";

describe("parseApiDate", () => {
  it("considère une date sans fuseau comme UTC", () => {
    expect(parseApiDate("2026-12-02T10:00:00").toISOString()).toBe("2026-12-02T10:00:00.000Z");
  });
  it("respecte un fuseau explicite", () => {
    expect(parseApiDate("2026-12-02T10:00:00Z").toISOString()).toBe("2026-12-02T10:00:00.000Z");
    expect(parseApiDate("2026-12-02T10:00:00+01:00").toISOString()).toBe("2026-12-02T09:00:00.000Z");
    expect(parseApiDate("2026-12-02T10:00:00.123456+00:00").toISOString()).toBe("2026-12-02T10:00:00.123Z");
  });
});

describe("formatRelative", () => {
  const now = new Date("2026-12-02T12:00:00Z");
  it("exprime l'écart en langage courant", () => {
    expect(formatRelative("2026-12-02T11:59:40Z", now)).toBe("à l'instant");
    expect(formatRelative("2026-12-02T11:55:00Z", now)).toBe("il y a 5 min");
    expect(formatRelative("2026-12-02T09:00:00Z", now)).toBe("il y a 3 h");
    expect(formatRelative("2026-12-01T11:00:00Z", now)).toBe("hier");
  });
  it("affiche la date au-delà de deux jours", () => {
    expect(formatRelative("2026-11-20T12:00:00Z", now)).toMatch(/20/);
  });
});
