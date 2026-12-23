'use strict';
// All shared records and pending edits live in one atomic IndexedDB state.
// A separate database preserves the old local-only archive.
const Shared=(()=>{
 const api=String(window.WINE_API||'').trim().replace(/\/$/,'');
 let state={base:[],queue:[],conflicts:[],revision:-1,token:null,expires:0,lastSync:0}, serial=Promise.resolve(), syncing=false, status='Nog niet gesynchroniseerd';
 const enabled=!!api;
 const allowed=()=>!enabled||!!state.token&&state.expires>Date.now();
 const keys=['name','type','year','grape','country','region','price','shop','purchased','notes','stock','barcode','rating','favorite','again','photo','aiInfo'];
 const id=()=>crypto.randomUUID();
 function exclusive(fn){const run=()=>navigator.locks?navigator.locks.request('wine-sync:'+api,fn):fn();const p=serial.then(run,run);serial=p.catch(()=>{});return p}
 async function load(){state=await getMeta('sharedState')||{base:[],queue:[],conflicts:[],revision:-1,token:null,expires:0,lastSync:0}}
 async function save(){await setMeta('sharedState',state)}
 function overlay(){
  const m=new Map(state.base.map(w=>[w.id,{...w}]));
  for(const op of state.queue){const w=m.get(op.id);
   if(op.kind==='create'&&!w)m.set(op.id,{...op.data,id:op.id,version:1,created:op.time,updated:op.time});
   else if(w&&op.kind==='patch')m.set(w.id,{...w,...op.changes,updated:op.time,version:w.version+1});
   else if(w&&op.kind==='delta')m.set(w.id,{...w,stock:Math.max(0,Math.min(99999,(w.stock??0)+op.delta)),updated:op.time,version:w.version+1});
   else if(w&&op.kind==='delete')m.delete(w.id);
  }return [...m.values()]
 }
 function blob(p){if(!p)return null;const a=Uint8Array.from(atob(p.data),c=>c.charCodeAt(0));return new Blob([a],{type:p.type})}
 async function wirePhoto(p){if(!p)return null;const bytes=new Uint8Array(await p.arrayBuffer());let s='';for(let i=0;i<bytes.length;i+=32768)s+=String.fromCharCode(...bytes.subarray(i,i+32768));return {type:p.type,data:btoa(s)}}
 // Visitors see the last downloaded server state, not unsent local edits.
 // Keep the entire queue in IndexedDB for the next authorised upload.
 function read(){return (allowed()?overlay():state.base).map(w=>({...w,photo:blob(w.photo),_wire:w}))}
 const equal=(a,b)=>JSON.stringify(a??null)===JSON.stringify(b??null);
 async function dataOf(w){const obj={};for(const k of keys)obj[k]=k==='photo'?await wirePhoto(w.photo):w[k]??(k==='barcode'?'':null);return obj}
 async function request(path,body,token,timeout=30000){
  const res=await fetch(api+path,{method:body===undefined?'GET':'POST',headers:{...(body===undefined?{}:{'Content-Type':'application/json'}),...(token?{Authorization:'Bearer '+token}:{})},body:body===undefined?undefined:JSON.stringify(body),cache:'no-store',signal:AbortSignal.timeout(timeout)});
  let payload;try{payload=await res.json()}catch{throw Error('Ongeldig antwoord van Hetzner.')}
  if(!res.ok){const e=Error(typeof payload.detail==='string'?payload.detail:'Serverfout '+res.status);e.code=res.status;throw e}return payload
 }
 function paint(){
  if(!enabled)return;
  $('accessMode').textContent=allowed()?'Beheer · offline bewerken mogelijk':'Alleen lezen';
  $('syncStatus').textContent=status+(state.queue.length?' · '+state.queue.length+' wachtend':'')+(state.conflicts.length?' · '+state.conflicts.length+' niet verwerkt':'');
  $('syncDetails').textContent=state.lastSync?'Laatste synchronisatie: '+new Date(state.lastSync).toLocaleString('nl-BE'):'Nog geen verbinding met de server.';
  $('loginForm').hidden=allowed();$('logout').hidden=!allowed();$('conflictBox').hidden=!state.conflicts.length;
  $('conflictList').replaceChildren(...state.conflicts.map(c=>e('li','',c.name+': '+c.message)));
  $('syncNow').disabled=syncing;
 }
 async function redraw(){paint();await refresh();if(viewing&&$('detail').open&&!$('editor').open){if(wines.some(w=>w.id===viewing))renderDetail();else $('detail').close()}}
 async function enqueue(make){
  await exclusive(async()=>{await load();if(!allowed())throw Error('Voer eerst de beheerderscode in.');const ops=await make();if(!Array.isArray(ops))throw Error('Ongeldige mutatie.');for(const op of ops)state.queue.push({...op,opId:id(),time:Date.now()});await save()});
  paint();void sync()
 }
 async function createMany(list){await enqueue(async()=>{const existing=new Set(overlay().map(w=>w.id));const ops=[];for(const w of list){if(existing.has(w.id))continue;existing.add(w.id);ops.push({kind:'create',id:w.id,data:await dataOf(w)})}return ops})}
 async function write(w,original){if(!original){await createMany([w]);return}await enqueue(async()=>{const current=overlay().find(x=>x.id===w.id);if(!current)throw Error('Deze wijn bestaat niet meer.');const expected={},changes={};for(const k of keys){
  if(k==='photo'&&w.photo===original.photo)continue;
  const before=original._wire?.[k]??null;
  const after=k==='photo'?await wirePhoto(w.photo):w[k]??(k==='barcode'?'':null);
  if(!equal(before,after)){expected[k]=before;changes[k]=after}
 }return Object.keys(changes).length?[{kind:'patch',id:w.id,expected,changes}]:[]})}
 async function delta(wid,d){await enqueue(async()=>{const w=overlay().find(x=>x.id===wid);if(!w)throw Error('Wijn niet gevonden.');const n=(w.stock??0)+d;if(n<0||n>99999)throw Error('Voorraad buiten bereik.');return [{kind:'delta',id:wid,delta:d}]})}
 async function remove(w){await enqueue(async()=>[{kind:'delete',id:w.id,version:w._wire.version}])}
 async function sync(){
  if(!enabled||!db||syncing)return;syncing=true;paint();
  try{await exclusive(async()=>{await load();status='Synchroniseren…';paint();
   const finished=[], rejects=[];
   if(allowed()&&!state.queue.length){try{await request('/session',undefined,state.token)}catch(err){if(err.code===401){state.token=null;state.expires=0;await save()}else throw err}}
   if(allowed())for(const op of state.queue){
    try{const res=await request('/operations',op,state.token);finished.push(op.opId);if(!res.accepted)rejects.push({op,name:overlay().find(w=>w.id===op.id)?.name||op.data?.name||op.id,message:res.message})}
    catch(err){if(err.code===401){state.token=null;state.expires=0;await save();break}if(err.code===400||err.code===409||err.code===422){finished.push(op.opId);rejects.push({op,name:op.data?.name||op.id,message:err.message});continue}throw err}
   }
   // Read access is public, even if a previous admin session expired.
   // Always download the server snapshot; only successful/rejected uploads
   // are removed from the queue after the snapshot is safely stored.
   const snap=await request('/wines?since='+state.revision);
   if(snap.wines){
    const old=new Map(state.base.map(w=>[w.id,w])), next=[];
    for(const w of snap.wines){
     const prev=old.get(w.id);
     const photo=!w.photoRef?null:prev?.photoRef===w.photoRef&&prev.photo?prev.photo:await request('/photos/'+encodeURIComponent(w.id)+'/'+encodeURIComponent(w.photoRef));
     next.push({...w,photo})
    }
    state.base=next;
   }
   state.revision=snap.revision;state.queue=state.queue.filter(op=>!finished.includes(op.opId));state.conflicts.push(...rejects);state.lastSync=Date.now();await save();
   status=state.queue.length&&!allowed()?'Wijngegevens bijgewerkt · log in om wijzigingen te versturen':state.conflicts.length?'Controleer geweigerde wijzigingen':'Gesynchroniseerd';
  });await redraw()}catch(err){status='Niet gesynchroniseerd: '+err.message;await redraw()}finally{syncing=false;paint()}
 }
 async function aiLookup(fields,photo){
  if(!navigator.onLine)throw Error('AI werkt alleen met internet. Je kunt de wijn wel offline bewerken.');
  const token=await exclusive(async()=>{await load();if(!enabled||!allowed())throw Error('Voer eerst de beheerderscode in.');return state.token});
  try{return await request('/ai/lookup',{fields,photo:await wirePhoto(photo)},token,120000)}
  catch(err){
   if(err.code===401)throw Error('Voer de beheerderscode opnieuw in voordat je AI gebruikt.');
   if(err.code===404)throw Error('De AI-update is nog niet geïnstalleerd op Hetzner.');
   if(err.name==='TimeoutError'||err.name==='AbortError')throw Error('AI reageert niet op tijd. Probeer het later opnieuw.');
   if(err instanceof TypeError)throw Error('Geen verbinding met Hetzner.');
   throw err;
  }
 }
 async function login(password){await exclusive(async()=>{await load();const res=await request('/login',{password});state.token=res.token;state.expires=res.expires;await save()});await redraw();void sync()}
 async function logout(){await exclusive(async()=>{await load();if(state.queue.length)throw Error('Synchroniseer eerst de openstaande wijzigingen.');if(state.token)await request('/logout',{},state.token);state.token=null;state.expires=0;await save()});await redraw()}
 async function start(){if(!enabled)return;await load();paint();window.addEventListener('online',sync);window.addEventListener('focus',sync);document.addEventListener('visibilitychange',()=>{if(!document.hidden)sync()});setInterval(()=>{if(!document.hidden)sync()},60000);void sync()}
 function downloadConflicts(){const a=document.createElement('a');const url=URL.createObjectURL(new Blob([JSON.stringify(state.conflicts,null,2)],{type:'application/json'}));a.href=url;a.download='wijnarchief-geweigerde-mutaties.json';a.click();setTimeout(()=>URL.revokeObjectURL(url),60000)}
 async function clearConflicts(){if(!confirm('Geweigerde wijzigingen wissen? Download ze zo nodig eerst.'))return;await exclusive(async()=>{await load();state.conflicts=[];await save()});paint()}
 return {api,enabled,allowed,aiLookup,read,write,createMany,delta,remove,sync,start,login,logout,paint,downloadConflicts,clearConflicts};
})();
