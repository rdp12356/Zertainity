import { useState } from "react";
import { Link } from "react-router-dom";
import type { CareerMatch } from "@/analysis_engine/types";

export type RoadmapCareer = Pick<CareerMatch, "career" | "career_slug" | "suggested_subjects" | "recommended_courses" | "official_pathways" | "next_steps">;
type Props = { matches: RoadmapCareer[]; educationLevel?: string };

export function CareerRoadmap({ matches, educationLevel }: Props) {
  const [selected, setSelected] = useState(0);
  const [done, setDone] = useState<Record<string, boolean>>({});
  const options = matches.slice(0, 5);
  const match = options[selected] || options[0];
  if (!match) return null;
  const atSchool = educationLevel === "after-10th";
  const steps = [
    { title: atSchool ? "Plan your Class 11–12 subjects" : "Check your current qualifications",
      items: match.suggested_subjects.length ? match.suggested_subjects.map(subject => "Review your preparation in " + subject) :
        ["Check the subject and examination prerequisites for your chosen route."] },
    { title: "Choose your education route", items: match.recommended_courses.length ?
      match.recommended_courses.map(course => "Compare prerequisites and study duration for " + course) :
      ["Explore the recognised education routes in the career guide."] },
    { title: "Prepare for entry", items: match.official_pathways.length ? match.official_pathways : ["Check current official admissions and examination announcements."] },
    { title: "Build career readiness", items: match.next_steps.length ? match.next_steps : ["Explore a beginner project and speak to a qualified career counsellor."] },
  ];
  const total = steps.reduce((sum, step) => sum + step.items.length, 0);
  const keyFor = (stage: number, item: number) => match.career_slug + ":" + stage + ":" + item;
  const completed = steps.reduce((sum, step, stage) => sum + step.items.filter((_, i) => done[keyFor(stage, i)]).length, 0);
  return <section className="rounded-2xl border border-border bg-card p-5 sm:p-7 space-y-5" aria-label="Personalised career roadmap">
    <div className="space-y-2">
      <h2 className="text-2xl font-semibold">Your career roadmap</h2>
      <p className="text-sm text-muted-foreground">Turn your assessment into practical next steps. These are suggestions, not eligibility or employment guarantees.</p>
      <label className="block text-sm font-medium" htmlFor="roadmap-career">Choose a recommended career</label>
      <select id="roadmap-career" value={selected} onChange={event => setSelected(Number(event.target.value))}
        className="w-full rounded-xl border border-border bg-background p-3 text-sm">
        {options.map((career, i) => <option key={career.career_slug} value={i}>{career.career}</option>)}
      </select>
      <p className="text-sm font-medium" aria-live="polite">{completed} of {total} steps checked</p>
      <progress className="w-full h-2 accent-primary" value={completed} max={total} aria-label="Roadmap progress" />
      <p className="text-xs text-muted-foreground">Checklist progress is kept on this page only.</p>
    </div>
    {steps.map((step, stage) => <div key={step.title} className="border-t border-border pt-4">
      <h3 className="font-semibold mb-2">{stage + 1}. {step.title}</h3>
      <ul className="space-y-2">{step.items.map((item, i) => {
        const key = keyFor(stage, i);
        return <li key={key}><label className="flex items-start gap-2 text-sm cursor-pointer">
          <input type="checkbox" checked={Boolean(done[key])} onChange={event => setDone(old => ({ ...old, [key]: event.target.checked }))} className="mt-1 accent-primary"/>
          <span className={done[key] ? "line-through text-muted-foreground" : ""}>{item}</span>
        </label></li>;
      })}</ul>
    </div>)}
    <div className="flex flex-wrap gap-2 text-sm font-medium">
      {match.career_slug && <Link className="text-primary underline" to={"/careers/" + encodeURIComponent(match.career_slug)}>Detailed career guide</Link>}
      <Link className="text-primary underline" to="/colleges">Explore colleges</Link>
      <Link className="text-primary underline" to="/exams">Explore examinations</Link>
    </div>
  </section>;
}
