// Only explicitly constructed validation errors are safe for clients.
export class RequestError extends Error {
  constructor(readonly status: number, message: string) { super(message); }
}
export function requestFailure(error: unknown, cors: HeadersInit): Response {
  const safe = error instanceof RequestError;
  const headers = new Headers(cors);
  headers.set('Content-Type', 'application/json');
  headers.set('Cache-Control', 'no-store');
  return new Response(JSON.stringify({ error: safe ? error.message : 'Internal server error' }), {
    status: safe ? error.status : 500, headers,
  });
}
export async function readAdminJson<T = Record<string, unknown>>(req: Request): Promise<T> {
  const maxBytes = 64 * 1024;
  const length = req.headers.get('content-length');
  if (length !== null && Number(length) > maxBytes) throw new RequestError(413, 'Request too large');
  if (!req.body) throw new RequestError(400, 'Request body required');
  const reader = req.body.getReader();
  const decoder = new TextDecoder('utf-8', { fatal: true });
  let size = 0;
  let raw = '';
  try {
    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > maxBytes) {
        void reader.cancel().catch(() => {});
        throw new RequestError(413, 'Request too large');
      }
      raw += decoder.decode(value, { stream: true });
    }
    raw += decoder.decode();
    const parsed: unknown = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) throw new RequestError(400, 'JSON object required');
    return parsed as T;
  } catch (error) {
    if (error instanceof RequestError) throw error;
    throw new RequestError(400, 'Invalid JSON request');
  } finally { reader.releaseLock(); }
}
export const validUserId = (value: unknown): value is string =>
  typeof value === 'string' && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(value);
