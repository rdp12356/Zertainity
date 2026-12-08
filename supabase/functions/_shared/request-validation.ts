/** Shared transport validation: bound actual UTF-8 bytes before parsing JSON. */
export class RequestValidationError extends Error {
  constructor(public readonly status: number, message: string) { super(message); }
}

export async function readBoundedBytes(message: Request | Response, maxBytes: number): Promise<Uint8Array> {
  const declared = message.headers.get("content-length");
  if (declared !== null) {
    if (!/^\d+$/.test(declared)) throw new RequestValidationError(400, "Invalid content length");
    if (Number(declared) > maxBytes) throw new RequestValidationError(413, "Payload too large");
  }
  const reader = message.body?.getReader();
  if (!reader) return new Uint8Array();
  const chunks: Uint8Array[] = [];
  let size = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > maxBytes) {
        await reader.cancel().catch(() => undefined);
        throw new RequestValidationError(413, "Payload too large");
      }
      chunks.push(value);
    }
  } finally { reader.releaseLock(); }
  const result = new Uint8Array(size);
  let offset = 0;
  for (const chunk of chunks) { result.set(chunk, offset); offset += chunk.byteLength; }
  return result;
}

export async function readBoundedJson(request: Request, maxBytes: number): Promise<Record<string, unknown>> {
  const bytes = await readBoundedBytes(request, maxBytes);
  let value: unknown;
  try { value = JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(bytes)); }
  catch { throw new RequestValidationError(400, "Invalid JSON body"); }
  if (value === null || typeof value !== "object" || Array.isArray(value))
    throw new RequestValidationError(400, "Expected a JSON object");
  return value as Record<string, unknown>;
}

export type ClientChatMessage = { role: "user" | "assistant"; content: string };
export function validateChatMessages(value: unknown): ClientChatMessage[] {
  if (!Array.isArray(value) || value.length === 0 || value.length > 20)
    throw new RequestValidationError(400, "Invalid chat payload");
  let size = 0;
  return value.map((item: unknown) => {
    if (item === null || typeof item !== "object" || Array.isArray(item))
      throw new RequestValidationError(400, "Invalid chat message");
    const { role, content } = item as Record<string, unknown>;
    if ((role !== "user" && role !== "assistant") || typeof content !== "string")
      throw new RequestValidationError(400, "Invalid chat message");
    size += content.length;
    if (size > 8000) throw new RequestValidationError(400, "Conversation too long");
    return { role, content };
  });
}

/** Omit account identifiers, student_summary and unrecognized client fields. */
export function minimizeAnalysis(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value))
    throw new RequestValidationError(422, "A calculated analysis object is required.");
  const source = value as Record<string, unknown>;
  const allowed = ["algorithm_version", "academic_analysis", "subject_analysis", "trend_analysis",
    "skill_analysis", "interest_analysis", "aptitude_analysis", "riasec_profile", "recommended_streams",
    "career_matches", "course_recommendations", "college_recommendations", "insights",
    "data_completeness", "methodology", "confidence", "warnings"];
  return Object.fromEntries(allowed.filter(key => Object.prototype.hasOwnProperty.call(source, key)).map(key => [key, source[key]]));
}
