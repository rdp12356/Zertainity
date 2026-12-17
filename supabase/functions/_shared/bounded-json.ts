// Bounds actual streamed UTF-8 bytes, not just caller-provided Content-Length.
export class RequestBodyError extends Error {
  readonly status: number;
  constructor(status: number, message: string) { super(message); this.status = status; }
}
export async function readBoundedJson(req: Request, maxBytes: number): Promise<unknown> {
  const claimed = req.headers.get("content-length");
  if (claimed !== null && (!/^\d+$/.test(claimed) || !Number.isSafeInteger(Number(claimed)))) {
    throw new RequestBodyError(400, "Invalid Content-Length");
  }
  if (claimed !== null && Number(claimed) > maxBytes) {
    throw new RequestBodyError(413, "Request too large");
  }
  if (!req.body) throw new RequestBodyError(400, "Missing JSON body");
  const reader = req.body.getReader();
  const decoder = new TextDecoder("utf-8", { fatal: true });
  let bytes = 0;
  let raw = "";
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      bytes += value.byteLength;
      if (bytes > maxBytes) {
        void reader.cancel().catch(() => {});
        throw new RequestBodyError(413, "Request too large");
      }
      raw += decoder.decode(value, { stream: true });
    }
    raw += decoder.decode();
    return JSON.parse(raw);
  } catch (error) {
    if (error instanceof RequestBodyError) throw error;
    throw new RequestBodyError(400, "Invalid JSON body");
  } finally {
    reader.releaseLock();
  }
}

export async function readBoundedJsonObject(req: Request, maxBytes: number): Promise<Record<string, unknown>> {
  const body = await readBoundedJson(req, maxBytes);
  if (!body || typeof body !== "object" || Array.isArray(body)) throw new RequestBodyError(400, "Expected JSON object");
  return body as Record<string, unknown>;
}
export function requestBodyFailure(error: unknown, headers: Record<string,string>): Response | null {
  return error instanceof RequestBodyError ? new Response(JSON.stringify({error:error.message}), {
    status:error.status, headers:{...headers,"Content-Type":"application/json","Cache-Control":"no-store"}
  }) : null;
}
