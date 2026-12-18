import { useCallback, useEffect, useRef, useState } from "react";
import type { User } from "@supabase/supabase-js";
import { Activity, ArrowUpRight, Building2, ClipboardList, Database, RefreshCw, School, ShieldCheck, Users, Briefcase, Share2, Shield, Settings, AlertCircle, Clock, Lock, Download } from "lucide-react";
import { MaintenanceControl } from "@/components/studio/MaintenanceControl";
import { Card } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { supabase } from "@/integrations/supabase/client";
import type { StudioSection } from "@/lib/studioRoutes";

const metrics = [
  { table:"user_profiles", label:"User profiles", tab:"users", icon:Users },
  { table:"career_history", label:"Saved assessments", tab:"assessments", icon:ClipboardList },
  { table:"careers", label:"Career catalog", tab:"careers", icon:Briefcase },
  { table:"colleges", label:"Colleges", tab:"colleges", icon:Building2 },
  { table:"schools", label:"Schools", tab:"schools", icon:School },
  { table:"shared_results", label:"Shared results", tab:"shared", icon:Share2 },
  { table:"suspended_users", label:"Suspended accounts", tab:"users", icon:Shield },
  { table:"audit_log", label:"Audit records", tab:"logs", icon:Lock },
] as const;
type MetricTable = typeof metrics[number]["table"];
type Snapshot = Partial<Record<MetricTable, number | null>>;
type EventRow = { id:string; action:string; created_at:string };

