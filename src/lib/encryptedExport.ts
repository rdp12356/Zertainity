// Versioned, password-protected local exports. No passphrase or key leaves the browser.
// This protects the downloaded file; it does not encrypt existing database rows.
const MAX_BYTES = 8 * 1024 * 1024;
const ITERATIONS = 600000;
const aad = new TextEncoder().encode("zertainity-export:v1:AES-256-GCM:PBKDF2-SHA256:600000");
const hex = (bytes: Uint8Array) => Array.from(bytes, b => b.toString(16).padStart(2,"0")).join("");
function unhex(value: unknown, expected?: number): Uint8Array<ArrayBuffer> {
  if (typeof value !== "string" || value.length % 2 !== 0 || value.length > (MAX_BYTES + 16) * 2 ||
      (expected !== undefined && value.length !== expected * 2) || !/^[a-f0-9]+$/.test(value)) throw new Error("Invalid encrypted export");
  const bytes = new Uint8Array(value.length / 2);
  for (let i=0;i<bytes.length;i++) bytes[i]=parseInt(value.slice(i*2,i*2+2),16);
  return bytes;
}
async function derive(passphrase: string, salt: Uint8Array<ArrayBuffer>) {
  if (passphrase.length < 16 || passphrase.length > 1024) throw new Error("Use a passphrase of 16–1024 characters");
  const raw = new TextEncoder().encode(passphrase);
  try {
    const material = await crypto.subtle.importKey("raw", raw, "PBKDF2", false, ["deriveKey"]);
    return await crypto.subtle.deriveKey({name:"PBKDF2",hash:"SHA-256",salt,iterations:ITERATIONS}, material,
      {name:"AES-GCM",length:256}, false, ["encrypt","decrypt"]);
  } finally { raw.fill(0); }
}
export async function encryptExport(value: unknown, passphrase: string): Promise<string> {
  const plaintext = new TextEncoder().encode(JSON.stringify(value));
  if (plaintext.length > MAX_BYTES) throw new Error("Export too large");
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const iv = crypto.getRandomValues(new Uint8Array(12));
  try {
    const key = await derive(passphrase,salt);
    const ciphertext = await crypto.subtle.encrypt({name:"AES-GCM",iv,additionalData:aad,tagLength:128},key,plaintext);
    return JSON.stringify({version:1,algorithm:"AES-256-GCM",kdf:"PBKDF2-SHA256",iterations:ITERATIONS,salt:hex(salt),iv:hex(iv),ciphertext:hex(new Uint8Array(ciphertext))});
  } finally { plaintext.fill(0); }
}
export async function decryptExport(serialized: string, passphrase: string): Promise<unknown> {
  if (serialized.length > (MAX_BYTES+16)*2+2048) throw new Error("Encrypted export too large");
  const e=JSON.parse(serialized);
  if (!e || e.version!==1 || e.algorithm!=="AES-256-GCM" || e.kdf!=="PBKDF2-SHA256" || e.iterations!==ITERATIONS) throw new Error("Unsupported encrypted export");
  const salt=unhex(e.salt,16),iv=unhex(e.iv,12),ciphertext=unhex(e.ciphertext);
  if (ciphertext.length<16) throw new Error("Invalid encrypted export");
  const key=await derive(passphrase,salt);
  const plain=new Uint8Array(await crypto.subtle.decrypt({name:"AES-GCM",iv,additionalData:aad,tagLength:128},key,ciphertext));
  try { return JSON.parse(new TextDecoder("utf-8",{fatal:true}).decode(plain)); } finally { plain.fill(0); }
}
