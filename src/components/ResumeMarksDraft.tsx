import { useState } from "react";
import { Link } from "react-router-dom";
import { clearMarksDraft, readMarksDraft } from "@/lib/assessmentDraft";

export function ResumeMarksDraft() {
  const [draft, setDraft] = useState(readMarksDraft);
  if (!draft) return null;
  return <aside aria-label="Unfinished assessment" className="rounded-xl border border-primary/30 bg-primary/5 p-4 mb-5 space-y-2">
    <p className="font-semibold">Continue your Class {draft.educationLevel === "after-10th" ? "10" : "12"} assessment</p>
    <p className="text-sm text-muted-foreground">A marks draft is available in this browser tab.</p>
    <div className="flex gap-4 items-center text-sm">
      <Link className="text-primary underline font-semibold" to="/marks-entry" state={{ educationLevel: draft.educationLevel, resumeDraft: true }}>Resume assessment</Link>
      <button type="button" className="text-muted-foreground underline" onClick={() => { clearMarksDraft(); setDraft(null); }}>Discard saved draft</button>
    </div>
  </aside>;
}
