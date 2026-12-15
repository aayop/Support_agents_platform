import { ApiError } from "../api/client";
import type { FieldIssue } from "../api/types";

export interface ErrorView {
  message: string;
  fields?: FieldIssue[];
}

const MESSAGES: Record<string, string> = {
  INVALID_CREDENTIALS: "Email ou mot de passe incorrect.",
  ACCOUNT_TEMPORARILY_LOCKED: "Trop de tentatives de connexion. Réessayez dans 15 minutes.",
  ACCOUNT_DISABLED: "Ce compte est désactivé. Contactez un administrateur.",
  EMAIL_ALREADY_REGISTERED: "Un compte existe déjà avec cet email. Connectez-vous ou utilisez une autre adresse.",
  NETWORK_ERROR: "Impossible de joindre le serveur. Vérifiez que l'API est démarrée (http://localhost:8000).",
  AI_UNAVAILABLE: "L'assistant est momentanément indisponible. Votre message est enregistré : réessayez dans un instant.",
  CONVERSATION_CLOSED: "Cette conversation est fermée : vous ne pouvez plus y écrire.",
  CONVERSATION_LIMIT_REACHED: "Vous avez atteint la limite de conversations ouvertes. Archivez-en une pour en créer une nouvelle.",
  CONVERSATION_ALREADY_ESCALATED: "Cette conversation est déjà transmise à un conseiller.",
  CONVERSATION_ESCALATED: "Une conversation transmise à un conseiller ne peut pas être archivée.",
  CONVERSATION_NOT_ESCALATED: "Cette conversation n'est pas (ou plus) transmise à un conseiller.",
  CONVERSATION_ALREADY_TAKEN: "Un autre agent a déjà pris cette conversation.",
  NOT_IN_CONTROL: "Prenez d'abord le contrôle de la conversation pour répondre.",
  CONVERSATION_NOT_FOUND: "Cette conversation n'existe pas ou n'est plus accessible.",
  KNOWLEDGE_BASE_ALREADY_EXISTS: "Une base porte déjà ce nom. Choisissez-en un autre.",
  KNOWLEDGE_BASE_NOT_FOUND: "Cette base n'existe plus. Actualisez la page.",
  KNOWLEDGE_BASE_NOT_EMPTY: "Cette base contient des documents : confirmez pour les supprimer avec elle.",
  DOCUMENT_NOT_FOUND: "Ce document n'existe plus. Actualisez la page.",
  DOCUMENT_DUPLICATE: "Ce fichier existe déjà dans la base. Utilisez « Remplacer » sur le document existant pour le mettre à jour.",
  DOCUMENT_UNCHANGED: "Ce fichier est identique à la version actuelle.",
  DOCUMENT_BUSY: "Ce document est en cours de traitement. Réessayez dans un instant.",
  DOCUMENT_QUARANTINED: "Ce document est en quarantaine : approuvez-le ou remplacez-le.",
  DOCUMENT_NOT_QUARANTINED: "Ce document n'est pas en quarantaine.",
  FILE_TOO_LARGE: "Fichier trop volumineux (20 Mo maximum).",
  UNSUPPORTED_FILE_TYPE: "Format non supporté : utilisez PDF, DOCX ou TXT.",
  EMPTY_FILE: "Le fichier est vide.",
  FORBIDDEN: "Vous n'avez pas les droits pour cette action.",
};

/** Traduit une erreur de l'API en message lisible : ce qui s'est passé et quoi faire. */
export function describeError(error: unknown): ErrorView {
  if (error instanceof ApiError) {
    const known = MESSAGES[error.code];
    if (known) return { message: known };
    if (error.code === "VALIDATION_ERROR") {
      return { message: "Certains champs sont invalides. Corrigez-les puis réessayez.", fields: error.details };
    }
    if (error.status >= 500) {
      const reference = error.correlationId ? ` (référence : ${error.correlationId})` : "";
      return { message: `Le serveur a rencontré une erreur. Réessayez dans un instant${reference}.` };
    }
    return { message: error.message || "La requête a échoué." };
  }
  return { message: "Une erreur inattendue est survenue. Réessayez." };
}
