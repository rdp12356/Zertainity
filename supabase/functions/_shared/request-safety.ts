// Shared bounded JSON reader. Never buffers more bytes than the declared limit.
export class BodyError extends Error {
  constructor(public status: number, message: string) { super(message); }
}
export async function readBoundedJson(request: Request, maxBytes: number): Promise<unknown> {
  const length = Number(request.headers.get("content-length") || "0");
  if (!Number.isFinite(length) || length < 0) throw new BodyError(400, "Invalid body length");
  if (length > maxBytes) throw new BodyError(413, "Request too large");
  const reader = request.body?.getReader();
  if (!reader) throw new BodyError(400, "Request body required");
  const decoder = new TextDecoder("utf-8", { fatal: true });
  let text = "", bytes = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      bytes += value.byteLength;
      if (bytes > maxBytes) {
        void reader.cancel().catch(() => {});
        throw new BodyError(413, "Request too large");
      }
      text += decoder.decode(value, { stream: true });
    }
    text += decoder.decode();
    return JSON.parse(text);
  } catch (error) {
    if (error instanceof BodyError) throw error;
    throw new BodyError(400, "Invalid JSON body");
  } finally { reader.releaseLock(); }
}
export const GLOBAL_AI_QUOTA_KEY = "global-provider-attempts-v1";
export const GLOBAL_AI_WINDOW_SECONDS = 86_400;
// Current durable RPC permits at most 60 hits per bucket; conservative beta default.
export function globalAiLimit(raw?: string): number {
  if (raw === undefined || raw.trim() === "") return 60;
  const value = Number(raw);
  return Number.isInteger(value) && value >= 0 && value <= 60 ? value : 0;
}
