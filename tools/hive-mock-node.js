// fake Hive node: accounts with real secp256k1 keys, plus /sign so the fake Keychain can sign like the real one
const http=require('http'),c=require('crypto');
const B58='123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz';
const b58=b=>{let n=BigInt('0x'+b.toString('hex')),s='';while(n>0n){s=B58[Number(n%58n)]+s;n/=58n;}for(const x of b){if(x)break;s='1'+s;}return s;};
const keys={};
for(const u of ['honeycomb-app','alice','bob','carol','mallory']){const {privateKey,publicKey}=c.generateKeyPairSync('ec',{namedCurve:'secp256k1'});const j=publicKey.export({format:'jwk'});const x=Buffer.from(j.x,'base64url'),y=Buffer.from(j.y,'base64url');const comp=Buffer.concat([Buffer.from([y[31]&1?3:2]),x]);keys[u]={priv:privateKey,pub:'STM'+b58(Buffer.concat([comp,c.createHash('ripemd160').update(comp).digest().slice(0,4)]))};}
http.createServer((q,r)=>{let b='';q.on('data',d=>b+=d);q.on('end',()=>{r.setHeader('Access-Control-Allow-Origin','*');r.setHeader('Access-Control-Allow-Headers','*');r.setHeader('Content-Type','application/json');
 if(q.method==='OPTIONS')return r.end();
 if(q.url.startsWith('/sign')){const {user,msg}=JSON.parse(b);const k=keys[user];if(!k)return r.end('{"error":"no"}');const sig=c.sign('sha256',Buffer.from(msg),{key:k.priv,dsaEncoding:'ieee-p1363'});return r.end(JSON.stringify({result:'1f'+sig.toString('hex')}));}
 const j=JSON.parse(b||'{}');let res=[];
 if(j.method==='condenser_api.get_accounts')res=j.params[0].filter(u=>keys[u]).map(u=>({name:u,posting:{key_auths:[[keys[u].pub,1]]},active:{key_auths:[[keys[u].pub,1]]}}));
 r.end(JSON.stringify({jsonrpc:'2.0',id:1,result:res}));});}).listen(4998);
