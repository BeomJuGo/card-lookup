import {createHash} from 'node:crypto';
import {mkdtemp,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import chromium from '@sparticuz/chromium';
import puppeteer from 'puppeteer-core';
const origin='https://myshoppartner.shinhancard.com',login=origin+'/bfm/BFMFM002N/BFMFM00221R01.shc',search=origin+'/bfm/BFMFM502N/BFMFM50201R01.shc';
const until=1796812332411, digest='0c9299416c6aeef9af648aa5cf519b924c314cea201bdf33203e0f3548e15211';let used=false;
export default async function handler(req,res){
 res.setHeader('Cache-Control','private, no-store');
 const key=req.headers['x-check-once'];
 if(req.method!=='POST'||req.headers.origin!=='https://card-lookup-theta.vercel.app'||process.env.VERCEL_ENV!=='production'||Date.now()>until||typeof key!=='string'||createHash('sha256').update(key).digest('hex')!==digest)return res.status(404).end();
 const n=req.body?.bizNo;if(typeof n!=='string'||!/^\d{10}$/.test(n)||used)return res.status(400).end();used=true;
 const id=process.env.SHINHAN_MYSHOP_ID,pw=process.env.SHINHAN_MYSHOP_PASSWORD;
 if(!id||!pw)return res.status(200).json({stage:'missing_secret'});
 let b,dir,stage='browser-start',submitted=false;
 const out=(s,more={})=>res.status(200).json({stage:s,submitted,...more});
 try{
 dir=await mkdtemp(join(tmpdir(),'myshop-'));const exe=await chromium.executablePath();const env={HOME:dir,TMPDIR:tmpdir()};for(const k of ['PATH','LD_LIBRARY_PATH','FONTCONFIG_PATH','TZ','LANG'])if(process.env[k])env[k]=process.env[k];
 b=await puppeteer.launch({executablePath:exe,headless:true,args:['--no-sandbox','--disable-dev-shm-usage','--disable-gpu','--no-zygote'],userDataDir:dir,env,timeout:12000,dumpio:false});
 const pg=await b.newPage();pg.setDefaultTimeout(6500);await pg.setRequestInterception(true);pg.on('request',r=>{try{const u=new URL(r.url());const sh=u.protocol==='https:'&&(u.hostname==='shinhancard.com'||u.hostname.endsWith('.shinhancard.com'));const local=['data:','blob:','about:'].includes(u.protocol);void (sh||local?r.continue():r.abort()).catch(()=>{});}catch{void r.abort().catch(()=>{});}});
 stage='open-official-login';const r=await pg.goto(login,{waitUntil:'domcontentloaded',timeout:14000});if(!r?.ok())return out('official-login-http',{http:r?.status()});if(new URL(pg.url()).origin!==origin)return out('unexpected-origin');
 stage='official-login-form';await pg.waitForSelector('#inputId',{visible:true});await pg.waitForSelector('#pwd',{visible:true});if(await pg.$eval('#pwd',e=>e.disabled||e.readOnly)||await pg.$eval('#inputId',e=>e.disabled||e.readOnly))return out('interactive-input-required');
 await pg.type('#inputId',id);await pg.type('#pwd',pw);if(new URL(pg.url()).origin!==origin)return out('unexpected-origin');if(!await pg.evaluate(()=>Boolean(document.querySelector('#inputId')?.value&&document.querySelector('#pwd')?.value)))return out('interactive-input-required');
 stage='submit-official-login';submitted=true;await pg.click('#idPwdLogin');const changed=await pg.waitForFunction(before=>location.href!==before||!document.querySelector('#idPwdLogin')?.getClientRects().length,{timeout:9000},login).then(()=>true,()=>false);if(!changed)return out('login-not-confirmed');
 stage='open-official-lookup';await pg.goto(search,{waitUntil:'domcontentloaded',timeout:12000});if(new URL(pg.url()).origin!==origin)return out('unexpected-origin');
 const ih=await pg.waitForFunction(()=>Array.from(document.querySelectorAll('input')).find(e=>e.getClientRects().length&&!e.disabled&&!e.readOnly&&e.type!=='password'&&/사업자/.test([e.placeholder,e.title,e.getAttribute('aria-label'),...Array.from(e.labels||[],l=>l.innerText)].join(' '))),{timeout:6000}).catch(()=>null);if(!ih?.asElement())return out('lookup-form-not-confirmed');
 stage='official-lookup';await ih.asElement().type(n);const submit=await pg.evaluateHandle(()=>[...document.querySelectorAll('button,a,input[type=submit]')].find(e=>e.getClientRects().length&&!e.disabled&&/^(조회|조회하기|검색|검색하기)$/.test((e.innerText||e.value||'').trim())));if(!submit.asElement())return out('lookup-button-not-confirmed');
 const result=pg.waitForResponse(r=>new URL(r.url()).origin===origin&&new URL(r.url()).pathname.endsWith('/merchant-number.ajax'),{timeout:8000}).catch(()=>null);await submit.asElement().click();const rr=await result;if(!rr?.ok())return out('lookup-not-confirmed',{http:rr?.status()});const d=await rr.json();if(d.etkN!==n||!Array.isArray(d.records))return out('lookup-not-confirmed');return out('verified',{count:d.records.length});
 }catch{return out(stage+'-failed');}finally{if(b)await b.close().catch(()=>{});if(dir)await rm(dir,{recursive:true,force:true}).catch(()=>{});}
}

