import { describe, expect, it } from "vitest";
import { ApiError } from "../api/client";
import { describeError } from "./errors";

describe("describeError", () => {
  it("traduit les codes connus en messages lisibles", () => {
    expect(describeError(new ApiError(401, "INVALID_CREDENTIALS", "x")).message).toBe("Email ou mot de passe incorrect.");
    expect(describeError(new ApiError(429, "ACCOUNT_TEMPORARILY_LOCKED", "x")).message).toMatch(/15 minutes/);
    expect(describeError(new ApiError(0, "NETWORK_ERROR", "x")).message).toMatch(/Impossible de joindre le serveur/);
  });

  it("transmet les erreurs de champ d'une validation", () => {
    const fields = [{ field: "email", message: "invalide" }];
    const view = describeError(new ApiError(422, "VALIDATION_ERROR", "x", undefined, fields));
    expect(view.fields).toEqual(fields);
  });

  it("donne la référence de corrélation pour une erreur serveur", () => {
    const view = describeError(new ApiError(500, "INTERNAL", "x", "abc123"));
    expect(view.message).toContain("abc123");
  });

  it("ne plante pas sur une erreur inconnue", () => {
    expect(describeError(new Error("boom")).message).toMatch(/inattendue/);
  });
});
