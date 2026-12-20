import { useEffect, useRef, useState } from 'react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { parseMarksheet, type ImportedMark } from '@/lib/marksheetParser';

interface Props {
  grade: string;
  subjects: readonly string[];
  onApply: (rows: ImportedMark[]) => void;
}

export function MarksheetImport({ grade, subjects, onApply }: Props) {
  const [rows, setRows] = useState<(ImportedMark & { included: boolean })[]>([]);
  const [status, setStatus] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const controller = useRef<AbortController | null>(null);
  useEffect(() => () => controller.current?.abort(), []);

  async function scan(file?: File) {
    if (!file || controller.current) return;
    const current = new AbortController();
    controller.current = current;
    const timeout = window.setTimeout(() => current.abort(), 120_000);
    setRows([]);
    setBusy(true);
    setError('');
    setStatus('Loading local scanner…');
    try {
      const { readMarksheet } = await import('@/lib/marksheetReader');
      const text = await readMarksheet(file, message => {
        if (!current.signal.aborted) setStatus(message);
      }, current.signal);
      current.signal.throwIfAborted();
      const detected = parseMarksheet(text, subjects);
      setRows(detected.map(row => ({ ...row, included: true })));
      setStatus(detected.length ? `Found ${detected.length} subject(s). Verify each total against your marksheet.` : 'No clear subject totals found. Try a sharper image or enter marks manually.');
    } catch {
      if (!current.signal.aborted) setError('Could not read this marksheet. Use a clear JPEG, PNG, WebP or PDF (up to 10 MB and 3 pages), or enter marks manually.');
      else setError('Scan cancelled or timed out. You can try again or enter marks manually.');
      setStatus('');
    } finally {
      window.clearTimeout(timeout);
      if (controller.current === current) {
        controller.current = null;
        setBusy(false);
      }
    }
  }

  const selected = rows.filter(row => row.included);
  const valid = selected.length > 0 && selected.every(row => row.marks.trim() !== '' && Number.isFinite(Number(row.marks)) && Number(row.marks) >= 0 && Number(row.marks) <= 100);

  return (
    <section aria-label="Import marksheet" className="rounded-xl border border-border bg-card p-4 space-y-3">
      <div>
        <h3 className="font-medium">Scan Class {grade} marksheet</h3>
        <p className="text-sm text-muted-foreground">Use a photo or PDF. Processing stays in your browser; the file is not uploaded. English subject names work best.</p>
      </div>
      <div className="flex flex-wrap gap-3">
        <label className="block text-sm font-medium">
          Upload photo or PDF
          <Input type="file" accept="image/jpeg,image/png,image/webp,application/pdf" disabled={busy} onChange={event => { const file = event.target.files?.[0]; event.target.value = ''; void scan(file); }} />
        </label>
        <label className="block text-sm font-medium">
          Take a photo (mobile)
          <Input type="file" accept="image/jpeg,image/png,image/webp" capture="environment" disabled={busy} onChange={event => { const file = event.target.files?.[0]; event.target.value = ''; void scan(file); }} />
        </label>
      </div>
      {status && <p role="status" className="text-sm text-muted-foreground">{status}</p>}
      {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
      {busy && <Button type="button" variant="outline" onClick={() => { controller.current?.abort(); }}>Cancel scan</Button>}
      {rows.length > 0 && (
        <div className="space-y-2">
          <p className="text-sm">Select only the correct rows. Existing marks are not overwritten; choose your interests manually after importing.</p>
          {rows.map((row, index) => (
            <div className="flex items-center gap-2" key={row.subject}>
              <input type="checkbox" aria-label={`Include ${row.subject}`} checked={row.included} onChange={event => setRows(old => old.map((r, i) => i === index ? { ...r, included: event.target.checked } : r))} />
              <span className="flex-1 text-sm">{row.subject}</span>
              <Input aria-label={`${row.subject} percentage`} className="w-24" type="number" min="0" max="100" step="any" value={row.marks} onChange={event => setRows(old => old.map((r, i) => i === index ? { ...r, marks: event.target.value } : r))} />
              <span className="text-sm">%</span>
            </div>
          ))}
          <Button type="button" disabled={!valid} onClick={() => { onApply(selected); setRows([]); setStatus('Review the imported marks and select your interest levels below.'); }}>Apply verified marks</Button>
        </div>
      )}
    </section>
  );
}