export function StudioOverview({ user,isOwner,openTab,onSettings }: {user:User;isOwner:boolean;openTab:(t:StudioSection)=>void;onSettings:()=>void}) {
  const [snapshot,setSnapshot]=useState<Snapshot>({});
  const [events,setEvents]=useState<EventRow[]|null>(null);
  const [audit,setAudit]=useState<EventRow[]|null>(null);
  const [checked,setChecked]=useState<Date|null>(null);
  const [loading,setLoading]=useState(true);
  const request=useRef(0);
  const refresh=useCallback(async()=>{
    const id=++request.current;setLoading(true);
    const counts=await Promise.all(metrics.map(async metric=>{
      try { const {count,error}=await supabase.from(metric.table).select("*",{head:true,count:"estimated"});return [metric.table,error?null:count] as const; }
      catch {return [metric.table,null] as const;}
    }));
    const [activity,log]=await Promise.allSettled([
      supabase.from("user_activity_log").select("id,action,created_at").order("created_at",{ascending:false}).limit(6),
      supabase.from("audit_log").select("id,action,created_at").order("created_at",{ascending:false}).limit(6)
    ]);
    if(id!==request.current)return;
    setSnapshot(Object.fromEntries(counts));
    setEvents(activity.status==="fulfilled"&&!activity.value.error?activity.value.data:null);
    setAudit(log.status==="fulfilled"&&!log.value.error?log.value.data:null);
    setChecked(new Date());setLoading(false);
  },[]);
  useEffect(()=>{const timer=window.setTimeout(()=>{void refresh();},0);return()=>{window.clearTimeout(timer);++request.current;}},[refresh]);
  const reachable=metrics.filter(m=>typeof snapshot[m.table]==="number").length+Number(events!==null)+Number(audit!==null);
  const sources=metrics.length+2;
  const quick=[
    {title:"Manage users",description:"Directory, invitations, suspensions and roles",icon:Users,tab:"users"},
    {title:"Manage career catalog",description:"Review and maintain guidance data",icon:Briefcase,tab:"careers"},
    {title:"Review activity & audit",description:"Inspect account and administrative actions",icon:Activity,tab:"logs"},
    {title:"Data exports",description:"Export loaded records for internal reporting",icon:Download,tab:"export"}
  ] as const;
  return <div className="space-y-6">
    <section className="rounded-3xl border border-border/60 bg-card p-5 sm:p-7 shadow-sm">
      <div className="flex flex-wrap items-start justify-between gap-4"><div><p className="text-xs font-semibold text-primary">Operations overview</p><h1 className="mt-1 text-2xl font-bold tracking-tight sm:text-3xl">Zertainity Studio</h1><p className="mt-2 max-w-lg text-sm text-muted-foreground">Monitor platform records and manage student-facing services.</p></div><Button variant="outline" onClick={()=>void refresh()} disabled={loading}><RefreshCw className={`mr-2 h-4 w-4 ${loading?"animate-spin":""}`}/>Refresh snapshot</Button></div>
      <div className="mt-6 grid gap-3 sm:grid-cols-3">
        <div className="rounded-2xl border border-border/50 bg-muted/30 p-4"><ShieldCheck className="mb-2 h-5 w-5 text-primary"/><p className="text-xs text-muted-foreground">Session access</p><p className="font-semibold">{isOwner?"Owner":"Administrator"}</p><p className="mt-1 break-all text-xs text-muted-foreground">{user.email}</p></div>
        <div className="rounded-2xl border border-border/50 bg-muted/30 p-4"><Database className="mb-2 h-5 w-5 text-primary"/><p className="text-xs text-muted-foreground">Dashboard data queries</p><p className="font-semibold">{loading?"Checking…":reachable===sources?"All responding":reachable===0?"Unavailable":"Partial response"}</p><p className="mt-1 text-xs text-muted-foreground">{checked?`${reachable}/${sources} sources responded`:"Waiting for snapshot"}</p></div>
        <div className="rounded-2xl border border-border/50 bg-muted/30 p-4"><Clock className="mb-2 h-5 w-5 text-primary"/><p className="text-xs text-muted-foreground">Last checked</p><p className="font-semibold">{checked?checked.toLocaleTimeString():"—"}</p><p className="mt-1 text-xs text-muted-foreground">Point-in-time, not uptime monitoring</p></div>
      </div>
    </section>
    <MaintenanceControl />
    {!loading&&reachable!==sources&&<div role="alert" className="flex gap-2 rounded-xl border border-amber-500/30 p-3 text-sm"><AlertCircle className="h-5 w-5 shrink-0 text-amber-500"/>Some sources could not be read. Refresh to retry; unavailable data is not counted as zero.</div>}
    <section aria-label="Platform metrics"><div className="mb-3 flex flex-wrap items-center justify-between gap-2"><h2 className="text-lg font-semibold">Platform records</h2><p className="text-xs text-muted-foreground">Estimates for larger tables · RLS-scoped</p></div><div className="grid grid-cols-2 gap-3 xl:grid-cols-4">
      {metrics.map(m=><button type="button" key={m.table} onClick={()=>openTab(m.tab)} className="group rounded-2xl border border-border/60 bg-card p-4 text-left shadow-sm transition hover:border-primary/40 focus-visible:ring-2 focus-visible:ring-primary"><div className="flex justify-between"><m.icon className="h-5 w-5 text-primary"/><ArrowUpRight className="h-4 w-4 text-muted-foreground group-hover:text-primary"/></div><p className="mt-4 text-2xl font-semibold tabular-nums">{snapshot[m.table]==null?"—":snapshot[m.table]?.toLocaleString("en-IN")}</p><p className="mt-1 text-xs font-medium text-muted-foreground">{m.label}</p></button>)}
    </div></section>
    <section className="grid gap-4 xl:grid-cols-2">{[{title:"Recent user activity",rows:events},{title:"Recent administrative audit",rows:audit}].map(({title,rows})=><Card key={title} className="rounded-2xl border-border/60 p-5"><div className="mb-4 flex items-center justify-between gap-2"><h2 className="font-semibold">{title}</h2><Button variant="ghost" size="sm" onClick={()=>openTab("logs")}>View logs <ArrowUpRight className="ml-1 h-4 w-4"/></Button></div>{rows===null?<p className="text-sm text-muted-foreground">{loading?"Loading…":"Unavailable"}</p>:rows.length===0?<p className="text-sm text-muted-foreground">No records found.</p>:<ul className="divide-y divide-border/60">{rows.map(row=><li key={row.id} className="flex flex-wrap justify-between gap-2 py-3 text-sm"><span className="font-medium break-all">{row.action.replace(/_/g," ")}</span><time dateTime={row.created_at} className="text-xs text-muted-foreground">{new Date(row.created_at).toLocaleString()}</time></li>)}</ul>}</Card>)}</section>
    <section><h2 className="mb-3 text-lg font-semibold">Quick actions</h2><div className="grid gap-3 sm:grid-cols-2">{quick.map(action=><button key={action.tab} onClick={()=>openTab(action.tab)} className="flex items-center gap-3 rounded-2xl border border-border/60 bg-card p-4 text-left hover:border-primary/40 focus-visible:ring-2 focus-visible:ring-primary"><action.icon className="h-5 w-5 shrink-0 text-primary"/><div className="flex-1"><p className="font-semibold">{action.title}</p><p className="text-xs text-muted-foreground">{action.description}</p></div><ArrowUpRight className="h-4 w-4"/></button>)}<button onClick={onSettings} className="flex items-center gap-3 rounded-2xl border border-border/60 bg-card p-4 text-left hover:border-primary/40 focus-visible:ring-2 focus-visible:ring-primary"><Settings className="h-5 w-5 text-primary"/><div className="flex-1"><p className="font-semibold">Account settings</p><p className="text-xs text-muted-foreground">Security, profile, preferences and data</p></div><ArrowUpRight className="h-4 w-4"/></button></div></section>
  </div>;
}
