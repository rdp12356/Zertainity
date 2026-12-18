import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Wrench, RefreshCw, AlertTriangle, CheckCircle2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Switch } from "@/components/ui/switch";
import { AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle } from "@/components/ui/alert-dialog";
import { useToast } from "@/hooks/use-toast";
import { maintenanceQueryKey, readMaintenanceStatus, setMaintenanceStatus } from "@/lib/maintenance";

export function MaintenanceControl() {
  const queryClient = useQueryClient();
  const { toast } = useToast();
  const [target, setTarget] = useState<{enabled:boolean;revision:number} | null>(null);
  const query = useQuery({ queryKey: maintenanceQueryKey, queryFn: ({ signal }) => readMaintenanceStatus(signal), staleTime: 0, retry: false, refetchOnWindowFocus: true, refetchInterval: 60000 });
  const change = useMutation({
    mutationFn: ({ enabled, revision }: { enabled: boolean; revision: number }) => setMaintenanceStatus(enabled, revision),
    onSuccess(next) {
      queryClient.setQueryData(maintenanceQueryKey, next);
      setTarget(null);
      toast({ title: next.enabled ? "Maintenance mode enabled" : "Public site restored", description: "The server confirmed the change. Open public tabs will update on their next status check." });
    },
    onError() {
      setTarget(null);
      toast({ title: "Could not confirm the change", description: "Refresh the current status before retrying. Access may have changed or another administrator may have updated it.", variant: "destructive" });
      void query.refetch();
    },
  });
  const status = query.data;
  const available = Boolean(status) && !query.isError;
  const working = query.isFetching || change.isPending;
  return (
    <Card className="rounded-2xl border-border/60 p-5 shadow-sm sm:p-6">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div className="flex min-w-0 items-start gap-3"><div className="rounded-xl bg-primary/10 p-3 text-primary"><Wrench className="h-5 w-5" aria-hidden="true" /></div><div><h2 className="font-semibold text-lg">Maintenance mode</h2><p className="mt-1 max-w-lg text-sm text-muted-foreground">Temporarily replace the public website with a maintenance notice. Studio remains accessible to verified administrators.</p></div></div>
        <div className="flex items-center gap-2"><Badge variant={available && status?.enabled ? "destructive" : "outline"} className="gap-1.5">{available && !status?.enabled && <CheckCircle2 className="h-3.5 w-3.5 text-green-500" />}{available ? status?.enabled ? "Maintenance active" : "Public site online" : query.isPending ? "Checking…" : "Status unavailable"}</Badge><Button title="Refresh maintenance status" aria-label="Refresh maintenance status" variant="ghost" size="icon" disabled={working} onClick={() => { void query.refetch(); }}><RefreshCw className={`h-4 w-4 ${query.isFetching ? "animate-spin" : ""}`} /></Button></div>
      </div>
      <div className="mt-5 flex items-center justify-between gap-4 rounded-xl border border-border/60 bg-muted/20 p-4"><div><p className="font-medium text-sm">Put public website into maintenance</p><p className="mt-1 text-xs text-muted-foreground">Changes are recorded in the administrative audit log.</p></div><Switch aria-label="Maintenance mode for public site" checked={status?.enabled ?? false} disabled={!available || working} onCheckedChange={enabled => { if (status) setTarget({enabled, revision:status.revision}); }} /></div>
      {available && status?.enabled && <div className="mt-3 flex gap-2 text-sm text-amber-600 dark:text-amber-400"><AlertTriangle className="h-4 w-4 shrink-0" /> Public access is paused. On admin.zertainity.in, use the switch to restore the site.</div>}
      <p className="mt-3 text-xs text-muted-foreground">{status ? `Last changed: ${new Date(status.updated_at).toLocaleString()} · Revision ${status.revision}` : "No confirmed status yet. Refresh to retry."}</p>
      <AlertDialog open={target !== null} onOpenChange={open => { if (!open && !change.isPending) setTarget(null); }}>
        <AlertDialogContent>
          <AlertDialogHeader><AlertDialogTitle>{target?.enabled ? "Enable maintenance mode?" : "Restore public access?"}</AlertDialogTitle><AlertDialogDescription>{target?.enabled ? "Every public app route will display a maintenance notice. Open tabs will update at their next check, usually within one minute. Students with unsaved work may be interrupted. The separate admin domain remains available." : "The public website will return to normal at the next status check. This change is recorded in the audit log."}</AlertDialogDescription></AlertDialogHeader>
          <AlertDialogFooter><AlertDialogCancel disabled={change.isPending}>Cancel</AlertDialogCancel><AlertDialogAction disabled={!available || working || target === null} onClick={event => {event.preventDefault();if(target!==null)change.mutate(target);}}>{change.isPending ? "Saving…" : target?.enabled ? "Enable maintenance" : "Restore public site"}</AlertDialogAction></AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </Card>
  );
}
