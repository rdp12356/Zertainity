import {Client} from "pg";
import {randomBytes, pbkdf2Sync, createHash, createHmac} from "node:crypto";
import {pathToFileURL} from "node:url";

const host="db.ukkqhhwsshbathamszbi.supabase.co";
const endpoint="https://api.cloudflare.com/client/v4/accounts/1a52f7c8819e3860314a30a3a93a234b/hyperdrive/configs";
const roles=["gateway","settings"].map(key=>({
  name:"zertainity-auth-"+key+"-staging",user:"zertainity_auth_"+key
}));

// PostgreSQL SCRAM verifier keeps the generated plaintext out of SQL logs.
function verifier(password){
  const salt=randomBytes(16);
  const key=pbkdf2Sync(password,salt,4096,32,"sha256");
  const sign=label=>createHmac("sha256",key).update(label).digest();
  const stored=createHash("sha256").update(sign("Client Key")).digest("base64");
  return ["SCRAM-SHA-256", "4096:"+salt.toString("base64"),
    stored+":"+sign("Server Key").toString("base64")].join("$");
}

export async function provision(db,api,apply=false){
  const created=[], enabled=[];
  const configs=await api("GET","");
  if(!Array.isArray(configs)||configs.length>8||configs.some(c=>roles.some(r=>
    c.name===r.name||c.origin?.user===r.user)))throw Error("Check existing configs");
  const {rows}=await db.query(`SELECT rolname FROM pg_roles
    WHERE rolname=ANY($1) AND NOT (rolcanlogin OR rolsuper OR rolbypassrls OR
    rolcreatedb OR rolcreaterole OR rolinherit OR rolreplication)
    AND NOT EXISTS (SELECT FROM pg_auth_members WHERE member=pg_roles.oid)
    AND to_regnamespace('zertainity_auth_pilot') IS NOT NULL
    AND current_database()='postgres'`,[roles.map(r=>r.user)]);
  if(rows.length!==2||!roles.every(r=>rows.some(row=>row.rolname===r.user)))
    throw Error("Unexpected staging roles");
  if(!apply)return [];
  try{
    for(const {name,user} of roles){
      const password=randomBytes(36).toString("hex");
      const expires=new Date(Date.now()+86400000).toISOString();
      await db.query(`ALTER ROLE ${user} LOGIN CONNECTION LIMIT 5 PASSWORD '${verifier(password)}' VALID UNTIL '${expires}'`);
      enabled.push(user);
      const result=await api("POST","",{name,caching:{disabled:true},origin_connection_limit:5,
        origin:{scheme:"postgresql",host,port:5432,database:"postgres",user,password}});
      if(!/^[a-f0-9]{32}$/.test(result?.id)||result.name!==name)throw Error("Check config");
      created.push(result.id);
      if(result.caching?.disabled!==true||result.origin?.user!==user||result.origin?.host!==host)
        throw Error("Unexpected origin");
    }
    return created;
  }catch{
    const cleanup=await Promise.allSettled([
      ...enabled.map(user=>db.query(`ALTER ROLE ${user} NOLOGIN PASSWORD NULL`)),
      ...created.map(id=>api("DELETE","/"+id))
    ]);
    throw Error(cleanup.some(r=>r.status==="rejected")?"Cleanup incomplete":"Check remote state");
  }
}

async function main(){
  const {STAGING_DB_PASSWORD:password,CLOUDFLARE_API_TOKEN:token}=process.env;
  if(!password||!token||!["--check","--apply"].includes(process.argv[2]))throw Error();
  const db=new Client({host,port:5432,user:"postgres",database:"postgres",password,
    ssl:{rejectUnauthorized:true},connectionTimeoutMillis:8000});
  async function api(method,path,body){
    const response=await fetch(endpoint+path,{method,redirect:"error",signal:AbortSignal.timeout(30000),
      headers:{Authorization:"Bearer "+token,"Content-Type":"application/json"},body:JSON.stringify(body)});
    const data=await response.json();
    if(!response.ok||!data.success||data.result_info?.total_pages>1)throw Error();
    return data.result;
  }
  try{
    await db.connect();
    const lock=await db.query("SELECT pg_try_advisory_lock(87132025) AS acquired");
    if(!lock.rows[0]?.acquired)throw Error();
    const ids=await provision(db,api,process.argv[2]==="--apply");
    console.log(ids.length?"Gateway and settings config IDs "+ids.join(" "):"Preflight passed");
  }finally{await db.end();}
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href)
  main().catch(()=>{console.error("Provisioning failed. Inspect both staging roles and Hyperdrive configs before retrying.");process.exitCode=1;});
