/**
 * Copied from spec-edit-fe/src/shared/api/sse.ts
 * Minimal SSE frame parser for `fetch` `ReadableStream` bodies.
 * Spec: https://html.spec.whatwg.org/multipage/server-sent-events.html
 */

export type SseFrame = {
  /** Raw `id:` field value (may be non-numeric). */
  id?: string;
  /** Raw `event:` field value. */
  event?: string;
  /** Joined multiline `data:` fields (LF between lines). */
  data: string;
};

export class SseStreamError extends Error {
  readonly cause?: unknown;

  constructor(message: string, cause?: unknown) {
    super(message);
    this.name = 'SseStreamError';
    this.cause = cause;
  }
}

function isAbortError(error: unknown): boolean {
  return (
    (error instanceof DOMException && error.name === 'AbortError') ||
    (error instanceof Error && error.name === 'AbortError') ||
    (typeof error === 'object' && error !== null && 'name' in error && (error as { name?: unknown }).name === 'AbortError')
  );
}

type PartialFrame = {
  id?: string;
  event?: string;
  dataLines: string[];
};

function createPartialFrame(): PartialFrame {
  return { dataLines: [] };
}

function flushFrame(partial: PartialFrame): SseFrame | null {
  if (partial.id === undefined && partial.event === undefined && partial.dataLines.length === 0) {
    return null;
  }
  return {
    id: partial.id,
    event: partial.event,
    data: partial.dataLines.join('\n'),
  };
}

function applyField(partial: PartialFrame, field: string, value: string): void {
  switch (field) {
    case 'data':
      partial.dataLines.push(value);
      break;
    case 'id':
      // Spec: id must not contain null; empty id resets — treat empty as clear.
      partial.id = value === '' ? undefined : value;
      break;
    case 'event':
      partial.event = value;
      break;
    // ignore retry and unknown fields
    default:
      break;
  }
}

function parseLine(partial: PartialFrame, line: string): void {
  if (line.startsWith(':')) {
    // Comment / heartbeat — ignore.
    return;
  }

  const colon = line.indexOf(':');
  let field: string;
  let value: string;
  if (colon === -1) {
    field = line;
    value = '';
  } else {
    field = line.slice(0, colon);
    value = line.slice(colon + 1);
    if (value.startsWith(' ')) value = value.slice(1);
  }
  applyField(partial, field, value);
}

/**
 * Yield complete SSE frames from a byte stream.
 * Tolerates chunk boundaries mid-line. Does not parse `data` as JSON.
 */
export async function* iterateSseFrames(
  body: ReadableStream<Uint8Array>,
  options?: { signal?: AbortSignal },
): AsyncGenerator<SseFrame, void, undefined> {
  const reader = body.getReader();
  const decoder = new TextDecoder();
  let buffer = '';
  let partial = createPartialFrame();

  const throwIfAborted = () => {
    if (options?.signal?.aborted) {
      const err = new DOMException('The operation was aborted.', 'AbortError');
      throw err;
    }
  };

  try {
    while (true) {
      throwIfAborted();
      let readResult: ReadableStreamReadResult<Uint8Array>;
      try {
        readResult = await reader.read();
      } catch (error) {
        if (isAbortError(error) || options?.signal?.aborted) {
          throw error instanceof Error ? error : new DOMException('The operation was aborted.', 'AbortError');
        }
        throw new SseStreamError('SSE stream read failed', error);
      }

      const { done, value } = readResult;
      if (done) break;
      buffer += decoder.decode(value, { stream: true });

      // Normalize CRLF → LF while scanning for complete lines.
      buffer = buffer.replace(/\r\n/g, '\n').replace(/\r/g, '\n');

      let newlineIndex = buffer.indexOf('\n');
      while (newlineIndex !== -1) {
        const line = buffer.slice(0, newlineIndex);
        buffer = buffer.slice(newlineIndex + 1);

        if (line === '') {
          const frame = flushFrame(partial);
          partial = createPartialFrame();
          if (frame) yield frame;
        } else {
          parseLine(partial, line);
        }

        newlineIndex = buffer.indexOf('\n');
      }
    }

    buffer += decoder.decode();
    buffer = buffer.replace(/\r\n/g, '\n').replace(/\r/g, '\n');
    if (buffer.length > 0) {
      for (const line of buffer.split('\n')) {
        if (line === '') {
          const frame = flushFrame(partial);
          partial = createPartialFrame();
          if (frame) yield frame;
        } else {
          parseLine(partial, line);
        }
      }
    }

    const trailing = flushFrame(partial);
    if (trailing) yield trailing;
  } finally {
    try {
      reader.releaseLock();
    } catch {
      // Already released / cancelled.
    }
  }
}
