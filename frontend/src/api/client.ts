export interface FieldError {
  field: string;
  message: string;
}

export class ApiError extends Error {
  status: number;
  code: string;
  fields?: FieldError[];

  constructor(status: number, code: string, message: string, fields?: FieldError[]) {
    super(message);
    this.name = "ApiError";
    this.status = status;
    this.code = code;
    this.fields = fields;
  }
}

let csrfToken: string | null = null;

export function setCsrfToken(token: string | null): void {
  csrfToken = token;
}

export interface FetchOptions {
  method?: string;
  body?: unknown;
  /** Marks polling so the server can skip idle-timeout refresh. */
  background?: boolean;
}

interface ErrorBody {
  error?: { code?: string; message?: string; fields?: FieldError[] };
}

async function toApiError(response: Response): Promise<ApiError> {
  let body: ErrorBody | undefined;
  try {
    body = (await response.json()) as ErrorBody;
  } catch {
    // Non-JSON error (proxy, gateway): fall through to a generic message.
  }
  const err = body?.error;
  return new ApiError(
    response.status,
    err?.code ?? "unknown_error",
    err?.message ?? `Request failed (${response.status}).`,
    err?.fields,
  );
}

export async function apiFetch<T>(path: string, init: FetchOptions = {}): Promise<T> {
  const method = init.method ?? "GET";
  const headers: Record<string, string> = {};
  // The server rejects any non-GET without a JSON content type (415), even body-less ones like logout.
  if (init.body !== undefined || method !== "GET")
    headers["Content-Type"] = "application/json";
  if (method !== "GET" && csrfToken) headers["X-CSRF-Token"] = csrfToken;
  if (init.background) headers["X-Background-Refresh"] = "1";

  const response = await fetch(path, {
    method,
    headers,
    credentials: "same-origin",
    body: init.body !== undefined ? JSON.stringify(init.body) : undefined,
  });

  if (!response.ok) throw await toApiError(response);
  if (response.status === 204) return undefined as T;
  return (await response.json()) as T;
}
