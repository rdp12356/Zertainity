import { useCallback, useEffect, useRef, useState } from "react";
import { Monitor, Smartphone, RefreshCw } from "lucide-react";
import { supabase } from "@/integrations/supabase/client";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";

type Device = { current_session: boolean; browser: string; platform: string; signed_in: string; last_refresh: string };
const format = (value: string) => new Date(value).toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" });

export function DeviceSessions() {
  const [devices, setDevices] = useState<Device[]>([]);
  const [busy, setBusy] = useState(true);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const request = useRef<AbortController | null>(null);
  const refresh = useCallback(async () => {
    request.current?.abort();
    const controller = new AbortController();
    request.current = controller;
    const timer = window.setTimeout(() => controller.abort(), 10000);
    try {
      // This new no-argument RPC is not in the generated schema snapshot yet.
      const result = await supabase.rpc("my_device_sessions" as never).abortSignal(controller.signal);
      if (request.current !== controller) return;
      const rows: unknown = result.data;
      if (result.error || !Array.isArray(rows) || !rows[0]?.current_session) throw new Error();
      setDevices(rows);
    } catch {
      if (request.current === controller) {
        setDevices([]);
        setError("Unable to confirm your sessions. Try refreshing or sign in again.");
      }
    } finally {
      window.clearTimeout(timer);
      if (request.current === controller) setBusy(false);
    }
  }, []);
  useEffect(() => {
    let active = true;
    queueMicrotask(() => { if (active) void refresh(); });
    return () => { active = false; request.current?.abort(); request.current = null; };
  }, [refresh]);

  async function revokeOthers() {
    if (busy || !window.confirm("Sign out all other sessions? This browser session will stay signed in.")) return;
    setBusy(true);
    setNotice("");
    setError("");
    try {
      const { error } = await supabase.auth.signOut({ scope: "others" });
      if (error) throw error;
      setNotice("Other sessions signed out. Existing access tokens may work until they expire.");
      await refresh();
    } catch {
      setError("Could not sign out other sessions. Refresh and try again.");
      setBusy(false);
    }
  }
  return <Card className="border-border/40">
    <CardHeader>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <CardTitle className="flex items-center gap-2 text-lg"><Monitor className="h-5 w-5" />Signed-in devices</CardTitle>
        <Button size="sm" variant="outline" disabled={busy} onClick={() => { setNotice(""); setBusy(true); setError(""); void refresh(); }}>
          <RefreshCw className={busy ? "mr-2 h-4 w-4 animate-spin" : "mr-2 h-4 w-4"} />Refresh
        </Button>
      </div>
      <CardDescription>Each sign-in creates a session. Device names are approximate. Refresh times may reflect background activity.</CardDescription>
    </CardHeader>
    <CardContent className="space-y-4">
      {busy && <p role="status" className="text-sm text-muted-foreground">Checking sessions…</p>}
      {notice && <p role="status" className="text-sm">{notice}</p>}
      {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
      <ul className="divide-y divide-border/60">
        {devices.slice(0, 50).map((device, i) => {
          const Icon = ["Android", "iOS", "iPadOS"].includes(device.platform) ? Smartphone : Monitor;
          return <li key={device.signed_in + i} className="flex items-start gap-3 py-4">
            <Icon className="mt-1 h-5 w-5 shrink-0 text-muted-foreground" aria-hidden="true" />
            <div className="min-w-0 space-y-1">
              <div className="flex flex-wrap items-center gap-2 text-sm font-semibold">
                {device.browser} on {device.platform}
                {device.current_session && <Badge variant="secondary">This session</Badge>}
              </div>
              <p className="text-xs text-muted-foreground">Signed in {format(device.signed_in)}</p>
              <p className="text-xs text-muted-foreground">Last refreshed {format(device.last_refresh)}</p>
            </div>
          </li>;
        })}
      </ul>
      {devices.length > 50 && <p className="text-xs">Showing 50 sessions. Signing out others applies to all other sessions.</p>}
      {devices.length === 1 && !busy && <p className="text-sm text-muted-foreground">No other sessions found.</p>}
      <Button variant="outline" disabled={busy || devices.length < 2} onClick={() => void revokeOthers()}>Sign out of other sessions</Button>
    </CardContent>
  </Card>;
}
