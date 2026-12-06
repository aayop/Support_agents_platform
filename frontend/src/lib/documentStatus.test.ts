import { describe, expect, it } from "vitest";
import { failureMessage, formatSize, isBusy } from "./documentStatus";

describe("documentStatus", () => {
  it("distingue les états en cours des états terminaux", () => {
    expect(["uploaded", "processing", "indexing"].every((status) => isBusy({ status } as never))).toBe(true);
    expect(["indexed", "failed", "quarantined"].some((status) => isBusy({ status } as never))).toBe(false);
  });
  it("traduit chaque motif d'échec connu et garde un repli", () => {
    expect(failureMessage({ error_reason: "no_text" })).toMatch(/scanné/);
    expect(failureMessage({ error_reason: "corrupted" })).toMatch(/corrompu/);
    expect(failureMessage({ error_reason: "autre" })).toBe("Le traitement a échoué.");
    expect(failureMessage({ error_reason: null })).toBe("Le traitement a échoué.");
  });
  it("formate les tailles", () => {
    expect(formatSize(500)).toBe("500 o");
    expect(formatSize(2048)).toBe("2 Ko");
    expect(formatSize(5 * 1024 * 1024)).toBe("5,0 Mo");
  });
});
