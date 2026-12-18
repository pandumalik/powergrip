export const API_BASE: string = import.meta.env.VITE_API_URL || 'http://localhost:4000/api/v1';

const TOKEN_KEY = 'powergrip_auth_token';

/** Error thrown for any non-2xx response (or network failure, with status 0). */
export class ApiError extends Error {
  readonly status: number;
  readonly error?: string;

  constructor(status: number, message: string, error?: string) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
    this.error = error;
  }
}

/** Returns true when an error came from an AbortController cancellation. */
export function isAbortError(err: unknown): boolean {
  return (
    (err instanceof DOMException && err.name === 'AbortError') ||
    (err instanceof Error && err.name === 'AbortError')
  );
}

/** Extracts a user-facing message from anything thrown by an API call. */
export function errorMessage(err: unknown, fallback = 'Request failed'): string {
  if (err instanceof Error && err.message) return err.message;
  if (typeof err === 'string' && err) return err;
  return fallback;
}

// ---------------------------------------------------------------------------
// Token storage
// ---------------------------------------------------------------------------
export function getToken(): string | null {
  try {
    return localStorage.getItem(TOKEN_KEY);
  } catch {
    return null;
  }
}

export function setToken(token: string): void {
  try {
    localStorage.setItem(TOKEN_KEY, token);
  } catch {
    /* storage unavailable: token lives only for this request cycle */
  }
}

export function clearToken(): void {
  try {
    localStorage.removeItem(TOKEN_KEY);
  } catch {
    /* ignore */
  }
}

// ---------------------------------------------------------------------------
// 401 handling
// ---------------------------------------------------------------------------
let unauthorizedHandler: (() => void) | null = null;

/** Registers the callback fired whenever an authenticated request returns 401. */
export function setUnauthorizedHandler(handler: (() => void) | null): void {
  unauthorizedHandler = handler;
}

// ---------------------------------------------------------------------------
// Request
// ---------------------------------------------------------------------------
export interface RequestOptions extends Omit<RequestInit, 'body'> {
  /** JSON-serialisable request body. `undefined` keys are dropped by JSON.stringify. */
  json?: unknown;
  /** Skip the Authorization header (public endpoints). */
  anonymous?: boolean;
}

interface ErrorBody {
  statusCode?: number;
  message?: string | string[];
  error?: string;
}

export async function request<T>(path: string, options: RequestOptions = {}): Promise<T> {
  const { json, anonymous, headers, ...init } = options;
  const finalHeaders = new Headers(headers);
  finalHeaders.set('Accept', 'application/json');
  if (json !== undefined) finalHeaders.set('Content-Type', 'application/json');

  const token = anonymous ? null : getToken();
  if (token) finalHeaders.set('Authorization', `Bearer ${token}`);

  let res: Response;
  try {
    res = await fetch(`${API_BASE}${path}`, {
      ...init,
      headers: finalHeaders,
      body: json !== undefined ? JSON.stringify(json) : undefined,
    });
  } catch (err) {
    if (isAbortError(err) || init.signal?.aborted) {
      throw err;
    }
    throw new ApiError(0, 'Unable to reach the PowerGrip API. Check your connection and try again.');
  }

  if (!res.ok) {
    let body: ErrorBody = {};
    try {
      body = (await res.json()) as ErrorBody;
    } catch {
      /* non-JSON error body */
    }
    const rawMessage = Array.isArray(body.message) ? body.message.join(', ') : body.message;
    const message = rawMessage || body.error || res.statusText || `Request failed with status ${res.status}`;

    if (res.status === 401 && token) {
      unauthorizedHandler?.();
    }
    throw new ApiError(res.status, message, body.error);
  }

  if (res.status === 204) return undefined as T;
  const text = await res.text();
  if (!text) return undefined as T;
  try {
    return JSON.parse(text) as T;
  } catch {
    throw new ApiError(res.status, 'Received an invalid JSON response from the PowerGrip API.');
  }
}
