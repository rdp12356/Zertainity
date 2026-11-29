import fs from "fs";
import path from "path";
import React, { act } from "react";
import { createRoot, type Root } from "react-dom/client";

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

function renderHook<T>(useHook: () => T): { result: { current: T }; unmount: () => void } {
  const result = { current: undefined as unknown as T };
  function HookHarness() {
    result.current = useHook();
    return null;
  }
  const container = document.createElement("div");
  document.body.appendChild(container);
  let root!: Root;
  act(() => {
    root = createRoot(container);
    root.render(React.createElement(HookHarness));
  });
  return {
    result,
    unmount: () => {
      act(() => root.unmount());
      container.remove();
    },
  };
}

async function waitUntil(condition: () => boolean, timeoutMs = 2000) {
  const deadline = Date.now() + timeoutMs;
  while (!condition()) {
    if (Date.now() > deadline) {
      throw new Error("Timed out waiting for condition");
    }
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 10));
    });
  }
}

const mockGetSession = jest.fn();
const mockOnAuthStateChange = jest.fn();
const mockFrom = jest.fn();
const mockToast = jest.fn();

jest.mock("@/integrations/supabase/client", () => ({
  supabase: {
    auth: {
      getSession: (...args: unknown[]) => mockGetSession(...args),
      onAuthStateChange: (...args: unknown[]) => mockOnAuthStateChange(...args),
    },
    from: (...args: unknown[]) => mockFrom(...args),
  },
}));

jest.mock("@/hooks/use-toast", () => ({
  toast: (...args: unknown[]) => mockToast(...args),
}));

import { COMPREHENSIVE_CAREERS } from "@/data/careersCatalog";
import { CAREER_ROLE_DETAILS, CAREER_SLUG_BY_LIST_NAME } from "@/data/careerRoleDetails";
import {
  deleteAdminCareer,
  saveAdminCareer,
  validateAdminCareerInput,
  type AdminCareerSupabaseLike,
  type CanonicalCareer,
} from "@/lib/adminCareers";
import {
  deduplicateSavedCareers,
  GUEST_SAVED_CAREERS_KEY,
  mapDbRowToSavedCareer,
  normalizeCareerSlug,
  resolveCareerMetadata,
  USER_SAVED_CAREERS_PREFIX,
} from "@/lib/savedCareers";
import { useSavedCareers } from "@/hooks/useSavedCareers";

const ROOT = path.resolve(__dirname, "../..");
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

