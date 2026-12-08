// Read-only inventory: never execute source code or scripts from other branches.
const {execFileSync,spawnSync}=require("node:child_process");
const {mkdtempSync,writeFileSync,rmSync}=require("node:fs");
const {tmpdir}=require("node:os");
const {join}=require("node:path");
const git=(...args)=>execFileSync("git",args,{encoding:"utf8",maxBuffer:32*1024*1024}).trim();
const refs=git("for-each-ref","--format=%(refname)","refs/remotes/origin/").split("\n").filter(r=>r&&!r.endsWith("/HEAD"));
const audits=new Map();
let failed=0;
for(const ref of refs){
  const name=ref.replace("refs/remotes/origin/","");
  let lock,manifest,lockHash;
  try {lockHash=git("rev-parse",ref+":package-lock.json");lock=git("show",ref+":package-lock.json");manifest=git("show",ref+":package.json");} catch {console.log(JSON.stringify({branch:name,status:"no-npm-lockfile"}));continue;}
  if(!audits.has(lockHash)){
    const dir=mkdtempSync(join(tmpdir(),"zertainity-branch-audit-"));
    try {
      writeFileSync(join(dir,"package.json"),manifest);writeFileSync(join(dir,"package-lock.json"),lock);
      const result=spawnSync("npm",["audit","--package-lock-only","--ignore-scripts","--json","--registry=https://registry.npmjs.org/"],{cwd:dir,encoding:"utf8",timeout:90000,maxBuffer:16*1024*1024});
      let counts;
      try{counts=JSON.parse(result.stdout||"").metadata?.vulnerabilities;}catch{}
      audits.set(lockHash,counts||null);
    } finally {rmSync(dir,{recursive:true,force:true});}
  }
  const counts=audits.get(lockHash);
  if(!counts)failed++;
  const files=new Set(git("ls-tree","-r","--name-only",ref).split("\n"));
  const status=counts?((counts.critical||counts.high)?"high-or-critical":"no-high-or-critical"):"audit-unavailable";
  console.log(JSON.stringify({branch:name,status,counts,qualityWorkflow:files.has(".github/workflows/security-quality.yml"),headers:files.has("public/_headers")}));
}
console.log(JSON.stringify({branches:refs.length,uniqueLockfiles:audits.size,auditFailures:failed}));
if(failed||!refs.length)process.exitCode=1;
