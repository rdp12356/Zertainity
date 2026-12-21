import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { supabase } from "@/integrations/supabase/client";
import { SEO } from "@/components/SEO";
import { CareerRoadmap, type RoadmapCareer } from "@/components/CareerRoadmap";

const strings = (value: unknown): string[] => Array.isArray(value) ?
  value.filter((item): item is string => typeof item === "string").slice(0, 12) : [];
function parseMatches(value: unknown): RoadmapCareer[] {
  if (!value || typeof value !== "object" || !("analysis_snapshot" in value)) return [];
  const snapshot = value.analysis_snapshot;
  if (!snapshot || typeof snapshot !== "object" || !("career_matches" in snapshot) || !Array.isArray(snapshot.career_matches)) return [];
  return snapshot.career_matches.slice(0, 5).flatMap(item => {
    if (!item || typeof item !== "object" || typeof item.career !== "string" || typeof item.career_slug !== "string" || !/^[a-z0-9-]+$/.test(item.career_slug)) return [];
    return [{ career: item.career, career_slug: item.career_slug, suggested_subjects: strings(item.suggested_subjects),
      recommended_courses: strings(item.recommended_courses), official_pathways: strings(item.official_pathways), next_steps: strings(item.next_steps) }];
  });
}
export default function SavedRoadmap() {
  const [state, setState] = useState<"loading" | "signed-out" | "ready" | "error">("loading");
  const [matches, setMatches] = useState<RoadmapCareer[]>([]);
  const [level, setLevel] = useState<string>();
  useEffect(() => {
    let active = true;
    const { data: { subscription } } = supabase.auth.onAuthStateChange((event) => {
      if (event === "SIGNED_OUT" && active) { active = false; setMatches([]); setState("signed-out"); }
    });
    void (async () => {
      try {
        const { data: { user }, error } = await supabase.auth.getUser();
        if (!active) return;
        if (error || !user) { setState("signed-out"); return; }
        const result = await supabase.from("career_history").select("education_level,all_recommendations")
          .eq("user_id", user.id).order("created_at", { ascending: false }).limit(1).maybeSingle();
        if (!active) return;
        if (result.error) throw result.error;
        setLevel(result.data?.education_level);
        setMatches(parseMatches(result.data?.all_recommendations));
        setState("ready");
      } catch { if (active) setState("error"); }
    })();
    return () => { active = false; subscription.unsubscribe(); };
  }, []);
  return <main className="mx-auto max-w-4xl px-4 py-24">
    <SEO title="My Career Roadmap" description="Revisit your personal career roadmap." canonical="/my-roadmap" noindex />
    <Link className="text-primary underline text-sm" to="/dashboard">Back to dashboard</Link>
    <h1 className="text-3xl font-serif my-6">My roadmap</h1>
    {state === "loading" && <p role="status">Loading your latest assessment…</p>}
    {state === "signed-out" && <p><Link className="text-primary underline" to="/auth">Sign in</Link> to revisit your saved assessment.</p>}
    {state === "error" && <p role="alert">We could not load your roadmap. Refresh to retry.</p>}
    {state === "ready" && (matches.length ? <CareerRoadmap matches={matches} educationLevel={level} /> : <p>No modern assessment roadmap is available yet. <Link className="text-primary underline" to="/education-level">Start an assessment</Link>.</p>)}
  </main>;
}