describe("Phase 20 Canonical Career Model, Admin CRUD & Saved-Career Tests", () => {
  beforeEach(() => {
    localStorage.clear();
    mockGetSession.mockReset();
    mockOnAuthStateChange.mockReset();
    mockFrom.mockReset();
    mockToast.mockReset();
    mockOnAuthStateChange.mockReturnValue({
      data: { subscription: { unsubscribe: jest.fn() } },
    });
  });

  // ── 1. Static Career Catalogue Slug Integrity ───────────────────────────────
  test("Static career catalogue slugs are unique, non-empty, lowercase kebab-case with intact detail links", () => {
    const detailSlugs = Object.keys(CAREER_ROLE_DETAILS);
    expect(detailSlugs.length).toBeGreaterThanOrEqual(100);
    expect(new Set(detailSlugs).size).toBe(detailSlugs.length);

    for (const slug of detailSlugs) {
      expect(slug.trim()).toBe(slug);
      expect(slug.length).toBeGreaterThan(0);
      expect(slug).toMatch(/^[a-z0-9-]+$/);
    }

    for (const [, targetSlug] of Object.entries(CAREER_SLUG_BY_LIST_NAME)) {
      expect(CAREER_ROLE_DETAILS[targetSlug]).toBeDefined();
    }

    const catalogNames = COMPREHENSIVE_CAREERS.map((c) => c.name.trim().toLowerCase());
    expect(new Set(catalogNames).size).toBe(catalogNames.length);
  });

  // ── 2. Admin Career CRUD (UUID identity, validation, no false success) ──────
  test("Admin career validation enforces required fields, allowed demand values, and safe URLs", () => {
    expect(
      validateAdminCareerInput({
        name: "",
        category: "Technology",
        demand: "High",
        education: "B.Tech",
      })
    ).toEqual({ ok: false, error: "Career name is required." });

    expect(
      validateAdminCareerInput({
        name: "Robotics Engineer",
        category: "Engineering",
        demand: "Moderate",
        education: "B.Tech",
      }).ok
    ).toBe(false);

    expect(
      validateAdminCareerInput({
        name: "Robotics Engineer",
        category: "Engineering",
        demand: "Very High",
        education: "B.Tech",
        official_source_url: "javascript:alert(1)",
      }).ok
    ).toBe(false);

    const valid = validateAdminCareerInput({
      name: "  Robotics Engineer ",
      category: " Engineering ",
      demand: "Very High",
      education: " B.Tech in Mechatronics ",
      salary_entry: "₹6-10 LPA",
      skills: "ROS, C++, Control Systems, ROS",
      official_source_url: "https://ncs.gov.in",
    });
    expect(valid.ok).toBe(true);
    if (valid.ok) {
      expect(valid.payload.name).toBe("Robotics Engineer");
      expect(valid.payload.skills).toEqual(["ROS", "C++", "Control Systems"]);
      expect((valid.payload as Record<string, unknown>).id).toBeUndefined();
      expect((valid.payload as Record<string, unknown>).title).toBeUndefined();
    }
  });

  test("saveAdminCareer & deleteAdminCareer use server UUIDs and never fire false success on RLS/DB denial", async () => {
    const generatedId = "11111111-2222-4333-8444-555555555555";
    let denyNext = false;
    let insertPayload: Record<string, unknown> | null = null;

    const mockRow: CanonicalCareer = {
      id: generatedId,
      name: "Robotics Engineer",
      category: "Engineering",
      demand: "Very High",
      education: "B.Tech in Robotics",
      tagline: null,
      overview: null,
      salary_entry: "₹8 LPA",
      salary_mid: null,
      salary_senior: null,
      skills: null,
      entrance_exams: null,
      official_source_url: "https://ncs.gov.in",
      last_verified_at: new Date().toISOString(),
      created_at: new Date().toISOString(),
    };

    const supabaseClient: AdminCareerSupabaseLike = {
      from: () => ({
        insert: (values) => {
          insertPayload = values as Record<string, unknown>;
          return {
            select: () => ({
              maybeSingle: async () =>
                denyNext
                  ? { data: null, error: { message: "new row violates RLS", code: "42501" } }
                  : { data: mockRow, error: null },
            }),
          };
        },
        update: () => ({
          eq: () => ({
            select: () => ({
              maybeSingle: async () =>
                denyNext ? { data: null, error: null } : { data: { ...mockRow, salary_entry: "₹9 LPA" }, error: null },
            }),
          }),
        }),
        delete: () => ({
          eq: () => ({
            select: () => ({
              maybeSingle: async () =>
                denyNext
                  ? { data: null, error: { message: "permission denied", code: "42501" } }
                  : { data: { id: generatedId }, error: null },
            }),
          }),
        }),
      }),
    };

    const onSaved = jest.fn();
    const onDeleted = jest.fn();
    const refreshCareers = jest.fn().mockResolvedValue(undefined);

    const created = await saveAdminCareer({
      editingCareerId: null,
      input: {
        name: "Robotics Engineer",
        category: "Engineering",
        demand: "Very High",
        education: "B.Tech in Robotics",
        salary_entry: "₹8 LPA",
        official_source_url: "https://ncs.gov.in",
      },
      supabaseClient,
      onSaved,
      refreshCareers,
      toast: mockToast,
    });
    expect(created?.id).toBe(generatedId);
    expect(insertPayload?.id).toBeUndefined();
    expect(onSaved).toHaveBeenCalledTimes(1);
    expect(mockToast).toHaveBeenCalledWith({ title: "Career Added", description: "Robotics Engineer" });

    // Rejection of car-* legacy ID on update & delete
    expect(
      await saveAdminCareer({
        editingCareerId: "car-1234",
        input: { name: "Robotics Engineer", category: "Engineering", demand: "High", education: "B.Tech" },
        supabaseClient,
        onSaved,
        toast: mockToast,
      })
    ).toBeNull();
    expect(
      await deleteAdminCareer({
        id: "car-1234",
        name: "Legacy",
        supabaseClient,
        onDeleted,
        toast: mockToast,
      })
    ).toBe(false);

    // RLS 0-row denial on update never shows success toast
    mockToast.mockClear();
    onSaved.mockClear();
    denyNext = true;
    const deniedUpdate = await saveAdminCareer({
      editingCareerId: generatedId,
      input: { name: "Robotics Engineer", category: "Engineering", demand: "High", education: "B.Tech" },
      supabaseClient,
      onSaved,
      toast: mockToast,
    });
    expect(deniedUpdate).toBeNull();
    expect(onSaved).not.toHaveBeenCalled();
    expect(mockToast).toHaveBeenCalledWith(expect.objectContaining({ variant: "destructive" }));

    // Confirmation decline prevents delete call
    denyNext = false;
    expect(
      await deleteAdminCareer({
        id: generatedId,
        name: "Robotics Engineer",
        confirmDelete: () => false,
        supabaseClient,
        onDeleted,
        toast: mockToast,
      })
    ).toBe(false);

    // Confirmed delete succeeds with valid UUID
    const deleted = await deleteAdminCareer({
      id: generatedId,
      name: "Robotics Engineer",
      confirmDelete: () => true,
      supabaseClient,
      onDeleted,
      refreshCareers,
      toast: mockToast,
    });
    expect(deleted).toBe(true);
    expect(onDeleted).toHaveBeenCalledWith(generatedId);
  });

  // ── 3. Saved Careers Hook & Slug Resolution ─────────────────────────────────
  test("resolveCareerMetadata handles known, alias, and unknown/retired slugs without querying careers.slug", () => {
    const known = resolveCareerMetadata("software-engineer");
    expect(known).toEqual({
      slug: "software-engineer",
      title: "Software Engineer",
      category: "Technology",
      isKnownSlug: true,
    });

    const retired = resolveCareerMetadata("retired-role-2024");
    expect(retired).toEqual({
      slug: "retired-role-2024",
      title: "Retired Role 2024",
      category: "Saved Career",
      isKnownSlug: false,
    });

    expect(normalizeCareerSlug("  Doctor (MBBS) ")).toBe("doctor-mbbs");

    const mapped = mapDbRowToSavedCareer({
      id: "row-1",
      career_slug: "data-scientist",
      created_at: "2026-11-29T00:00:00Z",
    });
    expect(mapped?.slug).toBe("data-scientist");
    expect(mapped?.isKnownSlug).toBe(true);

    expect(
      deduplicateSavedCareers([
        { id: "1", slug: "software-engineer", title: "Software Engineer", category: "Tech", saved_at: "t1", isKnownSlug: true },
        { id: "2", slug: "Software-Engineer", title: "Software Engineer", category: "Tech", saved_at: "t2", isKnownSlug: true },
      ])
    ).toHaveLength(1);
  });

  test("useSavedCareers uses user_saved_careers.career_slug scoped by session.user.id, rejects cross-user/RLS errors, and handles unauthenticated state", async () => {
    const userId = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
    const otherUserId = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";

    // Pre-populate other user's cache key; must never leak into active session
    localStorage.setItem(
      `${USER_SAVED_CAREERS_PREFIX}${otherUserId}`,
      JSON.stringify([{ id: "other", slug: "architect", title: "Architect", category: "Eng", saved_at: "t0" }])
    );

    const dbRows: Array<{ id: string; user_id: string; career_slug: string; created_at: string }> = [
      { id: "bm-1", user_id: userId, career_slug: "data-scientist", created_at: "2026-11-28T00:00:00Z" },
      { id: "bm-2", user_id: userId, career_slug: "unknown-old-slug", created_at: "2026-11-27T00:00:00Z" },
    ];
    let forceInsertErr: { message: string; code?: string } | null = null;
    let forceDeleteErr: { message: string; code?: string } | null = null;
    let forceSelectErr: { message: string } | null = null;
    const selectStrings: string[] = [];

    mockGetSession.mockResolvedValue({ data: { session: { user: { id: userId } } } });
    mockFrom.mockImplementation((table: string) => {
      expect(table).toBe("user_saved_careers");
      let filterUid = "";
      let filterSlug = "";
      const chain: Record<string, any> = {
        select: (cols: string) => {
          selectStrings.push(cols);
          expect(cols).not.toContain("career_id");
          expect(cols).not.toContain("careers(");
          return chain;
        },
        eq: (col: string, val: string) => {
          if (col === "user_id") filterUid = val;
          if (col === "career_slug") filterSlug = val;
          return chain;
        },
        order: async () => {
          if (forceSelectErr) return { data: null, error: forceSelectErr };
          return { data: dbRows.filter((r) => r.user_id === filterUid), error: null };
        },
        insert: (row: { user_id: string; career_slug: string }) => ({
          select: () => ({
            single: async () => {
              if (forceInsertErr) return { data: null, error: forceInsertErr };
              const created = {
                id: `bm-${dbRows.length + 1}`,
                user_id: row.user_id,
                career_slug: row.career_slug,
                created_at: new Date().toISOString(),
              };
              dbRows.push(created);
              return { data: created, error: null };
            },
          }),
        }),
        delete: () => chain,
        then: (resolve: (v: unknown) => unknown) => {
          if (forceDeleteErr) return Promise.resolve({ error: forceDeleteErr }).then(resolve);
          const idx = dbRows.findIndex((r) => r.user_id === filterUid && r.career_slug === filterSlug);
          if (idx >= 0) dbRows.splice(idx, 1);
          return Promise.resolve({ error: null }).then(resolve);
        },
      };
      return chain;
    });

    const { result } = renderHook(() => useSavedCareers());
    await waitUntil(() => !result.current.isLoading);

    expect(selectStrings.every((s) => s.includes("career_slug"))).toBe(true);
    expect(result.current.savedCareers.map((s) => s.slug)).toEqual(["data-scientist", "unknown-old-slug"]);
    expect(result.current.savedCareers.some((s) => s.slug === "architect")).toBe(false);
    expect(result.current.savedCareers.find((s) => s.slug === "unknown-old-slug")?.isKnownSlug).toBe(false);

    // Save valid slug
    let saved = false;
    await act(async () => {
      saved = await result.current.toggleSaveCareer({ slug: "software-engineer", title: "Software Engineer" });
    });
    expect(saved).toBe(true);
    expect(result.current.isSaved("software-engineer")).toBe(true);

    // Duplicate DB save (23505) treated as idempotent without error
    forceInsertErr = { message: "duplicate key value", code: "23505" };
    await act(async () => {
      await result.current.toggleSaveCareer({ slug: "architect", title: "Architect" });
    });
    expect(result.current.error).toBeNull();
    forceInsertErr = null;

    // RLS denied insert rolls back optimistic save & sets error
    forceInsertErr = { message: "new row violates RLS policy", code: "42501" };
    let rlsSave = true;
    await act(async () => {
      rlsSave = await result.current.toggleSaveCareer({ slug: "pilot", title: "Commercial Pilot" });
    });
    expect(rlsSave).toBe(false);
    expect(result.current.isSaved("pilot")).toBe(false);
    expect(result.current.error).toContain("RLS");
    forceInsertErr = null;

    // RLS denied remove rolls back optimistic deletion
    forceDeleteErr = { message: "permission denied", code: "42501" };
    await act(async () => {
      await result.current.removeSavedCareer("software-engineer");
    });
    expect(result.current.isSaved("software-engineer")).toBe(true);
    forceDeleteErr = null;

    // Confirmed remove succeeds
    await act(async () => {
      await result.current.removeSavedCareer("software-engineer");
    });
    expect(result.current.isSaved("software-engineer")).toBe(false);

    // Query error captured cleanly
    forceSelectErr = { message: "network timeout" };
    const { result: errHook } = renderHook(() => useSavedCareers());
    await waitUntil(() => !errHook.current.isLoading);
    expect(errHook.current.error).toBe("network timeout");
    forceSelectErr = null;

    // Unauthenticated mode uses guest localStorage without querying DB
    mockFrom.mockClear();
    mockGetSession.mockResolvedValue({ data: { session: null } });
    const { result: guestHook } = renderHook(() => useSavedCareers());
    await waitUntil(() => !guestHook.current.isLoading);
    await act(async () => {
      await guestHook.current.toggleSaveCareer({ slug: "software-engineer", title: "Software Engineer" });
    });
    expect(mockFrom).not.toHaveBeenCalled();
    expect(JSON.parse(localStorage.getItem(GUEST_SAVED_CAREERS_KEY) || "[]")).toHaveLength(1);
  });

  // ── 4. Migration 20261129000000 Static Security & Schema Simulator ──────────
  test("Migration 20261129000000 preserves valid UUIDs, resolves legacy IDs, rejects invalid/conflicting/colliding IDs, and is idempotent", () => {
    const sqlPath = path.join(ROOT, "supabase/migrations/20261129000000_reconcile_careers_and_saved_careers_schema.sql");
    const sql = fs.readFileSync(sqlPath, "utf8");

    expect(sql).toMatch(/DROP CONSTRAINT %I/);
    expect(sql).toMatch(/RENAME COLUMN career_id TO career_slug/i);
    expect(sql).toMatch(/conflicting non-empty career_id and career_slug values/i);
    expect(sql).toMatch(/orphaned or unmappable UUID career_id/i);
    expect(sql).toMatch(/orphaned or unmappable car-\* legacy career_id/i);
    expect(sql).toMatch(/duplicate \(user_id, career_slug\) group\(s\)/i);
    expect(sql).toMatch(/ALTER COLUMN id TYPE uuid USING/i);
    expect(sql).toMatch(/REVOKE ALL ON TABLE public\.user_saved_careers FROM PUBLIC, anon, authenticated;/i);
    expect(sql).toMatch(/GRANT SELECT, INSERT, DELETE ON TABLE public\.user_saved_careers TO authenticated;/i);
    expect(sql).not.toMatch(/EXCEPTION\s+WHEN\s+others/i);

    const authoritativeNameToSlug = new Map<string, string>();
    for (const [slug, detail] of Object.entries(CAREER_ROLE_DETAILS)) {
      authoritativeNameToSlug.set(detail.listName.toLowerCase(), slug);
    }
    for (const [listName, slug] of Object.entries(CAREER_SLUG_BY_LIST_NAME)) {
      authoritativeNameToSlug.set(listName.toLowerCase(), slug);
    }
    const seededAliases: Array<[string, string]> = [
      ["Digital Marketing Specialist", "digital-marketing-manager"],
      ["Full Stack Web Developer", "full-stack-developer"],
      ["IAS Officer (Civil Services)", "civil-services-ias-ips-ifs"],
      ["Medical Doctor (MBBS)", "doctor-mbbs"],
      ["Software Development Engineer (SDE)", "software-engineer"],
    ];
    for (const [name, slug] of seededAliases) {
      authoritativeNameToSlug.set(name.toLowerCase(), slug);
    }

    // Verify SQL lookup table embeds every canonical slug and verified alias/seed name
    for (const slug of Object.keys(CAREER_ROLE_DETAILS)) {
      expect(sql).toContain(`('${slug}')`);
    }
    for (const [nameLower, targetSlug] of authoritativeNameToSlug.entries()) {
      expect(sql).toContain(`('${nameLower}', '${targetSlug}')`);
    }

    type MigRow = {
      id: string | null;
      name: string | null;
      title?: string | null;
      slug?: string | null;
      category: string;
      demand: string | null;
      education: string | null;
      salary?: string | null;
    };
    interface SimState {
      careersIdType: "text" | "uuid";
      careerRows: MigRow[];
      savedCols: Set<"career_id" | "career_slug">;
      savedHasCareersFk: boolean;
      savedRows: Array<{ user_id: string; slug?: string | null; career_id?: string | null }>;
    }

    function simulate20261129000000(state: SimState) {
      const canonicalSlugs = new Set(Object.keys(CAREER_ROLE_DETAILS));
      const careerIdMap = new Map<string, string | null>();
      for (const c of state.careerRows) {
        if (!c.id || !c.id.trim()) continue;
        const cSlug = c.slug?.trim().toLowerCase() ?? "";
        const cName = c.name?.trim().toLowerCase() ?? "";
        const cTitle = c.title?.trim().toLowerCase() ?? "";
        const mapped =
          (cSlug && canonicalSlugs.has(cSlug) ? cSlug : undefined) ??
          (cSlug ? authoritativeNameToSlug.get(cSlug) : undefined) ??
          (cName ? authoritativeNameToSlug.get(cName) : undefined) ??
          (cTitle ? authoritativeNameToSlug.get(cTitle) : undefined) ??
          null;
        careerIdMap.set(c.id.trim().toLowerCase(), mapped);
      }

      function resolveValue(raw: string | null | undefined, label: string): string | null {
        const trimmed = (raw ?? "").trim();
        if (!trimmed) return null;
        const lower = trimmed.toLowerCase();
        if (careerIdMap.has(lower)) {
          const resolved = careerIdMap.get(lower);
          if (!resolved) throw new Error(`${label} references unmappable public.careers row`);
          return resolved;
        }
        if (UUID_RE.test(lower)) throw new Error(`orphaned or unmappable UUID ${label}`);
        if (lower.startsWith("car-")) throw new Error(`orphaned or unmappable car-* legacy ${label}`);
        if (canonicalSlugs.has(lower)) return lower;
        const fromName = authoritativeNameToSlug.get(lower);
        if (fromName) return fromName;
        if (/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(lower)) return lower;
        throw new Error(`unmappable non-slug ${label}`);
      }

      if (!state.savedCols.has("career_id") && !state.savedCols.has("career_slug")) {
        throw new Error("Neither career_id nor career_slug present");
      }

      // Resolve all rows BEFORE dropping FK / renaming / dropping career_id
      const resolvedRows = state.savedRows.map((r) => {
        const resId = state.savedCols.has("career_id")
          ? resolveValue(r.career_id ?? (!state.savedCols.has("career_slug") ? r.slug : null), "career_id")
          : null;
        const resSlug = state.savedCols.has("career_slug") ? resolveValue(r.slug, "career_slug") : null;
        if (resId && resSlug && resId !== resSlug) {
          throw new Error("Conflicting career_id and career_slug");
        }
        const finalSlug = resSlug ?? resId;
        if (!finalSlug) throw new Error("Blank career_slug");
        return { user_id: r.user_id, slug: finalSlug };
      });

      const seenSaved = new Set(resolvedRows.map((r) => `${r.user_id}:${r.slug}`));
      if (seenSaved.size !== resolvedRows.length) throw new Error("Duplicate user bookmark collision");

      // Part 1 apply
      state.savedHasCareersFk = false;
      state.savedCols.delete("career_id");
      state.savedCols.add("career_slug");
      state.savedRows = resolvedRows;

      // Part 2: careers UUID check & conversion
      if (state.careersIdType !== "uuid") {
        const bad = state.careerRows.filter((r) => !r.id || !UUID_RE.test(r.id.trim()));
        if (bad.length > 0) {
          throw new Error(`Invalid non-UUID careers.id detected (${bad.length})`);
        }
        const normIds = state.careerRows.map((r) => r.id!.trim().toLowerCase());
        if (new Set(normIds).size !== normIds.length) {
          throw new Error("Duplicate UUID detected");
        }
        state.careersIdType = "uuid";
      }
      for (const r of state.careerRows) {
        const name = (r.name || r.title || "").trim();
        if (!name || !r.education) throw new Error("Missing required field");
        if (!["Very High", "High", "Medium", "Low"].includes(r.demand || "")) {
          throw new Error("Invalid demand value");
        }
      }
      return state;
    }

    // A. Clean-install state -> reconciles cleanly, preserves UUIDs & saved slugs
    const preservedUuid = "77eb5085-6183-450b-8ed3-8bc6092775db";
    const iasUuid = "120bb4b0-65f3-4c1f-9e29-54f5f24efce8";
    const cleanState = simulate20261129000000({
      careersIdType: "text",
      careerRows: [
        { id: preservedUuid, name: "Software Development Engineer (SDE)", title: null, category: "Technology", demand: "Very High", education: "B.Tech" },
      ],
      savedCols: new Set(["career_id"]),
      savedHasCareersFk: true,
      savedRows: [{ user_id: "u1", career_id: "Software-Engineer" }],
    });
    expect(cleanState.careersIdType).toBe("uuid");
    expect(cleanState.careerRows[0].id).toBe(preservedUuid);
    expect(cleanState.savedCols.has("career_slug")).toBe(true);
    expect(cleanState.savedHasCareersFk).toBe(false);
    expect(cleanState.savedRows[0].slug).toBe("software-engineer");

    // Re-run idempotently
    expect(simulate20261129000000(cleanState).careersIdType).toBe("uuid");

    // B. Legacy UUID career_id referencing public.careers resolves deterministically with zero lost rows
    const legacyUuidState = simulate20261129000000({
      careersIdType: "text",
      careerRows: [
        { id: preservedUuid, name: "Software Development Engineer (SDE)", category: "Technology", demand: "Very High", education: "B.Tech" },
        { id: iasUuid, name: "IAS Officer (Civil Services)", category: "Government", demand: "Very High", education: "Any Degree" },
      ],
      savedCols: new Set(["career_id"]),
      savedHasCareersFk: true,
      savedRows: [
        { user_id: "u1", career_id: preservedUuid },
        { user_id: "u2", career_id: iasUuid },
      ],
    });
    expect(legacyUuidState.savedRows).toEqual([
      { user_id: "u1", slug: "software-engineer" },
      { user_id: "u2", slug: "civil-services-ias-ips-ifs" },
    ]);

    // C. Orphaned / unmappable UUID, unmappable car-*, conflicting dual columns, and collisions fail loudly
    expect(() =>
      simulate20261129000000({
        careersIdType: "text",
        careerRows: [{ id: preservedUuid, name: "Data Scientist", category: "Technology", demand: "Very High", education: "B.Tech" }],
        savedCols: new Set(["career_id"]),
        savedHasCareersFk: false,
        savedRows: [{ user_id: "u1", career_id: "99999999-9999-4999-8999-999999999999" }],
      })
    ).toThrow(/orphaned or unmappable UUID/);

    expect(() =>
      simulate20261129000000({
        careersIdType: "text",
        careerRows: [{ id: "car-9999", name: "Uncatalogued Experimental Role", category: "Other", demand: "High", education: "Any" }],
        savedCols: new Set(["career_id"]),
        savedHasCareersFk: true,
        savedRows: [{ user_id: "u1", career_id: "car-9999" }],
      })
    ).toThrow(/unmappable public\.careers row/);

    expect(() =>
      simulate20261129000000({
        careersIdType: "text",
        careerRows: [{ id: preservedUuid, name: "Software Development Engineer (SDE)", category: "Technology", demand: "Very High", education: "B.Tech" }],
        savedCols: new Set(["career_id"]),
        savedHasCareersFk: false,
        savedRows: [
          { user_id: "u1", career_id: preservedUuid },
          { user_id: "u1", career_id: "software-engineer" },
        ],
      })
    ).toThrow(/Duplicate user bookmark collision/);

    expect(() =>
      simulate20261129000000({
        careersIdType: "text",
        careerRows: [{ id: "car-1234", name: "Data Scientist", category: "Tech", demand: "High", education: "B.Tech" }],
        savedCols: new Set(["career_id"]),
        savedHasCareersFk: true,
        savedRows: [],
      })
    ).toThrow(/Invalid non-UUID/);

    expect(() =>
      simulate20261129000000({
        careersIdType: "uuid",
        careerRows: [{ id: preservedUuid, name: "Software Development Engineer (SDE)", category: "Technology", demand: "Very High", education: "B.Tech" }],
        savedCols: new Set(["career_id", "career_slug"]),
        savedHasCareersFk: false,
        savedRows: [{ user_id: "u1", career_id: preservedUuid, slug: "data-scientist" }],
      })
    ).toThrow(/Conflicting/);

    // D. Production already-compliant schema -> no-op preservation
    const prodState = simulate20261129000000({
      careersIdType: "uuid",
      careerRows: [{ id: preservedUuid, name: "Data Scientist", category: "Tech", demand: "Very High", education: "B.Tech" }],
      savedCols: new Set(["career_slug"]),
      savedHasCareersFk: false,
      savedRows: [{ user_id: "u1", slug: "data-scientist" }],
    });
    expect(prodState.careerRows[0].id).toBe(preservedUuid);
  });
});
