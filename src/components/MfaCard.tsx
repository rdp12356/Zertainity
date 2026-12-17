import { useEffect, useState } from "react";
import { supabase } from "@/integrations/supabase/client";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";

export function MfaCard() {
  const [factors,setFactors]=useState<{id:string;friendly_name?:string}[]>([]);
  const [level,setLevel]=useState<string|null>(null);
  const [pending,setPending]=useState<{id:string;secret:string}|null>(null);
  const [factorId,setFactorId]=useState("");
  const [code,setCode]=useState("");
  const [busy,setBusy]=useState(true);
  const [message,setMessage]=useState("");
  async function refresh() {
    const [list,aal]=await Promise.all([supabase.auth.mfa.listFactors(),supabase.auth.mfa.getAuthenticatorAssuranceLevel()]);
    if(list.error||aal.error)throw new Error("Unable to verify MFA");
    setFactors(list.data.totp);setLevel(aal.data.currentLevel);
    setFactorId(list.data.totp[0]?.id??"");
  }
  useEffect(()=>{
    let active=true;
    void Promise.all([supabase.auth.mfa.listFactors(),supabase.auth.mfa.getAuthenticatorAssuranceLevel()]).then(([list,aal])=>{
      if(!active)return;
      if(list.error||aal.error)throw new Error("Unable to verify MFA");
      setFactors(list.data.totp);setLevel(aal.data.currentLevel);setFactorId(list.data.totp[0]?.id??"");
    }).catch(()=>{if(active)setMessage("Sign in to manage two-step verification.");}).finally(()=>{if(active)setBusy(false);});
    return()=>{active=false;};
  },[]);
  async function enroll() {
    setBusy(true);setMessage("");
    try {
      const {data,error}=await supabase.auth.mfa.enroll({factorType:"totp",friendlyName:"Zertainity authenticator"});
      if(error||!data)throw new Error("Enrollment failed");
      setPending({id:data.id,secret:data.totp.secret});setCode("");
    } catch {setMessage("Enrollment failed. Check existing authenticator factors or sign in again.");}
    finally {setBusy(false);}
  }
  async function verify() {
    const id=pending?.id||factorId;
    if(!id||!/^\d{6}$/.test(code))return;
    setBusy(true);setMessage("");
    try {
      const {error}=await supabase.auth.mfa.challengeAndVerify({factorId:id,code});
      if(error)throw new Error("Verification failed");
      setPending(null);await refresh();setMessage("Authenticator verified for this session.");
    } catch {setMessage("Verification failed. Check your code and try again.");}
    finally {setCode("");setBusy(false);}
  }
  async function cancel() {
    if(!pending)return;setBusy(true);
    try {const {error}=await supabase.auth.mfa.unenroll({factorId:pending.id});if(error)throw error;setPending(null);setCode("");}
    catch {setMessage("Could not cancel enrollment. Try again.");}
    finally {setBusy(false);}
  }
  return <Card className="border-border/40">
    <CardHeader><CardTitle>Authenticator app (MFA)</CardTitle><CardDescription>Free two-step verification. Use an authenticator app and keep your device secure.</CardDescription></CardHeader>
    <CardContent className="space-y-3">
      <p className="text-sm">Session: {level==="aal2"?"Two-step verified":level==="aal1"?"Password or OAuth only":"Not verified"}</p>
      {!pending && !factors.length && <Button disabled={busy||!level} onClick={()=>void enroll()}>Set up authenticator</Button>}
      {pending && <div className="space-y-2"><p className="text-sm">Add a time-based account in your authenticator app using this setup key. Do not share it.</p><code className="block break-all rounded bg-muted p-3" data-private="true" data-clarity-mask="true">{pending.secret}</code><Button variant="outline" disabled={busy} onClick={()=>void cancel()}>Cancel setup</Button></div>}
      {!pending&&factors.length>1&&<select aria-label="Authenticator" className="w-full rounded border bg-background p-2" value={factorId} onChange={e=>setFactorId(e.target.value)}>{factors.map(f=><option key={f.id} value={f.id}>{f.friendly_name||"Authenticator"}</option>)}</select>}
      {(pending||factors.length>0)&&<><Label htmlFor="mfa-code">Six-digit authenticator code</Label><Input id="mfa-code" type="text" inputMode="numeric" autoComplete="one-time-code" maxLength={6} value={code} onChange={e=>setCode(e.target.value.replace(/\D/g,""))} disabled={busy}/><Button disabled={busy||code.length!==6} onClick={()=>void verify()}>Verify authenticator</Button></>}
      <p role="status" className="text-sm text-muted-foreground">{message}</p>
    </CardContent>
  </Card>;
}
