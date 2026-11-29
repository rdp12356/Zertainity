import fs from "fs";
import path from "path";
import vm from "vm";
import type { AnalysisInput } from "@/analysis_engine/types";

const mockInvoke = jest.fn();

jest.mock("@/integrations/supabase/client", () => ({
  supabase: {
    functions: {
      invoke: (...args: unknown[]) => mockInvoke(...args),
    },
  },
}));

import { performCareerAnalysis } from "@/analysis_engine/api";

const ROOT = path.resolve(__dirname, "../..");

class SimHeaders {
  private readonly map = new Map<string, string>();
  constructor(init?: Record<string, string>) {
    if (init) {
      for (const [k, v] of Object.entries(init)) this.map.set(k.toLowerCase(), String(v));
    }
  }
  get(name: string): string | null {
    return this.map.get(name.toLowerCase()) ?? null;
  }
}

class SimRequest {
  readonly url: string;
  readonly method: string;
  readonly headers: SimHeaders;
  private readonly rawBody: string;
  private readonly invalidJson: boolean;

  constructor(
    url: string,
    init?: { method?: string; headers?: Record<string, string>; body?: string; invalidJson?: boolean }
  ) {
    this.url = url;
    this.method = init?.method ?? "GET";
    this.headers = new SimHeaders(init?.headers);
    this.rawBody = init?.body ?? "";
    this.invalidJson = Boolean(init?.invalidJson);
  }

  async json() {
    if (this.invalidJson) {
      throw new SyntaxError("Unexpected token");
    }
    return JSON.parse(this.rawBody);
  }
}

class SimResponse {
  readonly status: number;
  readonly headers: SimHeaders;
  private readonly bodyText: string;

  constructor(body?: string | null, init?: { status?: number; headers?: Record<string, string> }) {
    this.bodyText = body ?? "";
    this.status = init?.status ?? 200;
    this.headers = new SimHeaders(init?.headers);
  }

  async text() {
    return this.bodyText;
  }

  async json() {
    return JSON.parse(this.bodyText);
  }
}

function loadExplainAnalysisFn(opts?: {
  openRouterKey?: string | undefined;
  rateLimitAllowed?: boolean;
  rateLimitStatus?: number;
  fetchImpl?: (url: string, init?: RequestInit) => Promise<{ ok: boolean; status: number; json: () => Promise<unknown> }>;
}) {
  const ts = require("typescript");
  const raw = fs.readFileSync(path.join(ROOT, "supabase/functions/explain-analysis/index.ts"), "utf8");
  const stripped = raw
    .replace(/import\s+\{[^}]*\}\s+from\s+['"]https:\/\/deno\.land\/std[^'"]+['"];?\s*/g, "")
    .replace(/import\s+\{[^}]*\}\s+from\s+['"]https:\/\/esm\.sh\/@supabase\/supabase-js[^'"]+['"];?\s*/g, "")
    .replace(/import\s+[\s\S]*?from\s+['"]\.\.\/_shared\/[^'"]+['"];?\s*/g, "");

  const transpiled = ts.transpileModule(stripped, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  }).outputText;

  let handler: ((req: SimRequest) => Promise<SimResponse>) | null = null;
  const moduleObj = { exports: {} };
  const rlAllowed = opts?.rateLimitAllowed ?? true;
  const rlStatus = opts?.rateLimitStatus ?? (rlAllowed ? 200 : 429);

  const envMap: Record<string, string | undefined> = {
    SUPABASE_URL: "https://staging.supabase.co",
    SUPABASE_SERVICE_ROLE_KEY: "srv-key-secret-do-not-leak",
    OPENROUTER_KEY_1: opts && "openRouterKey" in opts ? opts.openRouterKey : "or-key-secret-do-not-leak",
  };

  const ctx = vm.createContext({
    module: moduleObj,
    exports: moduleObj.exports,
    Response: SimResponse,
    AbortController: globalThis.AbortController,
    setTimeout: globalThis.setTimeout,
    clearTimeout: globalThis.clearTimeout,
    fetch: opts?.fetchImpl ?? (async () => ({ ok: true, status: 200, json: async () => ({ choices: [] }) })),
    serve: (fn: (req: SimRequest) => Promise<SimResponse>) => {
      handler = fn;
    },
    createClient: () => ({}),
    corsHeadersFor: (origin: string | null) => ({
      "Access-Control-Allow-Origin": origin ?? "https://www.zertainity.in",
      Vary: "Origin",
    }),
    getTrustedClientIp: (req: SimRequest) => req.headers.get("cf-connecting-ip") ?? "198.51.100.10",
    checkRateLimit: async () => ({
      allowed: rlAllowed,
      statusCode: rlStatus,
      error: rlAllowed ? undefined : "Rate limit exceeded. Try again later.",
    }),
    Deno: {
      env: {
        get: (k: string) => envMap[k],
      },
    },
  });

  new vm.Script(transpiled).runInContext(ctx);
  if (!handler) throw new Error("Failed to capture explain-analysis serve handler");
  return handler as (req: SimRequest) => Promise<SimResponse>;
}

