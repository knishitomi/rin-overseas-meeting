import {createServer} from 'node:http';
import {timingSafeEqual} from 'node:crypto';
const origins=new Set((process.env.RIN_ORIGINS||'https://rin-overseas-meeting.onrender.com').split(',').map(s=>s.trim()).filter(Boolean));
const secret=process.env.RIN_ACCESS_TOKEN||'', key=process.env.AZURE_TRANSLATOR_KEY||'', region=process.env.AZURE_TRANSLATOR_REGION||'';
const port=Number(process.env.PORT||10000), upstream='https://api.cognitive.microsofttranslator.com/translate?api-version=3.0&from=en&to=ja&textType=plain';
const ops=[];let reserved=0, day=Math.floor(Date.now()/86400000), sent=0;
function same(a,b){const x=Buffer.from(a),y=Buffer.from(b);return x.length===y.length&&timingSafeEqual(x,y);}
function answer(res,code,body){res.writeHead(code,{'Content-Type':'application/json; charset=utf-8','Cache-Control':'no-store','X-Content-Type-Options':'nosniff'});res.end(JSON.stringify(body));}
async function parse(req){
 const parts=[];let bytes=0;
 const len=Number(req.headers['content-length']||0);if(len>16000)throw Object.assign(Error(),{status:413});
 for await(const c of req){bytes+=c.length;if(bytes>16000)throw Object.assign(Error(),{status:413});parts.push(c);}
 return JSON.parse(Buffer.concat(parts).toString('utf8'));
}
export function makeServer(translate=async(items)=>{
 const res=await fetch(upstream,{method:'POST',headers:{'Content-Type':'application/json','Ocp-Apim-Subscription-Key':key,...(region?{'Ocp-Apim-Subscription-Region':region}:{})},body:JSON.stringify(items.map(x=>({Text:x.text}))),signal:AbortSignal.timeout(15000),redirect:'error'});
 if(!res.ok)throw Object.assign(Error(),{status:res.status===429?429:502});
 return (await res.json()).map(x=>x?.translations?.[0]?.text);
},configured=secret.length>=24&&!!key){
 return createServer({requestTimeout:18000,headersTimeout:8000},async(req,res)=>{
  const origin=req.headers.origin||'';
  if(req.url==='/health'&&req.method==='GET')return answer(res,200,{state:configured?'configured':'not_configured'});
  if(req.url!=='/translate')return answer(res,404,{error:'not_found'});
  if(!origins.has(origin))return answer(res,403,{error:'origin'});
  res.setHeader('Access-Control-Allow-Origin',origin);res.setHeader('Vary','Origin');
  if(req.method==='OPTIONS'){res.setHeader('Access-Control-Allow-Methods','POST, OPTIONS');res.setHeader('Access-Control-Allow-Headers','Content-Type, Authorization');res.writeHead(204,{'Cache-Control':'no-store'});return res.end();}
  if(req.method!=='POST')return answer(res,405,{error:'method'});
  if(!configured)return answer(res,503,{error:'unconfigured'});
  if(!same(String(req.headers.authorization||''),'Bearer '+secret))return answer(res,401,{error:'unauthorized'});
  if(!String(req.headers['content-type']||'').toLowerCase().startsWith('application/json'))return answer(res,415,{error:'type'});
  let body;try{body=await parse(req);}catch(e){return answer(res,e.status||400,{error:'body'});}
  const a=body?.items;
  if(!Array.isArray(a)||!a.length||a.length>3||a.some(x=>!x||typeof x.id!=='string'||!/^[A-Za-z0-9_-]{1,100}$/.test(x.id)||typeof x.text!=='string'||!x.text.trim()||x.text.length>700)||new Set(a.map(x=>x.id)).size!==a.length)return answer(res,400,{error:'input'});
  const size=a.reduce((sum,x)=>sum+x.text.length,0);
  const now=Date.now(),thisDay=Math.floor(now/86400000);if(thisDay!==day){day=thisDay;sent=0;}
  while(ops.length&&ops[0]<now-60000)ops.shift();
  if(reserved||ops.length>=20||sent+size>120000)return answer(res,429,{error:'limit'});
  ops.push(now);sent+=size;reserved=1;
  try{
   const rows=await translate(a);
   if(!Array.isArray(rows)||rows.length!==a.length||rows.some(x=>typeof x!=='string'||!x.trim()||x.length>4200))return answer(res,502,{error:'invalid_upstream'});
   return answer(res,200,{items:a.map((x,i)=>({id:x.id,ja:rows[i]}))});
  }catch(e){return answer(res,e.status===429?429:502,{error:'translation_unavailable'});}
  finally{reserved=0;}
 });
}
if(process.argv[1]&&new URL(import.meta.url).pathname===process.argv[1])makeServer().listen(port,'0.0.0.0');
