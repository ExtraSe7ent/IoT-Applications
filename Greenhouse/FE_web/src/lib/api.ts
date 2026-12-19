import type { ApiErrorBody } from "@greenhouse/contract";

export class ApiError extends Error {
  readonly status: number; readonly code: string; readonly details: Record<string, unknown>;
  constructor(status: number, code: string, details: Record<string, unknown> = {}) {
    super(code); this.status = status; this.code = code; this.details = details;
  }
}

/** Raised when the server says the session is over, so the app can show the login page. */
export const SESSION_ENDED = "session-ended";

export async function api<T>(path: string, method = "GET", body?: unknown): Promise<T> {
  let response: Response;
  try {
    response = await fetch(`/api${path}`, {
      method, credentials: "same-origin", signal: AbortSignal.timeout(10_000),
      ...(body === undefined ? {} : { headers: { "content-type": "application/json" }, body: JSON.stringify(body) }),
    });
  } catch {
    throw new ApiError(0, "NETWORK");
  }
  if (response.status === 204) return undefined as T;
  const data: unknown = await response.json().catch(() => null);
  if (response.ok) return data as T;
  const error = (data as ApiErrorBody | null)?.error;
  if (response.status === 401 && error?.code === "NOT_LOGGED_IN") window.dispatchEvent(new Event(SESSION_ENDED));
  throw new ApiError(response.status, error?.code ?? "INTERNAL", error?.details);
}
