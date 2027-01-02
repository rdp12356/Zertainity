import test from 'node:test';
import assert from 'node:assert/strict';
import {runWorkosPreflight} from './workos-preflight.mjs';
const client='client_01MASPQZ98FNZNXQ5S989QH13M',issuer='https://api.workos.com/user_management/'+client,jwks='https://api.workos.com/sso/jwks/'+client;
const key={kid:'synthetic',kty:'RSA',alg:'RS256',use:'sig',n:Buffer.alloc(256,1).toString('base64url'),e:'AQAB'};
const success=[{issuer,jwks_uri:jwks},{keys:[key]},400];
function fixture(values=success){
  const calls=[];
  const fetcher=async(url,opt)=>{
    const index=calls.length;calls.push(url);
    assert.equal(url,[issuer+'/.well-known/openid-configuration',jwks,'https://api.workos.com/user_management/authenticate'][index]);
    assert.equal(opt.redirect,'manual');assert.ok(opt.signal instanceof AbortSignal);
    if(index===2){const b=JSON.parse(opt.body);assert.equal(b.client_id,client);assert.match(b.code,/^zertainity-invalid-probe-[a-f0-9]{48}$/);assert.match(b.code_verifier,/^[A-Za-z0-9_-]{43}$/);assert.deepEqual(Object.keys(b).sort(),['client_id','code','code_verifier','grant_type']);}
    const value=values[index];
    if(value instanceof Error)throw value;
    if(value instanceof Response)return value;
    if(typeof value==='number')return new Response('untrusted diagnostic secret',{status:value});
    return Response.json(value);
  };
  return {fetcher,calls};
}
test('keyless fixed-endpoint preflight requires exact discovery and rejection of one fake code',async()=>{
  const f=fixture();const result=await runWorkosPreflight({confirm:client,fetcher:f.fetcher});
  assert.equal(result.passed,true);assert.equal(f.calls.length,3);assert.ok(!JSON.stringify(result).includes('diagnostic secret'));
});
test('wrong staging confirmation does not issue network requests',async()=>{
  const f=fixture();await assert.rejects(runWorkosPreflight({confirm:'production',fetcher:f.fetcher}));assert.equal(f.calls.length,0);
});
test('foreign metadata never changes the independently pinned JWKS endpoint',async()=>{
  const f=fixture([{issuer:'https://example.invalid',jwks_uri:'https://example.invalid/keys'},success[1],400]);
  const r=await runWorkosPreflight({confirm:client,fetcher:f.fetcher});assert.equal(r.passed,false);assert.equal(r.flags.issuerMatches,false);assert.equal(r.flags.jwksMatches,false);assert.equal(f.calls[1],jwks);
});
test('duplicate, private, short or unusable signing keys do not pass',async()=>{
  for(const keys of [[key,key],[{...key,d:'private'}],[{...key,n:'AQ'}],[{...key,alg:'HS256'}],[]]){
    const f=fixture([success[0],{keys},400]);const r=await runWorkosPreflight({confirm:client,fetcher:f.fetcher});assert.equal(r.flags.signingKeyAvailable,false);assert.equal(r.passed,false);
  }
});
test('redirects, 403, throttling, 2xx and server errors are not valid code rejection',async()=>{
  for(const status of [200,302,403,429,500]){
    const f=fixture([success[0],success[1],status]);const r=await runWorkosPreflight({confirm:client,fetcher:f.fetcher});
    assert.equal(r.flags.invalidCodeRejected,false);assert.equal(r.passed,false);assert.equal(f.calls.length,3);
  }
});
test('network failure is classified without raw messages and other probes still run',async()=>{
  const f=fixture([new TypeError('sensitive value'),success[1],400]);const r=await runWorkosPreflight({confirm:client,fetcher:f.fetcher});
  assert.deepEqual(r.diagnostics.discovery,{failure:'network-or-runtime'});assert.equal(r.passed,false);assert.equal(f.calls.length,3);assert.ok(!JSON.stringify(r).includes('sensitive value'));
});
test('oversized or wrong content type metadata fails closed',async()=>{
  for(const response of [Response.json({issuer,jwks_uri:jwks,extra:'x'.repeat(65_536)}),new Response(JSON.stringify(success[0]))]){
    const f=fixture([response,success[1],400]);const r=await runWorkosPreflight({confirm:client,fetcher:f.fetcher});assert.equal(r.passed,false);assert.equal(r.flags.discoveryReachable,false);
  }
});
