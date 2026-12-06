import type { FieldIssue, TokenResponse } from "./types";

const BASE_URL = import.meta.env.VITE_API_BASE_URL ?? "";
const REFRESH_KEY = "sap.refresh_token";

export class ApiError extends Error {
  constructor(
    public status: number,
    public code: string,
    message: string,
    public correlationId?: string,
    public details?: FieldIssue[],
  ) {
    super(message);
    this.name = "ApiError";
  }
}

// ---------------------------------------------------------------- session
// Le jeton d'accès (15 min) reste en mémoire. Le jeton de rafraîchissement est conservé dans localStorage pour
// survivre à un rechargement de page : compromis assumé (D6), à remplacer par un cookie httpOnly si le backend le propose.
let accessToken: string | null = null;

function readRefresh(): string | null {
  try {
    return localStorage.getItem(REFRESH_KEY);
  } catch {
    return null;
  }
}

export const session = {
  getRefreshToken: readRefresh,
  hasRefreshToken: () => readRefresh() !== null,
  setTokens(access: string, refresh: string) {
    accessToken = access;
    try {
      localStorage.setItem(REFRESH_KEY, refresh);
    } catch {
      /* stockage indisponible : la session ne survivra pas au rechargement */
    }
  },
  clear() {
    accessToken = null;
    try {
      localStorage.removeItem(REFRESH_KEY);
    } catch {
      /* rien à faire */
    }
  },
};

type SessionEvent = "refreshed" | "expired";
type Listener = (event: SessionEvent, payload?: TokenResponse) => void;
const listeners = new Set<Listener>();

export function onSessionEvent(listener: Listener): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

function emit(event: SessionEvent, payload?: TokenResponse) {
  listeners.forEach((l) => l(event, payload));
}

// ---------------------------------------------------------------- erreurs
async function readError(response: Response): Promise<ApiError> {
  try {
    const body = await response.json();
    const error = body?.error;
    if (error?.code) {
      return new ApiError(response.status, error.code, error.message ?? "", error.correlation_id, error.details);
    }
  } catch {
    /* corps non JSON */
  }
  return new ApiError(response.status, `HTTP_${response.status}`, response.statusText || "Erreur serveur");
}

// ---------------------------------------------------------------- rafraîchissement (une seule requête à la fois)
let refreshInFlight: Promise<boolean> | null = null;

async function doRefresh(): Promise<boolean> {
  const token = readRefresh();
  if (!token) return false;
  try {
    const response = await fetch(`${BASE_URL}/api/v1/auth/refresh`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ refresh_token: token }),
    });
    if (!response.ok) {
      if (response.status >= 400 && response.status < 500) {
        session.clear(); // jeton refusé, expiré ou rejoué : la session est terminée
        emit("expired");
      }
      return false;
    }
    const data = (await response.json()) as TokenResponse;
    session.setTokens(data.access_token, data.refresh_token);
    emit("refreshed", data);
    return true;
  } catch {
    return false; // réseau coupé : on garde le jeton pour réessayer plus tard
  }
}

/** Les rafraîchissements rotatifs sont à usage unique : des requêtes simultanées doivent partager le même appel. */
export function refreshSession(): Promise<boolean> {
  if (!refreshInFlight) {
    refreshInFlight = doRefresh().finally(() => {
      refreshInFlight = null;
    });
  }
  return refreshInFlight;
}

// ---------------------------------------------------------------- requêtes
export interface RequestOptions {
  method?: "GET" | "POST" | "PATCH" | "PUT" | "DELETE";
  body?: unknown;
  /** false pour les routes publiques (connexion, inscription). */
  auth?: boolean;
  signal?: AbortSignal;
  retry?: boolean;
}

export async function request<T>(path: string, options: RequestOptions = {}): Promise<T> {
  const { method = "GET", body, auth = true, signal } = options;
  const headers: Record<string, string> = {};
  // FormData : le navigateur fixe lui-même le Content-Type (avec la frontière multipart), on ne doit pas le forcer.
  const isForm = typeof FormData !== "undefined" && body instanceof FormData;
  if (body !== undefined && !isForm) headers["Content-Type"] = "application/json";
  if (auth && accessToken) headers.Authorization = `Bearer ${accessToken}`;

  let response: Response;
  try {
    response = await fetch(`${BASE_URL}${path}`, {
      method,
      headers,
      body: body === undefined ? undefined : isForm ? (body as FormData) : JSON.stringify(body),
      signal,
    });
  } catch (error) {
    if (error instanceof DOMException && error.name === "AbortError") throw error;
    throw new ApiError(0, "NETWORK_ERROR", "Impossible de joindre le serveur");
  }

  if (response.status === 401 && auth && options.retry !== false && session.hasRefreshToken()) {
    const error = await readError(response.clone());
    if (error.code === "TOKEN_EXPIRED" || error.code === "NOT_AUTHENTICATED") {
      if (await refreshSession()) return request<T>(path, { ...options, retry: false });
    }
  }

  if (!response.ok) throw await readError(response);
  if (response.status === 204) return undefined as T;
  return (await response.json()) as T;
}
