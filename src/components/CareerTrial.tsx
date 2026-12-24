import { useId, useState } from "react";
import { ClipboardList, Clock, RotateCcw } from "lucide-react";
import type { CareerTrial as Trial } from "@/data/careerTrials";
import { Button } from "@/components/ui/button";

export function CareerTrial({ trial }: { trial: Trial }) {
  const [reviewed, setReviewed] = useState<boolean[]>(() => trial.rubric.map(() => false));
  const headingId = useId();
  const rubricId = useId();
  const complete = reviewed.filter(Boolean).length;
  return (
    <section id="career-trial" aria-labelledby={headingId} className="scroll-mt-28 rounded-2xl border border-primary/25 bg-card p-6 sm:p-8 space-y-5 shadow-card">
      <div className="flex flex-wrap items-center gap-2 text-sm text-primary font-medium">
        <ClipboardList className="h-4 w-4" aria-hidden="true" /> Try the career
        <span className="ml-auto flex items-center gap-1 text-muted-foreground"><Clock className="h-4 w-4" aria-hidden="true" /> {trial.minutes} min</span>
      </div>
      <div className="space-y-2">
        <h2 id={headingId} className="font-semibold text-xl sm:text-2xl">{trial.title}</h2>
        <p className="text-sm sm:text-base text-muted-foreground">{trial.scenario}</p>
        <p className="text-sm text-muted-foreground">Use paper or your own offline notes. This is a practice activity, not a career suitability test.</p>
      </div>
      <ol className="list-decimal pl-5 space-y-2 text-sm sm:text-base">
        {trial.steps.map(step => <li key={step}>{step}</li>)}
      </ol>
      <fieldset className="rounded-xl border border-border p-4 space-y-3">
        <legend className="px-2 text-sm font-semibold">Self-review after you finish</legend>
        <p id={rubricId} className="text-xs text-muted-foreground">Tick only the checks you completed. Nothing is submitted or saved.</p>
        {trial.rubric.map((item, i) => (
          <label key={item} className="flex items-start gap-3 cursor-pointer text-sm">
            <input type="checkbox" checked={reviewed[i]} onChange={event => {
              const checked = event.target.checked;
              setReviewed(previous => previous.map((value, index) => index === i ? checked : value));
            }} className="mt-0.5 h-5 w-5 shrink-0 accent-primary" aria-describedby={rubricId} />
            <span>{item}</span>
          </label>
        ))}
        <p aria-live="polite" className="text-sm font-medium">{complete} of {trial.rubric.length} self-review checks complete.</p>
        {complete === trial.rubric.length && <p className="text-sm text-muted-foreground">Try another career activity and compare which tasks you enjoyed. Completing this checklist does not establish professional aptitude.</p>}
        <Button type="button" variant="outline" size="sm" disabled={complete === 0} onClick={() => setReviewed(trial.rubric.map(() => false))}>
          <RotateCcw className="mr-2 h-4 w-4" aria-hidden="true" /> Reset checklist
        </Button>
      </fieldset>
      <p className="text-sm"><strong>Skills to explore next:</strong> {trial.skill}.</p>
    </section>
  );
}