const SAMPLE_INPUT: AnalysisInput = {
  schema_version: "1.0",
  student: {
    name: "Aarav",
    grade: 12,
    education_level: "after-12th",
    board: "cbse",
    stream: "Science",
  },
  subjects: [
    { name: "Mathematics", marks: 92, max_marks: 100, interest: "high" },
    { name: "Physics", marks: 88, max_marks: 100, interest: "high" },
    { name: "Computer Science", marks: 95, max_marks: 100, interest: "high" },
    { name: "English", marks: 84, max_marks: 100, interest: "mid" },
  ],
  skills: { programming: 90, analytical_thinking: 88 },
  interests: { technology: 92, science: 85 },
};

describe("Phase 16 explain-analysis Response Contract & Safety Tests", () => {
  beforeEach(() => {
    mockInvoke.mockReset();
  });

  test("Edge Function returns trimmed { success: true, narrative } on valid OpenRouter completion", async () => {
    const fn = loadExplainAnalysisFn({
      fetchImpl: async () => ({
        ok: true,
        status: 200,
        json: async () => ({
          choices: [{ message: { content: "  Strong quantitative and computing alignment.  " } }],
        }),
      }),
    });

    const res = await fn(
      new SimRequest("https://edge.local/explain-analysis", {
        method: "POST",
        headers: { Origin: "https://www.zertainity.in" },
        body: JSON.stringify({ analysis: { riasec_profile: { I: 90 } } }),
      })
    );

    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({
      success: true,
      narrative: "Strong quantitative and computing alignment.",
    });
  });

  test("Edge Function rejects whitespace-only or missing provider content with 502", async () => {
    for (const badPayload of [
      { choices: [{ message: { content: "   \n\t  " } }] },
      { choices: [{ message: {} }] },
      { choices: [] },
    ]) {
      const fn = loadExplainAnalysisFn({
        fetchImpl: async () => ({
          ok: true,
          status: 200,
          json: async () => badPayload,
        }),
      });

      const res = await fn(
        new SimRequest("https://edge.local/explain-analysis", {
          method: "POST",
          body: JSON.stringify({ analysis: { riasec_profile: { I: 90 } } }),
        })
      );

      expect(res.status).toBe(502);
      const body = await res.json();
      expect(body).toEqual({
        success: false,
        error: "AI narration provider returned no content.",
      });
    }
  });

  test("Edge Function enforces validation, missing API key (503), rate limiting (429), and safe provider failures (502)", async () => {
    const fnBadJson = loadExplainAnalysisFn();
    const resBadJson = await fnBadJson(
      new SimRequest("https://edge.local/explain-analysis", { method: "POST", invalidJson: true })
    );
    expect(resBadJson.status).toBe(400);

    const resMissingAnalysis = await fnBadJson(
      new SimRequest("https://edge.local/explain-analysis", { method: "POST", body: JSON.stringify({}) })
    );
    expect(resMissingAnalysis.status).toBe(422);

    const fnNoKey = loadExplainAnalysisFn({ openRouterKey: undefined });
    const resNoKey = await fnNoKey(
      new SimRequest("https://edge.local/explain-analysis", {
        method: "POST",
        body: JSON.stringify({ analysis: { ok: true } }),
      })
    );
    expect(resNoKey.status).toBe(503);

    const fnRateLimited = loadExplainAnalysisFn({ rateLimitAllowed: false, rateLimitStatus: 429 });
    const resRateLimited = await fnRateLimited(
      new SimRequest("https://edge.local/explain-analysis", {
        method: "POST",
        body: JSON.stringify({ analysis: { ok: true } }),
      })
    );
    expect(resRateLimited.status).toBe(429);

    const fnUpstreamErr = loadExplainAnalysisFn({
      fetchImpl: async () => ({ ok: false, status: 500, json: async () => ({ error: "upstream secret trace" }) }),
    });
    const resUpstreamErr = await fnUpstreamErr(
      new SimRequest("https://edge.local/explain-analysis", {
        method: "POST",
        body: JSON.stringify({ analysis: { ok: true } }),
      })
    );
    expect(resUpstreamErr.status).toBe(502);
    const upstreamText = await resUpstreamErr.text();
    expect(upstreamText).not.toContain("upstream secret trace");
    expect(upstreamText).not.toContain("or-key-secret");

    const fnFetchThrow = loadExplainAnalysisFn({
      fetchImpl: async () => {
        throw new Error("ECONNRESET openrouter secret-host");
      },
    });
    const resFetchThrow = await fnFetchThrow(
      new SimRequest("https://edge.local/explain-analysis", {
        method: "POST",
        body: JSON.stringify({ analysis: { ok: true } }),
      })
    );
    expect(resFetchThrow.status).toBe(502);
    expect(await resFetchThrow.text()).not.toContain("ECONNRESET");
  });

  test("performCareerAnalysis consumes Edge Function { success: true, narrative } into ai_explanation", async () => {
    const edgeFn = loadExplainAnalysisFn({
      fetchImpl: async () => ({
        ok: true,
        status: 200,
        json: async () => ({
          choices: [{ message: { content: "  Top matches align with Computing and Analytical strengths.  " } }],
        }),
      }),
    });

    mockInvoke.mockImplementation(async (fnName: string, options?: { body?: Record<string, unknown> }) => {
      expect(fnName).toBe("explain-analysis");
      const res = await edgeFn(
        new SimRequest("https://edge.local/explain-analysis", {
          method: "POST",
          body: JSON.stringify(options?.body ?? {}),
        })
      );
      const json = await res.json();
      return {
        data: res.status === 200 ? json : null,
        error: res.status === 200 ? null : new Error(json.error),
      };
    });

    const result = await performCareerAnalysis(SAMPLE_INPUT);
    expect(result.ai_explanation).toBe("Top matches align with Computing and Analytical strengths.");
    expect(result.career_matches.length).toBeGreaterThan(0);
    expect(result.riasec_profile).toBeDefined();
    expect(result.riasec_profile.scores).toBeDefined();
  });

  test("performCareerAnalysis gracefully keeps deterministic results when explain-analysis fails, returns whitespace, or uses mismatched key", async () => {
    const emptyEdgeFn = loadExplainAnalysisFn({
      fetchImpl: async () => ({
        ok: true,
        status: 200,
        json: async () => ({ choices: [{ message: { content: "   " } }] }),
      }),
    });

    mockInvoke.mockImplementationOnce(async (_fn: string, options?: { body?: Record<string, unknown> }) => {
      const res = await emptyEdgeFn(
        new SimRequest("https://edge.local/explain-analysis", {
          method: "POST",
          body: JSON.stringify(options?.body ?? {}),
        })
      );
      const json = await res.json();
      return { data: json, error: res.status >= 400 ? new Error(json.error) : null };
    });

    const resWhitespace = await performCareerAnalysis(SAMPLE_INPUT);
    expect(resWhitespace.ai_explanation).toBeUndefined();
    expect(resWhitespace.career_matches.length).toBeGreaterThan(0);

    // Non-matching legacy field (explanation instead of narrative) or success=false must not populate ai_explanation
    mockInvoke.mockResolvedValueOnce({
      data: { success: true, explanation: "wrong field" },
      error: null,
    });
    const resWrongField = await performCareerAnalysis(SAMPLE_INPUT);
    expect(resWrongField.ai_explanation).toBeUndefined();

    // Exception thrown by invoke -> deterministic fallback still succeeds cleanly
    mockInvoke.mockRejectedValueOnce(new Error("Network offline"));
    const resOffline = await performCareerAnalysis(SAMPLE_INPUT);
    expect(resOffline.ai_explanation).toBeUndefined();
    expect(resOffline.career_matches.length).toBeGreaterThan(0);
  });
});
