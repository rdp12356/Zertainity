import { useMemo, useState } from "react";
import { Link } from "react-router-dom";
import { SEO } from "@/components/SEO";
import { VERIFIED_COLLEGES } from "@/analysis_engine/config";
import { collegeProgrammes, filterProgrammes, historicalComparisons } from "@/lib/collegeExplorer";

const programmes = collegeProgrammes(VERIFIED_COLLEGES);
const categories = ["UR", "OBC", "SC", "ST", "EWS", "PwBD"];
const inputClass = "w-full rounded-xl border border-border bg-background p-3 text-sm";
const rupees = new Intl.NumberFormat("en-IN", { style: "currency", currency: "INR", maximumFractionDigits: 0 });

export default function CollegeFinder() {
  const [query, setQuery] = useState("");
  const [location, setLocation] = useState("");
  const [maxFee, setMaxFee] = useState("");
  const [verifiedOnly, setVerifiedOnly] = useState(false);
  const [score, setScore] = useState("");
  const [category, setCategory] = useState("");
  const [metOnly, setMetOnly] = useState(false);
  const comparable = score.trim() !== "" && Number.isFinite(Number(score)) && Number(score) >= 0 &&
    Number(score) <= 1000 && categories.includes(category);
  const results = useMemo(() => filterProgrammes(programmes, { query, location, maxFee, verifiedOnly })
    .filter(({ college, course }) => !metOnly || (comparable &&
      historicalComparisons(college.id, course, category, Number(score)).some(record => record.difference >= 0))),
    [query, location, maxFee, verifiedOnly, comparable, score, category, metOnly]);

  return <main className="mx-auto max-w-6xl px-4 py-24">
    <SEO title="College Finder & Historical Admission Scores" description="Explore Indian colleges and courses, published eligibility evidence, historical fees and comparable admission scores." canonical="/colleges" />
    <Link className="text-sm text-primary underline" to="/">Back to home</Link>
    <h1 className="mt-5 text-4xl font-serif tracking-tight">Find your college</h1>
    <p className="mt-3 max-w-3xl text-muted-foreground">Compare programmes in our curated college catalogue. Where available, find official requirements, published fees and historical admission scores. Missing data is not an eligibility decision.</p>
    <section className="mt-8 rounded-2xl border border-border bg-card p-5 space-y-4" aria-label="College filters">
      <div className="grid gap-4 sm:grid-cols-3">
        <label className="space-y-1 text-sm font-medium block">College or course
          <input className={inputClass} placeholder="BCA, commerce, IIT..." value={query} onChange={e => setQuery(e.target.value)} />
        </label>
        <label className="space-y-1 text-sm font-medium block">Location
          <input className={inputClass} placeholder="Kerala, Delhi..." value={location} onChange={e => setLocation(e.target.value)} />
        </label>
        <label className="space-y-1 text-sm font-medium block">Maximum published first-year fee (₹)
          <input className={inputClass} type="number" min="0" placeholder="Any" value={maxFee} onChange={e => setMaxFee(e.target.value)} />
        </label>
      </div>
      {maxFee !== "" && <p className="text-xs text-muted-foreground">Fee filtering excludes unknown fees and uses the published year shown, not a current quote or all-in cost.</p>}
      <label className="flex items-center gap-2 text-sm"><input type="checkbox" className="accent-primary" checked={verifiedOnly} onChange={e => setVerifiedOnly(e.target.checked)}/> Only programmes with recorded official eligibility evidence</label>
    </section>
    <section className="mt-5 rounded-2xl border border-border bg-card p-5 space-y-4" aria-label="Historical score comparison">
      <h2 className="font-semibold text-xl">Historical admission benchmark</h2>
      <p className="text-sm text-muted-foreground">Available for selected SRCC undergraduate programmes: enter a comparable 2025 CUET programme-specific allocation score out of 1000, not Class 12 percentage, percentile, rank or a different assessment year. The comparison is local to this page.</p>
      <div className="grid gap-4 sm:grid-cols-2">
        <label className="space-y-1 text-sm font-medium block">Comparable CUET score
          <input type="number" min="0" max="1000" step="any" className={inputClass} value={score} onChange={e => { setScore(e.target.value); setMetOnly(false); }} placeholder="Optional" />
        </label>
        <label className="space-y-1 text-sm font-medium block">Allocation category
          <select className={inputClass} value={category} onChange={e => { setCategory(e.target.value); setMetOnly(false); }}><option value="">Choose category (optional)</option>{categories.map(c => <option key={c}>{c}</option>)}</select>
        </label>
      </div>
      <label className="flex gap-2 items-center text-sm"><input type="checkbox" className="accent-primary" disabled={!comparable} checked={metOnly} onChange={e => setMetOnly(e.target.checked)}/> Show only programmes meeting at least one recorded cutoff</label>
      <p className="text-xs text-muted-foreground">Historical cutoffs are not probabilities or predictions. A reliable admission probability needs comparable multi-year data and applicant outcomes, which are not currently available.</p>
    </section>
    <div className="mt-8 flex justify-between items-center gap-4">
      <p className="text-sm font-medium" aria-live="polite">{results.length} matching programmes</p>
      <button className="text-sm text-primary underline" onClick={() => { setQuery(""); setLocation(""); setMaxFee(""); setVerifiedOnly(false); setScore(""); setCategory(""); setMetOnly(false); }}>Clear filters</button>
    </div>
    <div className="mt-4 grid gap-4 md:grid-cols-2">
      {results.map(({ college, course, fee }) => {
        const evidence = college.programme_evidence?.[course];
        const comparison = comparable ? historicalComparisons(college.id, course, category, Number(score)) : [];
        return <article className="rounded-2xl border border-border bg-card p-5 space-y-3 transition-colors hover:border-primary/40" key={college.id + "|" + course}>
          <h2 className="font-semibold text-lg">{course}</h2>
          <p className="font-medium text-sm">{college.name}</p>
          <p className="text-sm text-muted-foreground">{college.location}</p>
          <div className="rounded-lg bg-muted/40 p-3 text-sm space-y-2">
            <p>{evidence ? evidence.admission_note : "Programme-specific eligibility has not been verified in our catalogue. Check the institution’s official website."}</p>
            {evidence && <p className="text-xs"><a className="text-primary underline" href={evidence.source_url} target="_blank" rel="noopener noreferrer">Official eligibility</a> · Checked {evidence.checked_on}</p>}
            <p>{fee ? <>{rupees.format(fee.amount)} <span className="text-muted-foreground">published first-year tuition + special fees ({fee.year}); other costs excluded.</span> <a className="text-primary underline" href={fee.source} target="_blank" rel="noopener noreferrer">Fee source</a></> : "First-year fee: not verified"}</p>
          </div>
          {comparable && <div className="text-sm space-y-1">
            {comparison.length ? comparison.map(record => <p key={record.round} className="leading-relaxed">
              <span className="font-semibold">{record.difference >= 0 ? "At / above" : "Below"} historical benchmark</span> · {record.year}, round {record.round}: {record.cutoff.toFixed(2)} ({record.difference >= 0 ? "+" : ""}{record.difference.toFixed(2)} points). <a className="text-primary underline" target="_blank" rel="noopener noreferrer" href={record.source}>Official record</a>
            </p>) : <p className="text-muted-foreground">Insufficient comparable allocation data.</p>}
          </div>}
          {college.website?.startsWith("https://") && <a className="inline-block text-sm text-primary underline" href={college.website} target="_blank" rel="noopener noreferrer">Institution website</a>}
        </article>;
      })}
    </div>
    {!results.length && <p className="mt-5 rounded-xl border border-border p-5 text-muted-foreground">No matching programmes. Try broadening your filters; many programme fees and cutoffs are still unverified.</p>}
    <p className="mt-8 text-sm text-muted-foreground">Keep researching: <Link className="text-primary underline" to="/careers">careers</Link> · <Link className="text-primary underline" to="/exams">entrance exams</Link> · <Link className="text-primary underline" to="/education-level">personal assessment</Link>.</p>
  </main>;
}
