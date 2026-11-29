import { RUNNER_VERSION, PROTOCOL_VERSION } from './version.js';

export class RunnerApiError extends Error {
  readonly status: number;
  readonly code: string;

  constructor(status: number, code: string, message: string) {
    super(message);
    this.name = 'RunnerApiError';
    this.status = status;
    this.code = code;
  }
}

function failureReason(err: unknown): string {
  if (!(err instanceof Error)) return String(err);
  const cause = err.cause;
  if (err.message === 'fetch failed' && cause instanceof Error && cause.message) {
    return cause.message;
  }
  return err.message;
}

async function errorFromResponse(res: Response): Promise<RunnerApiError> {
  let code = `http_${res.status}`;
  let message = res.statusText || `Request failed with status ${res.status}`;
  try {
    const errJson = (await res.json()) as { error?: { code?: unknown; message?: unknown } };
    const error = errJson?.error;
    if (error && typeof error === 'object') {
      if (typeof error.code === 'string') code = error.code;
      if (typeof error.message === 'string') message = error.message;
    }
  } catch {
    // Non-JSON error body.
  }
  return new RunnerApiError(res.status, code, message);
}

export class ApiClient {
  readonly apiBase: string;
  readonly credential: string | null;
  private readonly fetchImpl: typeof fetch;

  constructor(apiBase: string, credential: string | null, fetchImpl: typeof fetch) {
    this.apiBase = apiBase.replace(/\/+$/, '');
    this.credential = credential;
    this.fetchImpl = fetchImpl;
  }

  private buildHeaders(hasBody = false): Record<string, string> {
    const headers: Record<string, string> = {
      'X-Specx-Runner-Protocol': String(PROTOCOL_VERSION),
      'User-Agent': `specx-runner/${RUNNER_VERSION}`,
    };
    if (this.credential) {
      headers['Authorization'] = `Bearer ${this.credential}`;
    }
    if (hasBody) {
      headers['Content-Type'] = 'application/json';
    }
    return headers;
  }

  async request<T>(method: string, path: string, body?: unknown, signal?: AbortSignal): Promise<T> {
    const url = `${this.apiBase}${path.startsWith('/') ? path : `/${path}`}`;
    const headers = this.buildHeaders(body !== undefined);

    let res: Response;
    try {
      res = await this.fetchImpl(url, {
        method,
        headers,
        body: body !== undefined ? JSON.stringify(body) : undefined,
        signal,
      });
    } catch (err) {
      throw new RunnerApiError(0, 'network', failureReason(err));
    }

    if (res.status === 204) {
      return undefined as T;
    }

    if (!res.ok) {
      throw await errorFromResponse(res);
    }

    return (await res.json()) as T;
  }

  async openStream(path: string, signal?: AbortSignal): Promise<Response> {
    const url = `${this.apiBase}${path.startsWith('/') ? path : `/${path}`}`;
    const headers = this.buildHeaders(false);
    headers['Accept'] = 'text/event-stream';

    let res: Response;
    try {
      res = await this.fetchImpl(url, {
        method: 'GET',
        headers,
        signal,
      });
    } catch (err) {
      throw new RunnerApiError(0, 'network', failureReason(err));
    }

    if (!res.ok) {
      throw await errorFromResponse(res);
    }

    return res;
  }
}
