/** @jest-environment node */
import { readBoundedJson, readBoundedBytes, validateChatMessages, minimizeAnalysis } from "../../supabase/functions/_shared/request-validation";

import { newImpersonationToken, hashImpersonationToken } from "../../supabase/functions/_shared/impersonation-token";

describe("request security boundaries", () => {
  test("impersonation credentials use 256-bit random tokens and SHA-256 digests", async () => {
    const token = newImpersonationToken();
    expect(token).toMatch(/^[a-f0-9]{64}$/);
    expect(newImpersonationToken()).not.toBe(token);
    const digest = await hashImpersonationToken(token);
    expect(digest).toMatch(/^[a-f0-9]{64}$/);
    expect(digest).not.toBe(token);
    expect(await hashImpersonationToken(token)).toBe(digest);
  });
  test("accepts JSON objects and rejects invalid JSON or non-object bodies", async () => {
    await expect(readBoundedJson(new Request("https://example.test", { method: "POST", body: '{"ok":true}' }), 32)).resolves.toEqual({ ok: true });
    for (const body of ["null", "[]", "{", "42"]) await expect(readBoundedJson(new Request("https://example.test", { method: "POST", body }), 32)).rejects.toMatchObject({ status: 400 });
  });
  test("rejects actual byte overflow without a declared content length", async () => {
    const response = new Response("ééé");
    await expect(readBoundedBytes(response, 5)).rejects.toMatchObject({ status: 413 });
  });
  test("rejects declared oversized input even if actual body is small", async () => {
    await expect(readBoundedJson(new Request("https://example.test", {method:"POST",body:"{}",headers:{"content-length":"999"}}), 32)).rejects.toMatchObject({status:413});
  });
  test("rejects privileged message roles, malformed content and oversized conversation", () => {
    for (const role of ["system","developer","tool"]) expect(() => validateChatMessages([{role,content:"hello"}])).toThrow();
    expect(() => validateChatMessages([{role:"user",content:{}}])).toThrow();
    expect(() => validateChatMessages([{role:"user",content:"x".repeat(8001)}])).toThrow();
    expect(validateChatMessages([{role:"user",content:"hello",tool_calls:[]}])).toEqual([{role:"user",content:"hello"}]);
  });
  test("drops profile and unexpected root identifiers from AI narration", () => {
    expect(minimizeAnalysis({student_summary:{name:"student"},email:"private@example.test",academic_analysis:{overall_percentage:80}})).toEqual({academic_analysis:{overall_percentage:80}});
  });
});
