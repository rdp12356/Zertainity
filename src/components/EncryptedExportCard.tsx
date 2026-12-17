import { useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { encryptExport, decryptExport } from "@/lib/encryptedExport";

function download(text: string, name: string) {
  const url=URL.createObjectURL(new Blob([text],{type:"application/json"}));
  const anchor=document.createElement("a");
  anchor.href=url;anchor.download=name;anchor.click();
  window.setTimeout(()=>URL.revokeObjectURL(url),1000);
}
export function EncryptedExportCard({loadData}:{loadData:()=>Promise<unknown>}) {
  const [pass,setPass]=useState("");
  const [confirm,setConfirm]=useState("");
  const [file,setFile]=useState<File|null>(null);
  const [busy,setBusy]=useState(false);
  const [message,setMessage]=useState("");
  const fileInput=useRef<HTMLInputElement>(null);
  async function run(mode:"encrypt"|"decrypt") {
    if(busy || pass.length<16 || (mode==="encrypt" && pass!==confirm))return;
    setBusy(true);setMessage("");
    try {
      if(mode==="encrypt") {
        const encrypted=await encryptExport(await loadData(),pass);
        download(encrypted,"zertainity-encrypted-export.json");
        setMessage("Encrypted export downloaded. Keep your passphrase safe.");
      } else {
        if(!file || file.size>17*1024*1024)throw new Error("Invalid file");
        const value=await decryptExport(await file.text(),pass);
        download(JSON.stringify(value,null,2),"zertainity-decrypted-export.json");
        setMessage("Decrypted JSON downloaded. It is no longer encrypted.");
      }
    } catch { setMessage("Operation failed. Check the passphrase, file and browser support."); }
    finally {setBusy(false);setPass("");setConfirm("");setFile(null);if(fileInput.current)fileInput.current.value="";}
  }
  return <Card className="border-border/40">
    <CardHeader><CardTitle>Encrypted personal data export</CardTitle>
      <CardDescription>Protect your downloaded data with AES-256-GCM. Your separate passphrase stays in your browser and cannot be recovered by Zertainity. Existing server data is not encrypted by this feature.</CardDescription></CardHeader>
    <CardContent className="space-y-3">
      <Label htmlFor="export-passphrase">Export passphrase (at least 16 characters)</Label>
      <Input id="export-passphrase" type="password" autoComplete="new-password" maxLength={1024} value={pass} onChange={e=>setPass(e.target.value)} disabled={busy}/>
      <Label htmlFor="export-confirm">Confirm passphrase for new export</Label>
      <Input id="export-confirm" type="password" autoComplete="new-password" maxLength={1024} value={confirm} onChange={e=>setConfirm(e.target.value)} disabled={busy}/>
      <Button disabled={busy||pass.length<16||pass!==confirm} onClick={()=>void run("encrypt")}>Download encrypted export</Button>
      <Label htmlFor="encrypted-file">Or open a previously encrypted export</Label>
      <Input id="encrypted-file" ref={fileInput} type="file" accept=".json,application/json" disabled={busy} onChange={e=>setFile(e.target.files?.[0]??null)}/>
      <Button variant="outline" disabled={busy||pass.length<16||!file} onClick={()=>void run("decrypt")}>Decrypt and download JSON</Button>
      <p role="status" className="text-sm text-muted-foreground">{message}</p>
    </CardContent>
  </Card>;
}
