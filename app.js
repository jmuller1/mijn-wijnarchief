'use strict';
const $=id=>document.getElementById(id);
const APP_VERSION='2.0.24'; // Houd gelijk aan de cacheversie in sw.js.
const wineTypes=['Rood','Wit','Wit (zoet)','Rosé','Mousserend wit','Mousserend rosé','Mousserend rood','Orange wijn','Dessertwijn','Versterkte wijn','Alcoholvrij','Overig'];
const typeLabel=t=>t==='Wit'?'Wit (droog)':t;
const flagFilters=['Wijnkast','Opnieuw kopen','Op voorraad','Niet op voorraad'];
const fields=['name','type','year','grape','country','region','price','shop','purchased','notes','stock','barcode'];
const scope=location.pathname.replace(/index\.html$/,'').replace(/\/$/,'');
let editorOriginal=null, exactBarcode=null, editorDraft=null, draftTimer=null, editorSaving=false;
const DRAFT_KEY='editorDraft-v1';
let resolveDraftReady;const draftReady=new Promise(r=>{resolveDraftReady=r});
const canEdit=()=>!!db&&Shared.allowed();
let db,wines=[],shown=[],activeFilters=new Set(),layout='grid',editing=null,viewing=null,photo=null,photoUrl=null,photoTask=0,rating=0,installPrompt=null,toastTimer,detailUrl=null,busy=false,lastBackup=null;
const galleryCards=new Map();
let detailPhotoState=null,detailContentKey=null;
const stockOf=w=>Number.isSafeInteger(w.stock)&&w.stock>=0&&w.stock<=99999?w.stock:null;
const stockTotal=list=>list.reduce((s,w)=>s+(stockOf(w)??0),0);
function resultLabel(list){
 const count=list.length+' '+(list.length===1?'wijn':'wijnen');
 // Wijnkast tracks which wines are present, never the number of bottles there.
 if(activeFilters.has('Wijnkast'))return count;
 const bottles=stockTotal(list),unknown=list.filter(w=>stockOf(w)===null).length;
 return count+' · '+bottles+' '+(bottles===1?'fles':'flessen')+(unknown?' · voorraad onbekend: '+unknown:'');
}
const stockLabel=w=>stockOf(w)===null?'Voorraad onbekend':stockOf(w)===1?'1 fles':stockOf(w)+' flessen';
function parseStock(value){if(value===''||value===null||value===undefined)return null;const n=typeof value==='number'?value:Number(value);if(!Number.isSafeInteger(n)||n<0||n>99999||typeof value==='boolean'||(typeof value==='string'&&!/^\d+$/.test(value)))throw Error('Voorraad moet een geheel aantal zijn tussen 0 en 99999.');return n}
const money=x=>new Intl.NumberFormat('nl-BE',{style:'currency',currency:'EUR'}).format(x);
const fmtDate=x=>new Date(x).toLocaleDateString('nl-BE');
const sizeText=n=>n<1024*1024?Math.round(n/1024)+' kB':(n/1048576).toFixed(1)+' MB';
const e=(tag,cls,text)=>{let el=document.createElement(tag);if(cls)el.className=cls;if(text!==undefined)el.textContent=text;return el};
function toast(t){$('toast').textContent=t;$('toast').hidden=false;clearTimeout(toastTimer);toastTimer=setTimeout(()=>$('toast').hidden=true,4200)}
function openDB(){return new Promise((res,rej)=>{const r=indexedDB.open('mijn-wijnarchief:'+scope+(Shared.enabled?':gedeeld:'+Shared.api:''),1);r.onupgradeneeded=()=>{r.result.createObjectStore('wines',{keyPath:'id'});r.result.createObjectStore('meta')};r.onsuccess=()=>res(r.result);r.onerror=()=>rej(r.error)})}
function tx(store,mode,fn){return new Promise((res,rej)=>{const t=db.transaction(store,mode);let q;try{q=fn(t.objectStore(store))}catch(err){t.abort();rej(err);return}t.oncomplete=()=>res(q?.result);t.onerror=()=>rej(t.error);t.onabort=()=>rej(t.error||Error('Opslaan afgebroken.'))})}
const read=()=>Shared.enabled?Promise.resolve(Shared.read()):tx('wines','readonly',s=>s.getAll()),write=(w,original)=>Shared.enabled?Shared.write(w,original):tx('wines','readwrite',s=>s.put(w)),remove=w=>Shared.enabled?Shared.remove(w):tx('wines','readwrite',s=>s.delete(w.id));
const getMeta=k=>tx('meta','readonly',s=>s.get(k)),setMeta=(k,v)=>tx('meta','readwrite',s=>s.put(v,k));
function normalizeSearch(s){return String(s??'').normalize('NFD').replace(/[\u0300-\u036f]/g,'').toLowerCase()}
function filterWines(){const q=normalizeSearch($('search').value.trim());shown=wines.filter(w=>{const selectedTypes=wineTypes.filter(t=>activeFilters.has(t));const matchesType=!selectedTypes.length||selectedTypes.includes(w.type);const matchesFlags=(!activeFilters.has('Wijnkast')||w.favorite)&&(!activeFilters.has('Opnieuw kopen')||w.again)&&(!activeFilters.has('Op voorraad')||stockOf(w)>0)&&(!activeFilters.has('Niet op voorraad')||stockOf(w)===0);return matchesType&&matchesFlags&&(exactBarcode!==null?WineBarcode.normalize(w.barcode||'')===exactBarcode:normalizeSearch([w.name,w.grape,w.country,w.region,w.shop,w.year,w.notes,aiText(w.aiInfo?.summary?.text,2000),w.type,typeLabel(w.type),w.type==='Wit'?'wit droog':'',w.barcode].join(' ')).includes(q))});const sort=$('sort').value;shown.sort((a,b)=>{if(sort==='name')return a.name.localeCompare(b.name,'nl');if(sort==='rating')return b.rating-a.rating||a.name.localeCompare(b.name);if(sort==='price'&&canEdit())return (a.price??Infinity)-(b.price??Infinity)||a.name.localeCompare(b.name);if(sort==='year')return (b.year||0)-(a.year||0)||a.name.localeCompare(b.name);return b.created-a.created})}
function renderFilters(){
 const root=$('filters');
 if(!root.firstElementChild){
  const row=e('div','filter-row'),panel=e('div','type-filter-panel');
  panel.id='wineTypeFilters';panel.hidden=true;panel.setAttribute('role','group');panel.setAttribute('aria-label','Wijnsoorten');
  const filterButton=(t,label=t)=>{const b=e('button','filter',label);b.type='button';b.dataset.filter=t;b.onclick=()=>{if(t==='Alle'){activeFilters.clear();panel.hidden=true}else if(activeFilters.has(t))activeFilters.delete(t);else{if(t==='Op voorraad')activeFilters.delete('Niet op voorraad');if(t==='Niet op voorraad')activeFilters.delete('Op voorraad');activeFilters.add(t)}renderFilters();render()};return b};
  row.append(filterButton('Alle'));
  const toggle=e('button','filter type-toggle');toggle.type='button';toggle.id='wineTypeToggle';toggle.setAttribute('aria-controls',panel.id);toggle.onclick=()=>{panel.hidden=!panel.hidden;renderFilters()};
  row.append(toggle);
  for(const t of flagFilters)row.append(filterButton(t));
  const options=e('div','type-filter-options');
  for(const t of wineTypes)options.append(filterButton(t,typeLabel(t)));
  const actions=e('div','type-filter-actions');
  const clear=e('button','text-btn','Wis wijnsoorten');clear.type='button';clear.onclick=()=>{for(const t of wineTypes)activeFilters.delete(t);renderFilters();render()};
  const done=e('button','text-btn','Gereed');done.type='button';done.onclick=()=>{panel.hidden=true;renderFilters();toggle.focus()};
  actions.append(clear,done);panel.append(actions,options);root.append(row,panel);
 }
 const panel=$('wineTypeFilters'),toggle=$('wineTypeToggle'),count=wineTypes.filter(t=>activeFilters.has(t)).length;
 toggle.textContent='Wijnsoorten'+(count?' ('+count+')':'')+(panel.hidden?' ▾':' ▴');
 toggle.setAttribute('aria-expanded',String(!panel.hidden));toggle.classList.toggle('has-selection',count>0);
 for(const b of root.querySelectorAll('[data-filter]')){const t=b.dataset.filter;b.setAttribute('aria-pressed',String(t==='Alle'?activeFilters.size===0:activeFilters.has(t)))}
}
function setText(node,value){value=String(value??'');if(node.textContent!==value)node.textContent=value}
function setAttr(node,name,value){value=String(value);if(node.getAttribute(name)!==value)node.setAttribute(name,value)}
function photoKey(w){
 if(!(w.photo instanceof Blob))return null;
 // Shared.read recreates Blob objects on each sync; compare the exact wire photo instead.
 if(typeof w._wire?.photo?.data==='string')return 'shared:'+w._wire.photo.type+':'+w._wire.photo.data;
 return 'local:'+w.updated+':'+w.photo.type+':'+w.photo.size;
}
function glassIcon(){
 const ns='http://www.w3.org/2000/svg',svg=document.createElementNS(ns,'svg'),path=document.createElementNS(ns,'path');
 for(const [k,v] of Object.entries({viewBox:'0 0 24 24',width:'22',height:'22',fill:'none',stroke:'currentColor','stroke-width':'1.8','stroke-linecap':'round','stroke-linejoin':'round','aria-hidden':'true',focusable:'false'}))svg.setAttribute(k,v);
 path.setAttribute('d','M8 22h8M12 16v6M6 3h12l1 6a7 7 0 0 1-14 0zM5 9h14');svg.append(path);return svg
}
function makeWineCard(w){
 const card=e('article','wine-card'),button=e('button','wine-open'),pic=e('div','wine-photo'),body=e('div','wine-text');
 const type=e('div','wine-type'),name=e('div','wine-name'),meta=e('div','wine-meta'),bottom=e('div','wine-bottom'),rating=e('span'),price=e('span');
 bottom.append(rating,price);body.append(type,name,meta,bottom);button.append(pic,body);card.append(button);
 button.onclick=()=>showDetail(w.id);
 return {card,button,pic,type,name,meta,rating,price,photoKey:undefined,url:null,cellar:null,stock:null,stockRead:null};
}
function updateWineCard(c,w,editable){
 setAttr(c.button,'aria-label','Open '+w.name);
 const key=photoKey(w);
 if(c.photoKey!==key){
  const old=c.url;c.url=null;c.photoKey=key;
  if(key!==null){const img=e('img');c.url=URL.createObjectURL(w.photo);img.src=c.url;img.alt='Etiket van '+w.name;img.loading='lazy';c.pic.replaceChildren(img)}
  else{const p=e('div','placeholder');p.append(e('b','','♧'),e('span','','Geen etiket'));c.pic.replaceChildren(p)}
  if(old)URL.revokeObjectURL(old);
 }else if(c.url){setAttr(c.pic.firstElementChild,'alt','Etiket van '+w.name)}
 setText(c.type,[typeLabel(w.type),w.year].filter(Boolean).join(' · ')||'Wijn');setText(c.name,w.name);
 setText(c.meta,[w.grape,w.region||w.country].filter(Boolean).join(' · '));
 setText(c.rating,w.rating?'★'.repeat(w.rating):'');setText(c.price,editable&&w.price!=null?money(w.price):'');
 if(editable){
  if(c.stockRead){c.stockRead.remove();c.stockRead=null}
  if(!c.cellar){c.cellar=e('button','cellar-toggle');c.cellar.type='button';c.cellar.append(glassIcon());c.cellar.onclick=()=>toggle(w.id,'favorite');c.card.append(c.cellar)}
  if(!c.stock){c.stock=stockControl(w);c.card.append(c.stock)}else updateStockControl(c.stock,w);
  c.cellar.classList.toggle('active',!!w.favorite);
  setAttr(c.cellar,'aria-pressed',!!w.favorite);setAttr(c.cellar,'aria-label',(w.favorite?'Uit wijnkast halen: ':'In wijnkast plaatsen: ')+w.name);setAttr(c.cellar,'title',w.favorite?'In wijnkast':'Niet in wijnkast');
 }else{
  if(c.cellar){c.cellar.remove();c.cellar=null}if(c.stock){c.stock.remove();c.stock=null}
  if(!c.stockRead){c.stockRead=e('div','stock-read');c.card.append(c.stockRead)}setText(c.stockRead,stockLabel(w));
 }
}
function reconcileGallery(list,editable){
 const grid=$('gallery'),ids=new Set(list.map(w=>w.id));
 for(const [id,c] of galleryCards)if(!ids.has(id)){c.card.remove();if(c.url)URL.revokeObjectURL(c.url);galleryCards.delete(id)}
 list.forEach((w,i)=>{
  let c=galleryCards.get(w.id);if(!c){c=makeWineCard(w);galleryCards.set(w.id,c)}
  updateWineCard(c,w,editable);
  const old=grid.children[i]||null;if(old!==c.card)grid.insertBefore(c.card,old);
 });
}
function render(){
 applyAccess();filterWines();const editable=canEdit(),grid=$('gallery');
 grid.classList.toggle('list',layout==='list');setText($('layout'),layout==='grid'?'▤':'▦');setAttr($('layout'),'aria-label',layout==='grid'?'Lijstweergave':'Rasterweergave');
 const inCellar=wines.filter(w=>w.favorite).length;
 setText($('summary'),wines.length+' '+(wines.length===1?'wijn':'wijnen')+' in app');
 setText($('cellarSummary'),inCellar+' '+(inCellar===1?'wijn':'wijnen')+' in wijnkast');
 const unknown=wines.filter(w=>stockOf(w)===null).length, stocked=wines.filter(w=>stockOf(w)>0).length,total=stockTotal(wines);
 setText($('stockSummary'),'Op voorraad: '+stocked+' '+(stocked===1?'wijn':'wijnen')+' · '+total+' '+(total===1?'fles':'flessen')+(unknown?' · voorraad onbekend: '+unknown:''));
 setText($('resultCount'),resultLabel(shown));reconcileGallery(shown,editable);
 $('empty').hidden=shown.length!==0;setText($('empty').querySelector('h2'),wines.length?'Geen wijnen gevonden':'Jouw eerste wijn');setText($('empty').querySelector('p'),wines.length?'Pas je zoekterm of filter aan.':'Maak een foto van het etiket en bewaar de wijn die je later wilt terugvinden.');
 const n=wines.reduce((s,w)=>s+(w.photo?.size||0),0);setText($('photoSize'),sizeText(n));setText($('storageFooter'),sizeText(n)+' foto’s');
 $('backupNotice').hidden=!editable||!wines.length||(lastBackup&&Date.now()-lastBackup<30*86400000&&wines.every(w=>w.updated<=lastBackup));setText($('lastBackup'),lastBackup?fmtDate(lastBackup)+' '+new Date(lastBackup).toLocaleTimeString('nl-BE',{hour:'2-digit',minute:'2-digit'}):'Nog nooit');
}
function updateStockControl(row,w){
 const [minus,val,plus]=row.children,n=stockOf(w);
 minus.disabled=n===null||n===0;plus.disabled=n===99999;
 setText(val,stockLabel(w));val.classList.toggle('unknown',n===null);
 setAttr(minus,'aria-label','Eén fles minder: '+w.name);setAttr(plus,'aria-label','Eén fles meer: '+w.name);
}
function stockControl(w){
 const row=e('div','stock-control'),minus=e('button','stock-step','−'),plus=e('button','stock-step','+'),val=e('span','stock-value');
 minus.type=plus.type='button';minus.onclick=()=>changeStock(w.id,-1);plus.onclick=()=>changeStock(w.id,1);
 row.append(minus,val,plus);updateStockControl(row,w);return row;
}
async function changeStock(id,delta){if(!canEdit())return;try{if(Shared.enabled)await Shared.delta(id,delta);else await tx('wines','readwrite',s=>{const r=s.get(id);r.onsuccess=()=>{const w=r.result;if(!w)return;const old=stockOf(w);if(delta<0&&(old===null||old===0))return;const stock=Math.min(99999,Math.max(0,(old??0)+delta));s.put({...w,stock,updated:Date.now()})};return r});await refresh();if(viewing===id&&$('detail').open)renderDetail()}catch(err){toast(err.message||'Voorraad aanpassen mislukt.')}}
async function refresh(){wines=await read();render()}
async function toggle(id,key){if(!canEdit())return;const w=wines.find(x=>x.id===id);if(!w)return;try{await write({...w,[key]:!w[key],updated:Date.now()},w);await refresh();if(viewing===id&&$('detail').open)renderDetail()}catch(err){toast('Opslaan mislukt.')}}
function stars(){const root=$('ratingButtons');root.replaceChildren();for(let i=1;i<=5;i++){const b=e('button','',i<=rating?'★':'☆');b.type='button';b.setAttribute('aria-label',i+' sterren');b.setAttribute('aria-pressed',String(i===rating));b.onclick=()=>{rating=i;stars();scheduleDraft()};root.append(b)}}
$('clearRating').onclick=()=>{rating=0;stars();scheduleDraft()};
function previewPhoto(){if(photoUrl)URL.revokeObjectURL(photoUrl);photoUrl=null;const p=$('photoPreview');p.replaceChildren();if(photo){const img=e('img');photoUrl=URL.createObjectURL(photo);img.src=photoUrl;img.alt='Gekozen etiket';p.append(img)}else p.append(e('span','','Geen foto'));$('clearPhoto').hidden=!photo;$('photoStatus').textContent=photo?'Foto gekozen · '+sizeText(photo.size):''}
function updateDraftButton(){
 const label=editorDraft?'Concept hervatten':'Wijn toevoegen';
 $('add').textContent='＋ '+label;$('emptyAdd').textContent=label;
}

// Optional AI block: separate from personal notes, rating and purchase price.
let editorAIInfo=null;
function safeAIURL(value){
 if(typeof value!=='string'||value.length>2000||/[\x00-\x20]/.test(value))return '';
 try{const u=new URL(value);return ['http:','https:'].includes(u.protocol)&&!u.username&&!u.password?value:''}catch{return ''}
}
function aiDate(value){return typeof value==='string'&&/^\d{4}-\d{2}-\d{2}$/.test(value)?value:null}
function aiYear(value){return Number.isInteger(value)&&value>=1900&&value<=2100?value:null}
function aiNumber(value,min,max){return typeof value==='number'&&Number.isFinite(value)&&value>=min&&value<=max?value:null}
function aiInt(value,min,max){return Number.isInteger(value)&&value>=min&&value<=max?value:null}
function aiText(value,max){return typeof value==='string'?value.trim().slice(0,max):''}
function aiSourceList(items){
 const out=[],seen=new Set();
 for(const x of Array.isArray(items)?items.slice(0,12):[]){
  const url=safeAIURL(x?.url);if(url&&!seen.has(url)){seen.add(url);out.push({url,title:aiText(x.title,250)||new URL(url).hostname})}
 }
 return out;
}
function normalizedInfo(value){
 if(!value||typeof value!=='object')return null;
 const n={summary:null,vivino:null,price:null};
 const s=value.summary,v=value.vivino,p=value.price;
 if(aiText(s?.text,2000))n.summary={text:aiText(s.text,2000),sources:aiSourceList(s.sources),date:aiDate(s.date)};
 const vu=safeAIURL(v?.url);
 if(vu&&aiNumber(v?.score,1,5)!==null){
  const u=new URL(vu);
  if((u.hostname==='vivino.com'||u.hostname.endsWith('.vivino.com'))&&u.pathname.includes('/w/'))
   n.vivino={score:v.score,reviews:aiInt(v.reviews,1,100000000),vintage:aiYear(v.vintage),url:vu,date:aiDate(v.date)};
 }
 const pu=safeAIURL(p?.url),shop=aiText(p?.shop,120);
 if(pu&&shop&&p.currency==='EUR'&&aiNumber(p.amount,.01,1000000)!==null)
  n.price={amount:p.amount,currency:'EUR',shop,volumeMl:aiInt(p.volumeMl,100,18000),vintage:aiYear(p.vintage),url:pu,date:aiDate(p.date)};
 return n.summary||n.vivino||n.price?n:null;
}
function currentAIInfo(){
 const previous=normalizedInfo(editorAIInfo)||{summary:null,vivino:null,price:null};
 const text=$('aiSummary').value.trim();
 return normalizedInfo({...previous,summary:text?{text,sources:previous.summary?.sources||[],date:previous.summary?.date||null}:null});
}
function aiLink(url,label){
 if(!safeAIURL(url))return e('span','',label);
 const a=e('a','ai-source-link',label);a.href=url;a.target='_blank';a.rel='noopener noreferrer';return a;
}
function aiDateLabel(date){return date?' · opgehaald '+fmtDate(date+'T12:00:00'):''}
function describeAI(key,item){
 if(!item)return '';
 if(key==='summary')return item.text;
 if(key==='vivino')return new Intl.NumberFormat('nl-BE',{maximumFractionDigits:2}).format(item.score)+' / 5'+(item.reviews?' · '+item.reviews.toLocaleString('nl-BE')+' beoordelingen':'')+' · '+(item.vintage?'jaargang '+item.vintage:'jaargang niet bevestigd')+aiDateLabel(item.date);
 return money(item.amount)+' per fles'+(item.volumeMl?' ('+item.volumeMl+' ml)':'')+' · '+item.shop+' · '+(item.vintage?'jaargang '+item.vintage:'jaargang niet bevestigd')+aiDateLabel(item.date);
}
function appendAIItem(target,key,item,withRemove=false,hiddenPriceURL=''){
 if(!item)return;
 const node=e('div','ai-info-item');
 if(key==='summary'){
  if(!withRemove)node.append(e('p','detail-notes ai-info-text',item.text));
  const sources=item.sources.filter(s=>s.url!==hiddenPriceURL);
  if(sources.length){
   const links=e('ul','ai-sources ai-info-sources');
   for(const source of sources){const li=e('li');li.append(aiLink(source.url,source.title));links.append(li)}
   node.append(e('small','muted','Bronnen AI-zoekopdracht'+aiDateLabel(item.date)),links);
  }else if(!withRemove)node.append(e('small','muted','AI-tekst zonder webbronnen'+aiDateLabel(item.date)));
 }else{
  node.append(e('strong','',key==='vivino'?'Vivino-score':'Gevonden winkelprijs'),e('p','',describeAI(key,item)),aiLink(item.url,key==='vivino'?'Bekijk Vivino-bron ↗':'Bekijk winkelbron ↗'));
  if(withRemove){
   const remove=e('button','text-btn','Verwijderen');remove.type='button';
   remove.onclick=()=>{const info=currentAIInfo()||{};editorAIInfo=normalizedInfo({...info,[key]:null});renderEditorAIInfo();void persistDraft()};
   node.append(remove);
  }
 }
 if(node.children.length)target.append(node);
}
function renderEditorAIInfo(){
 editorAIInfo=normalizedInfo(editorAIInfo);
 $('aiSummary').value=editorAIInfo?.summary?.text||'';
 const root=$('editorAIInfo');root.replaceChildren();
 for(const key of ['summary','vivino','price'])appendAIItem(root,key,editorAIInfo?.[key],true);
 $('clearAIInfo').hidden=!editorAIInfo;
}
$('aiSummary').addEventListener('input',()=>{$('clearAIInfo').hidden=!currentAIInfo()});
$('clearAIInfo').onclick=()=>{
 if(!confirm('Alleen de AI-wijninformatie verwijderen? Je eigen smaaknotities, beoordeling en aankoopprijs blijven staan.'))return;
 editorAIInfo=null;renderEditorAIInfo();void persistDraft();
};
function appendAIBlock(target,w,editable){
 const info=normalizedInfo(w.aiInfo);if(!info||!info.summary&&!info.vivino&&(!editable||!info.price))return;
 const section=e('section','ai-info-block');
 section.append(e('h3','','AI-wijninformatie'));
 appendAIItem(section,'summary',info.summary,false,editable?'':info.price?.url);
 appendAIItem(section,'vivino',info.vivino);
 if(editable)appendAIItem(section,'price',info.price);
 section.append(e('small','muted','AI-informatie kan onjuist of verouderd zijn. Controleer de bronnen.'));
 target.append(section);
}

function draftSnapshot(resume=true){
 return {id:editorDraft.id,original:editorOriginal,fields:Object.fromEntries(fields.map(f=>[f,$(f).value])),
  rating,favorite:$('favorite').checked,again:$('again').checked,aiInfo:currentAIInfo(),
  photoChanged:photo!==(editorOriginal?.photo??null),photo:photo!==(editorOriginal?.photo??null)?photo:null,resume};
}
function persistDraft(resume=true){
 clearTimeout(draftTimer);draftTimer=null;
 if(!db||!editorDraft)return Promise.resolve(false);
 const snapshot=draftSnapshot(resume);editorDraft=snapshot;updateDraftButton();
 return setMeta(DRAFT_KEY,snapshot).then(()=>{if($('editor').open&&editorDraft?.id===snapshot.id)$('draftStatus').textContent='Concept lokaal bewaard';return true}).catch(()=>{if($('editor').open)$('draftStatus').textContent='Concept niet opgeslagen. Bewaar de wijn vóór je de app verlaat.';return false});
}
function scheduleDraft(){
 if(!editorDraft||!$('editor').open||editorSaving)return;
 clearTimeout(draftTimer);draftTimer=setTimeout(()=>persistDraft(),150);
}
async function clearDraft(){
 clearTimeout(draftTimer);draftTimer=null;
 await setMeta(DRAFT_KEY,null);editorDraft=null;updateDraftButton();
}
function openEditor(w,restore=null){
 if(!canEdit()||$('editor').open)return;
 if(!restore&&editorDraft){
  if(!w||editorDraft.original?.id===w.id)restore=editorDraft;
  else{toast('Rond eerst het openstaande concept af of verwijder het.');return}
 }
 editorOriginal=restore?restore.original:(w||null);photoTask++;
 editorAIInfo=normalizedInfo(restore&&Object.hasOwn(restore,'aiInfo')?restore.aiInfo:editorOriginal?.aiInfo);renderEditorAIInfo();
 editing=editorOriginal?.id??null;photo=restore?(restore.photoChanged?restore.photo:editorOriginal?.photo??null):(w?.photo??null);
 rating=restore?restore.rating:(w?.rating||0);
 const typeSelect=$('type');typeSelect.querySelector('[data-legacy-type]')?.remove();
 if((restore?restore.fields.type:w?.type)==='Mousserend'){const legacy=e('option','','Mousserend');legacy.value='Mousserend';legacy.hidden=true;legacy.dataset.legacyType='1';typeSelect.append(legacy)}
 for(const f of fields)$(f).value=restore?restore.fields[f]??'':w?.[f]??'';
 if(!restore&&w?.price!==null&&w?.price!==undefined)$('price').value=String(w.price).replace('.',',');
 $('favorite').checked=restore?restore.favorite:!!w?.favorite;$('again').checked=restore?restore.again:!!w?.again;
 editorDraft=restore||{id:editing||crypto.randomUUID()};
 $('editorTitle').textContent=editing?'Wijn bewerken':'Wijn toevoegen';$('formError').textContent='';$('draftStatus').textContent=restore?'Concept hervat':'Concept voorbereiden…';$('save').disabled=false;
 stars();previewPhoto();$('editor').showModal();void persistDraft();
 if(restore)toast('Concept hervat.');
}
async function restoreDraft(){
 const saved=await getMeta(DRAFT_KEY);
 if(!saved||!saved.id||!saved.fields)return;
 // A crash after a successful creation but before draft removal must not create duplicates.
 if(!saved.original&&wines.some(w=>w.id===saved.id)){await setMeta(DRAFT_KEY,null);return}
 editorDraft=saved;updateDraftButton();
 if(saved.resume&&canEdit())openEditor(null,saved);
}
$('wineForm').addEventListener('input',scheduleDraft);
$('wineForm').addEventListener('change',scheduleDraft);
document.addEventListener('visibilitychange',()=>{if(document.hidden){if($('editor').open&&!editorSaving)void persistDraft();if($('labelCamera').open)closeLabelCamera()}});
window.addEventListener('pagehide',()=>{if($('editor').open&&!editorSaving)void persistDraft();if($('labelCamera').open)closeLabelCamera()});
function imageFromBlob(blob){return new Promise((res,rej)=>{const url=URL.createObjectURL(blob),im=new Image();im.onload=()=>{URL.revokeObjectURL(url);res(im)};im.onerror=()=>{URL.revokeObjectURL(url);rej(Error('Foto kon niet worden geopend. Kies een JPG, PNG of WebP.'))};im.src=url})}
async function compress(file){if(file.size>80*1024*1024)throw Error('Foto te groot (maximaal 80 MB).');const im=await imageFromBlob(file),s=Math.min(1,1200/Math.max(im.naturalWidth,im.naturalHeight)),c=document.createElement('canvas');c.width=Math.max(1,Math.round(im.naturalWidth*s));c.height=Math.max(1,Math.round(im.naturalHeight*s));const ctx=c.getContext('2d',{alpha:false});ctx.fillStyle='white';ctx.fillRect(0,0,c.width,c.height);ctx.drawImage(im,0,0,c.width,c.height);let b=await new Promise(r=>c.toBlob(r,'image/webp',.85));if(!b||b.type!=='image/webp')b=await new Promise(r=>c.toBlob(r,'image/jpeg',.85));if(!b)throw Error('Foto verkleinen mislukt.');return b}
let labelStream=null,labelCameraGeneration=0,labelCapturing=false;
function stopLabelCamera(){
 labelCameraGeneration++;if(labelStream)labelStream.getTracks().forEach(t=>t.stop());
 labelStream=null;$('labelVideo').srcObject=null;$('captureLabel').disabled=true;
}
function closeLabelCamera(){stopLabelCamera();if($('labelCamera').open)$('labelCamera').close()}
function cameraReady(){const v=$('labelVideo');$('captureLabel').disabled=!(labelStream&&v.readyState>=2&&v.videoWidth>0)||labelCapturing}
$('labelVideo').addEventListener('loadeddata',cameraReady);
$('labelVideo').addEventListener('canplay',cameraReady);
async function openLabelCamera(){
 if(!$('editor').open||editorSaving)return;
 await persistDraft();if(!$('editor').open||$('labelCamera').open||editorSaving)return;
 stopLabelCamera();$('labelCameraStatus').textContent='Camera starten…';$('labelCamera').showModal();const g=labelCameraGeneration;
 try{
  if(!navigator.mediaDevices?.getUserMedia)throw Error('Camera niet beschikbaar');
  const media=await navigator.mediaDevices.getUserMedia({video:{facingMode:{ideal:'environment'},width:{ideal:1600},height:{ideal:1200}},audio:false});
  if(g!==labelCameraGeneration||!$('labelCamera').open){media.getTracks().forEach(t=>t.stop());return}
  labelStream=media;$('labelVideo').srcObject=media;await $('labelVideo').play();
  if(g!==labelCameraGeneration)return;$('labelCameraStatus').textContent='Houd het etiket goed in beeld.';cameraReady();
 }catch(err){if(g===labelCameraGeneration){stopLabelCamera();$('labelCameraStatus').textContent='Camera niet beschikbaar. Sluit dit venster en gebruik Foto kiezen.'}}
}
async function labelBlob(video){
 const s=Math.min(1,1200/Math.max(video.videoWidth,video.videoHeight)),c=document.createElement('canvas');
 c.width=Math.max(1,Math.round(video.videoWidth*s));c.height=Math.max(1,Math.round(video.videoHeight*s));
 const ctx=c.getContext('2d',{alpha:false});ctx.drawImage(video,0,0,c.width,c.height);
 let blob=await new Promise(r=>c.toBlob(r,'image/webp',.85));if(!blob||blob.type!=='image/webp')blob=await new Promise(r=>c.toBlob(r,'image/jpeg',.85));
 c.width=c.height=1;if(!blob)throw Error('Foto maken mislukt.');return blob;
}
$('captureLabel').onclick=async()=>{
 if(labelCapturing||$('captureLabel').disabled||!$('editor').open)return;
 labelCapturing=true;cameraReady();const task=++photoTask,g=labelCameraGeneration;$('save').disabled=true;
 try{const b=await labelBlob($('labelVideo'));if(g!==labelCameraGeneration||task!==photoTask||!$('editor').open)return;
  photo=b;previewPhoto();await persistDraft();if(g===labelCameraGeneration)closeLabelCamera();
 }catch(err){if(g===labelCameraGeneration)$('labelCameraStatus').textContent=err.message||'Foto maken mislukt.'}
 finally{labelCapturing=false;cameraReady();if(task===photoTask)$('save').disabled=false}
};
$('labelCamera').addEventListener('close',()=>{if(!$('labelCamera').open)stopLabelCamera()});
$('closeLabelCamera').onclick=closeLabelCamera;
$('takePhoto').onclick=openLabelCamera;
$('pickPhoto').onclick=()=>{if(editorSaving)return;void persistDraft();$('fileInput').click()};
$('fileInput').onchange=async ev=>{
 const file=ev.target.files[0];ev.target.value='';if(!file)return;
 if(!$('editor').open){await draftReady;if(editorDraft&&canEdit())openEditor(null,editorDraft)}
 if(!$('editor').open)return;
 const task=++photoTask;$('save').disabled=true;$('photoStatus').textContent='Foto verkleinen…';
 try{const result=await compress(file);if(task!==photoTask||!$('editor').open||editorSaving)return;photo=result;previewPhoto();await persistDraft()}
 catch(err){if(task===photoTask)$('photoStatus').textContent=err.message}
 finally{if(task===photoTask)$('save').disabled=false}
};
$('clearPhoto').onclick=()=>{if(editorSaving)return;photoTask++;photo=null;previewPhoto();$('save').disabled=false;void persistDraft()};
$('discardDraft').onclick=async()=>{
 if(editorSaving||!confirm('Dit concept verwijderen? Niet-opgeslagen wijzigingen gaan verloren.'))return;
 editorSaving=true;photoTask++;try{await clearDraft();$('editor').close()}catch(err){$('draftStatus').textContent='Concept verwijderen mislukt.';$('save').disabled=false}finally{editorSaving=false}
};
$('wineForm').onsubmit=async ev=>{ev.preventDefault();if(!canEdit()||$('save').disabled||editorSaving)return;$('formError').textContent='';$('save').disabled=true;editorSaving=true;clearTimeout(draftTimer);try{const w={};for(const f of fields)w[f]=$(f).value.trim();if(!w.name)throw Error('Vul de naam van de wijn in.');if(w.price==='')w.price=null;else{if(!/^\d+(?:[,.]\d{1,2})?$/.test(w.price))throw Error('Vul een geldige prijs in, bijvoorbeeld 12,95.');w.price=Number(w.price.replace(',','.'));if(!Number.isFinite(w.price)||w.price>1000000)throw Error('Ongeldige prijs.')}w.year=w.year?Number(w.year):null;w.stock=parseStock(w.stock);w.barcode=cleanBarcode(w.barcode);w.aiInfo=currentAIInfo();const now=Date.now();Object.assign(w,{id:editing||editorDraft.id,photo,rating,favorite:$('favorite').checked,again:$('again').checked,created:wines.find(x=>x.id===editing)?.created||now,updated:now});await persistDraft();await write(w,editorOriginal);let cleared=true;try{await clearDraft()}catch{cleared=false;editorDraft=null;updateDraftButton()} $('editor').close();await refresh();toast(cleared?'Wijn opgeslagen':'Wijn opgeslagen, maar concept kon niet worden gewist.')}catch(err){$('formError').textContent=err.message||'Opslaan mislukt.'}finally{editorSaving=false;$('save').disabled=false}};
$('editor').addEventListener('cancel',ev=>{if(editorSaving)ev.preventDefault()});
$('editor').addEventListener('close',()=>{
 if($('editor').open)return;
 if(editorDraft)void persistDraft(false);
 closeLabelCamera();photoTask++;if(photoUrl)URL.revokeObjectURL(photoUrl);photoUrl=null;photo=null;updateDraftButton();
});
function vivinoUrl(w){
 // Do not share private notes, purchase price, stock or authentication data.
 const name=String(w.name||'').trim().replace(/\s+/g,' ');
 const year=String(w.year??'').trim();
 // Search only by wine name and vintage; avoid repeating an existing vintage.
 const nameWords=name.match(/[\p{L}\p{M}\p{N}]+/gu)||[];
 const query=[name,/^\d{4}$/.test(year)&&!nameWords.includes(year)?year:''].filter(Boolean).join(' ');
 // The public catalogue search also includes wines that are not for sale.
 const url=new URL('https://www.vivino.com/en/explore');
 url.searchParams.set('include_non_buyable_wines','true');
 url.searchParams.set('search_term',query);
 // Vivino's catalogue has six wine-type filters. Unsupported types stay unfiltered.
 const typeId=new Map([
  ['Rood',1],['Wit',2],['Wit (droog)',2],['Wit (zoet)',2],
  ['Mousserend',3],['Mousserend wit',3],['Mousserend rosé',3],['Mousserend rood',3],
  ['Rosé',4],['Dessertwijn',7],['Versterkte wijn',24]
 ]).get(w.type);
 if(typeId!==undefined)url.searchParams.set('wine_type_ids[]',String(typeId));
 return url.href;
}
function renderDetail(){
 const w=wines.find(x=>x.id===viewing);if(!w)return;const editable=canEdit(),p=$('detailPhoto'),key=photoKey(w);
 if(!detailPhotoState||detailPhotoState.id!==w.id||detailPhotoState.key!==key){
  if(detailUrl)URL.revokeObjectURL(detailUrl);detailUrl=null;p.replaceChildren();
  if(w.photo){const img=e('img');detailUrl=URL.createObjectURL(w.photo);img.src=detailUrl;img.alt='Etiket van '+w.name;const b=e('button');b.setAttribute('aria-label','Etiket vergroten');b.append(img);b.onclick=()=>{$('zoomImg').src=detailUrl;$('zoom').showModal()};p.append(b)}
  else p.append(e('p','muted','Geen foto toegevoegd'));
  detailPhotoState={id:w.id,key};
 }else if(detailUrl){const img=p.querySelector('img');if(img)setAttr(img,'alt','Etiket van '+w.name)}
 const dataKey=JSON.stringify([w.id,w.name,w.type,w.year,w.rating,w.grape,w.country,w.region,editable?w.price:null,w.shop,w.purchased,w.barcode,w.notes,w.aiInfo,editable]);
 if(dataKey!==detailContentKey){
  detailContentKey=dataKey;const d=$('detailContent');d.replaceChildren();
  d.append(e('h2','detail-title',w.name),e('p','detail-sub',[typeLabel(w.type),w.year,w.rating?'★'.repeat(w.rating):''].filter(Boolean).join(' · ')));
  const dl=e('dl','detail-table');for(const [label,val] of [['Druivensoort',w.grape],['Land',w.country],['Regio',w.region],['Prijs',editable&&w.price!=null?money(w.price):''],['Winkel',w.shop],['Aankoopdatum',w.purchased?fmtDate(w.purchased+'T12:00:00'):''],['Barcode',w.barcode||'']])if(val!==''){dl.append(e('dt','',label),e('dd','',val))}
  d.append(dl);if(w.notes)d.append(e('h3','','Smaaknotities'),e('p','detail-notes',w.notes));appendAIBlock(d,w,editable);
 }
 setAttr($('detailVivino'),'href',vivinoUrl(w));
 const cellar=$('detailFavorite');setText(cellar,w.favorite?'✓ In wijnkast':'In wijnkast');cellar.classList.toggle('selected',w.favorite);setAttr(cellar,'aria-pressed',!!w.favorite);
 setText($('detailAgain'),w.again?'✓ Opnieuw kopen':'Opnieuw kopen');$('detailAgain').classList.toggle('selected',w.again);
 const ds=$('detailStock'),control=ds.querySelector('.stock-control'),readLabel=ds.querySelector('.stock-read');
 if(editable&&control&&control.dataset.wineId===w.id)updateStockControl(control,w);
 else if(!editable&&readLabel)setText(readLabel,stockLabel(w));
 else{const content=editable?stockControl(w):e('p','stock-read',stockLabel(w));content.dataset.wineId=w.id;ds.replaceChildren(e('h3','','Voorraad'),content)}
 for(const k of ['edit','delete','detailFavorite','detailAgain'])$(k).hidden=!editable;
 $('detailAIPanel').hidden=!editable||!Shared.enabled;
 const i=shown.findIndex(x=>x.id===w.id);setText($('position'),i>=0?(i+1)+' / '+shown.length:'');$('prev').disabled=i<=0;$('next').disabled=i<0||i>=shown.length-1;
}
function showDetail(id){viewing=id;renderDetail();$('detail').showModal()}
$('prev').onclick=()=>{const i=shown.findIndex(w=>w.id===viewing);if(i>0){viewing=shown[i-1].id;renderDetail();$('detail').scrollTop=0}};
$('next').onclick=()=>{const i=shown.findIndex(w=>w.id===viewing);if(i>=0&&i<shown.length-1){viewing=shown[i+1].id;renderDetail();$('detail').scrollTop=0}};
$('detailFavorite').onclick=()=>toggle(viewing,'favorite');$('detailAgain').onclick=()=>toggle(viewing,'again');
$('detail').addEventListener('close',()=>{
 if(detailUrl)URL.revokeObjectURL(detailUrl);detailUrl=null;detailPhotoState=null;detailContentKey=null;viewing=null;
 if(exactBarcode!==null){exactBarcode=null;$('search').value='';render()}
});
$('edit').onclick=()=>{const w=wines.find(x=>x.id===viewing);$('detail').close();openEditor(w)};
$('delete').onclick=async()=>{if(!canEdit())return;const w=wines.find(x=>x.id===viewing);if(w&&confirm('‘'+w.name+'’ definitief verwijderen uit je archief?'))try{await remove(w);$('detail').close();await refresh();toast('Wijn verwijderd')}catch(err){toast('Verwijderen mislukt.')}};
$('add').onclick=$('emptyAdd').onclick=()=>{if(canEdit())openEditor();else toast('Voer eerst de beheerderscode in.')};$('search').oninput=()=>{exactBarcode=null;render()};$('sort').onchange=render;$('layout').onclick=()=>{layout=layout==='grid'?'list':'grid';render();if(db)setMeta('layout',layout).catch(()=>{})};
document.querySelectorAll('[data-close]').forEach(x=>x.onclick=()=>{if(x.dataset.close==='editor'&&editorSaving)return;$(x.dataset.close).close()});
function setBusy(isBusy){busy=isBusy;$('export').disabled=isBusy;$('import').disabled=isBusy;$('noticeBackup').disabled=isBusy}
function backupStatus(t){$('backupStatus').textContent=t}
async function exportArchive(){if(busy||!canEdit())return;setBusy(true);backupStatus('Back-up wordt samengesteld…');try{let snapshot=await read();const manifest={app:'mijn-wijnarchief',version:1,exportedAt:new Date().toISOString(),wines:[]},entries=[];for(const w of snapshot){const {photo,_wire,version,photoRef,...m}=w;let path=null;if(photo){const ext=photo.type==='image/webp'?'webp':photo.type==='image/jpeg'?'jpg':'png';path='fotos/'+w.id+'.'+ext;entries.push({name:path,data:photo})}manifest.wines.push({...m,stock:stockOf(w),photoPath:path,photoType:photo?.type||null})}entries.unshift({name:'wijnen.json',data:new Blob([JSON.stringify(manifest,null,2)],{type:'application/json'})});const zip=await WineZip.pack(entries);const a=e('a'),url=URL.createObjectURL(zip);a.href=url;a.download='wijnarchief-backup-'+new Date().toISOString().slice(0,10)+'.zip';document.body.append(a);a.click();a.remove();setTimeout(()=>URL.revokeObjectURL(url),60000);lastBackup=Date.now();await setMeta('lastBackup',lastBackup);render();backupStatus('Export klaargezet ('+sizeText(zip.size)+'). Controleer de map Downloads.');toast('Back-up klaargezet')}catch(err){backupStatus(err.message);toast('Export mislukt.')}finally{setBusy(false)}}
$('export').onclick=exportArchive;$('noticeBackup').onclick=()=>{$('prefs').showModal();exportArchive()};$('import').onclick=()=>$('backupFile').click();
function validWine(m,files){if(!m||typeof m.id!=='string'||!/^[a-zA-Z0-9_-]{1,100}$/.test(m.id)||typeof m.name!=='string'||!m.name.trim())throw Error('Een wijn in de back-up is ongeldig.');const w={id:m.id,name:m.name.trim().slice(0,160)};for(const f of ['grape','country','region','shop','notes','purchased']){if(m[f]!==undefined&&typeof m[f]!=='string')throw Error('Ongeldig veld: '+f);w[f]=(m[f]||'').slice(0,f==='notes'?5000:180)}w.type=m.type==='Wit (droog)'?'Wit':(wineTypes.includes(m.type)||m.type==='Mousserend'?m.type:'');w.year=m.year===null||m.year===undefined?null:Number(m.year);w.price=m.price===null||m.price===undefined?null:Number(m.price);if(w.year!==null&&(!Number.isInteger(w.year)||w.year<1900||w.year>2100)||w.price!==null&&(!Number.isFinite(w.price)||w.price<0||w.price>1000000))throw Error('Ongeldige jaargang of prijs.');if(w.purchased&&!/^\d{4}-\d{2}-\d{2}$/.test(w.purchased))w.purchased='';w.rating=Number.isInteger(m.rating)&&m.rating>=0&&m.rating<=5?m.rating:0;w.favorite=!!m.favorite;w.again=!!m.again;w.stock=parseStock(m.stock);w.barcode=cleanBarcode(m.barcode||'');w.aiInfo=normalizedInfo(m.aiInfo);w.created=Number.isFinite(m.created)?m.created:Date.now();w.updated=Number.isFinite(m.updated)?m.updated:w.created;w.photo=null;if(m.photoPath){if(typeof m.photoPath!=='string'||!/^fotos\/[a-zA-Z0-9_-]+\.(webp|jpg|png)$/.test(m.photoPath)||!files.has(m.photoPath)||!['image/webp','image/jpeg','image/png'].includes(m.photoType))throw Error('Een foto ontbreekt of is ongeldig.');const raw=files.get(m.photoPath);if(raw.length>10*1024*1024||!raw.length)throw Error('Ongeldige fotogrootte.');w.photo=new Blob([raw],{type:m.photoType})}return w}
$('backupFile').onchange=async ev=>{const file=ev.target.files[0];ev.target.value='';if(!file||busy||!canEdit())return;setBusy(true);backupStatus('Back-up wordt gecontroleerd…');try{const files=await WineZip.unpack(file);if(!files.has('wijnen.json'))throw Error('Geen wijnen.json in de ZIP.');const data=JSON.parse(new TextDecoder().decode(files.get('wijnen.json')));if(data.app!=='mijn-wijnarchief'||data.version!==1||!Array.isArray(data.wines)||data.wines.length>10000)throw Error('Dit is geen geldige wijnarchief-back-up.');const list=data.wines.map(w=>validWine(w,files)),ids=new Set();for(const w of list){if(ids.has(w.id))throw Error('Dubbele wijn-ID in back-up.');ids.add(w.id);if(w.photo)await imageFromBlob(w.photo)}const known=new Set((await read()).map(w=>w.id));const fresh=list.filter(w=>!known.has(w.id));const same=list.length-fresh.length;if(!confirm(fresh.length+' nieuwe wijn(en) importeren? '+same+' bestaande wijn(en) blijven ongewijzigd.')){backupStatus('Import geannuleerd.');return}if(Shared.enabled)await Shared.createMany(fresh);else await tx('wines','readwrite',s=>{for(const w of fresh)s.put(w)});await refresh();backupStatus(fresh.length+" wijn(en) geïmporteerd inclusief foto's.");toast('Import voltooid')}catch(err){backupStatus(err.message);toast('Import mislukt; bestaande wijnen blijven behouden.')}finally{setBusy(false)}};
async function persistence(ask=false){try{let granted=await navigator.storage?.persisted?.();if(ask&&!granted)granted=await navigator.storage?.persist?.();$('persistence').textContent=granted?'Toegekend':'Niet toegekend'}catch(err){$('persistence').textContent='Niet beschikbaar'}}
$('settings').onclick=()=>{applyAccess();$('prefs').showModal();persistence(true)};
window.addEventListener('beforeinstallprompt',ev=>{ev.preventDefault();installPrompt=ev;$('install').hidden=false});$('install').onclick=async()=>{if(installPrompt){await installPrompt.prompt();installPrompt=null;$('install').hidden=true}};
async function init(){$('appVersion').textContent='Versie '+APP_VERSION;renderFilters();try{db=await openDB();lastBackup=await getMeta('lastBackup');layout=await getMeta('layout')==='list'?'list':'grid';await Shared.start();await refresh();await restoreDraft();await persistence(true)}catch(err){$('offline').textContent='Opslag niet beschikbaar';toast('Lokale database kon niet worden geopend.')}finally{resolveDraftReady()}if('serviceWorker'in navigator){try{await navigator.serviceWorker.register('./sw.js');await navigator.serviceWorker.ready;$('offline').textContent='Offline beschikbaar'}catch(err){$('offline').textContent='Offline-installatie niet beschikbaar'}}}
function applyAccess(){
 $('sharedBar').hidden=!Shared.enabled;$('sharedSettings').hidden=!Shared.enabled;
 const mayShare=Shared.enabled&&canEdit();$('sharePanel').hidden=!mayShare;
 if(!mayShare){$('shareQRContent').hidden=true;$('showShareQR').textContent='QR-code tonen';$('showShareQR').setAttribute('aria-expanded','false')}
 $('editorAIPanel').hidden=!mayShare;$('detailAIPanel').hidden=!mayShare;
 $('backupPanel').hidden=!canEdit();$('add').hidden=!canEdit();$('emptyAdd').hidden=!canEdit();
 const priceSort=$('sort').querySelector('option[value="price"]');
 if(priceSort){priceSort.hidden=!canEdit();priceSort.disabled=!canEdit();if(!canEdit()&&$('sort').value==='price')$('sort').value='recent'}
 document.body.classList.toggle('reader',!canEdit());
 $('privacyText').textContent=Shared.enabled?'De wijngegevens en foto’s zijn openbaar leesbaar via de server. Deze telefoon bewaart een lokale kopie voor offline gebruik.':'De gegevens staan alleen op dit apparaat. Wis geen websitegegevens zonder back-up.';
}
$('accessButton').onclick=()=>{applyAccess();$('prefs').showModal();Shared.paint()};
$('loginForm').onsubmit=async ev=>{ev.preventDefault();const button=ev.target.querySelector('button');button.disabled=true;$('authMessage').textContent='Controleren…';try{await Shared.login($('adminCode').value);$('authMessage').textContent='Beheer ontgrendeld.'}catch(err){$('authMessage').textContent=err.message}finally{$('adminCode').value='';button.disabled=false}};
$('logout').onclick=async()=>{try{await Shared.logout();$('authMessage').textContent='Uitgelogd.'}catch(err){$('authMessage').textContent=err.message}};
$('syncNow').onclick=()=>Shared.sync();
$('downloadConflicts').onclick=()=>Shared.downloadConflicts();$('clearConflicts').onclick=()=>Shared.clearConflicts();
function shareUrl(){return new URL(scope+'/',location.origin).href}
function drawShareQR(url){
 const q=new QRCodeLocal(-1,QRErrorCorrectLevel.M);
 q.addData(Array.from(new TextEncoder().encode(url),b=>String.fromCharCode(b)).join(''));q.make();
 const n=q.getModuleCount(),padding=4,scale=8,canvas=$('shareQR');
 canvas.width=canvas.height=(n+2*padding)*scale;
 const ctx=canvas.getContext('2d');ctx.fillStyle='#fff';ctx.fillRect(0,0,canvas.width,canvas.height);ctx.fillStyle='#000';
 for(let y=0;y<n;y++)for(let x=0;x<n;x++)if(q.isDark(y,x))ctx.fillRect((x+padding)*scale,(y+padding)*scale,scale,scale)
}
$('showShareQR').onclick=()=>{
 if(!Shared.enabled||!canEdit()){applyAccess();return}
 const show=$('shareQRContent').hidden;
 if(show){try{const url=shareUrl();$('shareLink').value=url;drawShareQR(url);$('shareMessage').textContent=''}catch(err){toast('QR-code genereren mislukt.');return}}
 $('shareQRContent').hidden=!show;$('showShareQR').textContent=show?'QR-code verbergen':'QR-code tonen';$('showShareQR').setAttribute('aria-expanded',String(show))
};
$('copyShareLink').onclick=async()=>{
 if(!Shared.enabled||!canEdit()){applyAccess();return}
 try{await navigator.clipboard.writeText(shareUrl());$('shareMessage').textContent='Link gekopieerd.'}
 catch(err){$('shareLink').focus();$('shareLink').select();$('shareMessage').textContent='Selecteer Kopiëren om de link te delen.'}
};
function cleanBarcode(s){const v=WineBarcode.normalize(String(s||'').trim());if(v&&!/^[A-Za-z0-9 ._+/:-]{1,80}$/.test(v))throw Error('Barcode bevat ongeldige tekens.');return v}
let scanMode='search',stream=null,scanGeneration=0;
function stopScan(){scanGeneration++;if(stream)stream.getTracks().forEach(t=>t.stop());stream=null;$('scanVideo').srcObject=null}
function scanned(raw){let code;try{code=cleanBarcode(raw);if(!code)throw Error('Vul een barcode in.')}catch(err){$('scanStatus').textContent=err.message;return}
 $('scanner').close();stopScan();
 if(scanMode==='editor'){$('barcode').value=code;void persistDraft();return}
 activeFilters.clear();renderFilters();exactBarcode=code;$('search').value=code;render();const matches=wines.filter(w=>WineBarcode.normalize(w.barcode||'')===code);
 if(matches.length===1){showDetail(matches[0].id)}
 else if(matches.length>1){toast(matches.length+' wijnen met deze barcode; kies de juiste jaargang.')}
 else if(canEdit()){if(confirm('Barcode '+code+' is nog niet aanwezig. Wijn toevoegen?')){if(editorDraft){toast('Rond eerst het bestaande concept af.');return}openEditor();$('barcode').value=code;void persistDraft();$('search').value='';exactBarcode=null;render()}}
 else toast('Barcode niet gevonden.')
}
// Require two identical recognitions on distinct camera frames.
async function scanLoop(g,check={code:null,frame:null}){
 if(g!==scanGeneration||!$('scanner').open)return;
 const video=$('scanVideo'),frame=video.currentTime;
 if(video.readyState>=2&&frame!==check.frame){
  check.frame=frame;
  let code=null;
  try{const raw=await WineBarcode.scan(video);if(raw)code=cleanBarcode(raw)||null}catch{}
  if(g!==scanGeneration||!$('scanner').open)return;
  if(code&&code===check.code){scanned(code);return}
  check.code=code;
  const status=code?'Barcode controleren… Houd de fles stil.':'Richt op de barcode. Draai de fles zo nodig.';
  if($('scanStatus').textContent!==status)$('scanStatus').textContent=status;
 }
 if(g===scanGeneration&&$('scanner').open)setTimeout(()=>scanLoop(g,check),180)
}
async function openScanner(mode){scanMode=mode;stopScan();$('manualValue').value='';$('scanStatus').textContent='Camera starten…';$('scanner').showModal();const g=scanGeneration;
 try{const cam=await navigator.mediaDevices.getUserMedia({video:{facingMode:{ideal:'environment'},width:{ideal:1280},height:{ideal:720}},audio:false});if(g!==scanGeneration){cam.getTracks().forEach(t=>t.stop());return}stream=cam;$('scanVideo').srcObject=cam;await $('scanVideo').play();$('scanStatus').textContent='Richt op de barcode. Draai de fles zo nodig.';scanLoop(g)}
 catch(err){if(g===scanGeneration)$('scanStatus').textContent='Camera niet beschikbaar. Kies een foto of voer de barcode handmatig in.'}
}
$('scanner').addEventListener('close',stopScan);
$('scanSearch').onclick=()=>openScanner('search');$('scanEditor').onclick=()=>openScanner('editor');
$('manualBarcode').onsubmit=ev=>{ev.preventDefault();scanned($('manualValue').value)};
$('scanPhoto').onclick=()=>$('scanFile').click();
$('scanFile').onchange=async ev=>{const f=ev.target.files[0];ev.target.value='';if(!f)return;stopScan();const g=scanGeneration;$('scanStatus').textContent='Foto controleren…';try{const im=await imageFromBlob(f);const code=await WineBarcode.scan(im);if(g!==scanGeneration)return;if(code)scanned(code);else $('scanStatus').textContent='Geen barcode gevonden. Kies een scherpere foto of vul hem handmatig in.'}catch(err){$('scanStatus').textContent=err.message}};
// AI lookup is explicitly initiated and never writes to the archive.
const aiFields={name:'Naam wijn',type:'Wijnsoort',year:'Jaargang',grape:'Druivensoort(en)',country:'Land',region:'Regio'};
const aiLimits={name:160,type:30,year:4,grape:180,country:100,region:150};
let aiRunning=false,aiSequence=0,aiContext=null;
function aiFieldValue(key,value){
 if(value==null)return '';
 if(key==='year'){const v=String(value);return /^\d{4}$/.test(v)&&Number(v)>=1900&&Number(v)<=2100?v:''}
 if(typeof value!=='string')return '';
 const v=value.trim();if(v.length>aiLimits[key]||!v)return '';
 return key==='type'&&!wineTypes.includes(v)?'':v;
}
async function aiPhoto(blob){
 if(!blob)return null;
 const im=await imageFromBlob(blob),c=document.createElement('canvas');
 for(const size of [1000,700]){
  const scale=Math.min(1,size/Math.max(im.naturalWidth,im.naturalHeight));
  c.width=Math.max(1,Math.round(im.naturalWidth*scale)); c.height=Math.max(1,Math.round(im.naturalHeight*scale));
  const ctx=c.getContext('2d',{alpha:false});ctx.fillStyle='white';ctx.fillRect(0,0,c.width,c.height);ctx.drawImage(im,0,0,c.width,c.height);
  const b=await new Promise(r=>c.toBlob(r,'image/jpeg',.78));
  if(b&&b.size<=450000)return b;
 }
 throw Error('Etikettenfoto kon niet worden voorbereid voor AI.');
}
function aiButtons(){
 $('editorAI').disabled=aiRunning;$('detailAI').disabled=aiRunning;
}
function aiUpdateApply(){
 $('aiApply').disabled=!aiContext||!canEdit()||!$('aiRows').querySelector('input:checked');
}
function aiRender(result,snapshot,draftId,infoSnapshot){
 if(!result||!result.suggestions||typeof result.suggestions!=='object')throw Error('Onbruikbare AI-suggesties.');
 aiContext={draftId,snapshot,values:{},infoSnapshot,infoValues:{}};
 const sources=$('aiSources');sources.replaceChildren();
 for(const s of Array.isArray(result.sources)?result.sources.slice(0,12):[]){
  try{const u=new URL(s.url);if(!['http:','https:'].includes(u.protocol)||u.username||u.password)continue;
   const a=e('a','',String(s.title||u.hostname));a.href=u.href;a.target='_blank';a.rel='noopener noreferrer';
   const li=e('li');li.append(a);sources.append(li);
  }catch{}
 }
 $('aiSourcePanel').hidden=!sources.children.length;
 const trusted=result.match==='confirmed'&&sources.children.length>0;
 $('aiStatus').textContent=result.match==='not_found'?'Geen betrouwbare match gevonden.':trusted?'Controleer de gevonden wijngegevens.':sources.children.length?'De overeenkomst is onzeker. Lege velden zijn alvast aangevinkt; controleer de voorstellen en vink onjuiste gegevens uit.':'Geen webbronnen ontvangen. Lege velden zijn alvast aangevinkt; controleer de voorstellen en vink onjuiste gegevens uit.';
 const rows=$('aiRows');rows.replaceChildren();
 for(const [key,label] of Object.entries(aiFields)){
  const current=snapshot[key],proposed=aiFieldValue(key,result.suggestions[key]);
  const same=proposed===current,usable=result.match!=='not_found'&&!!proposed&&!same;
  const row=e('div','ai-row'),head=e('label','ai-row-label'),check=e('input');
  check.type='checkbox';check.dataset.field=key;check.disabled=!usable;
  check.checked=usable&&!current;
  if(usable)aiContext.values[key]=proposed;
  head.append(check,e('strong','',label));row.append(head);
  const pair=e('div','ai-compare'),left=e('div','ai-value'),right=e('div','ai-value');
  left.append(e('small','','Huidig'),e('span','',key==='type'?typeLabel(current)||'Leeg':current||'Leeg'));
  right.append(e('small','','Voorstel'),e('span','',key==='type'?typeLabel(proposed)||'Onbekend':proposed||'Onbekend'));
  if(same&&proposed)right.append(e('small','muted','Ongewijzigd'));
  pair.append(left,right);row.append(pair);rows.append(row);
 }
 const info=normalizedInfo(result.aiInfo);
 for(const [key,label] of [['summary','AI-tekst (smaak en gerechten)'],['vivino','Vivino-score'],['price','Gevonden winkelprijs (niet je aankoopprijs)']]){
  const current=infoSnapshot?.[key]||null,proposed=info?.[key]||null;
  const same=JSON.stringify(current)===JSON.stringify(proposed);
  const usable=result.match!=='not_found'&&!!proposed&&!same;
  const row=e('div','ai-row'),head=e('label','ai-row-label'),check=e('input');
  check.type='checkbox';check.dataset.field='ai:'+key;check.disabled=!usable;check.checked=usable&&!current;
  if(usable)aiContext.infoValues[key]=proposed;
  head.append(check,e('strong','',label));row.append(head);
  const pair=e('div','ai-compare'),left=e('div','ai-value'),right=e('div','ai-value');
  left.append(e('small','','Huidig'),e('span','',describeAI(key,current)||'Leeg'));
  right.append(e('small','','Voorstel'),e('span','',describeAI(key,proposed)||'Niet gevonden'));
  if(current?.url)left.append(aiLink(current.url,'Bron ↗'));
  if(proposed?.url)right.append(aiLink(proposed.url,'Bron ↗'));
  if(same&&proposed)right.append(e('small','muted','Ongewijzigd'));
  pair.append(left,right);row.append(pair);rows.append(row);
 }
 $('aiHint').hidden=false;aiUpdateApply();
}
async function startAILookup(){
 if(aiRunning||!canEdit()||!Shared.enabled||!$('editor').open||editorSaving)return;
 if(!navigator.onLine){toast('AI werkt alleen met internet. Je kunt de wijn offline bewerken.');return}
 const snapshot=Object.fromEntries([...Object.keys(aiFields),'barcode'].map(k=>[k,$(k).value.trim()]));
 const selectedPhoto=photo,draftId=editorDraft?.id,infoSnapshot=currentAIInfo();
 if(!snapshot.name&&!snapshot.barcode&&!selectedPhoto){toast('Voeg eerst een foto, wijnnaam of barcode toe.');return}
 const seq=++aiSequence;
 aiContext=null;aiRunning=true;aiButtons();$('aiRows').replaceChildren();$('aiSources').replaceChildren();
 $('aiSourcePanel').hidden=true;$('aiHint').hidden=true;$('aiApply').disabled=true;
 $('aiStatus').textContent='Wijninformatie ophalen bij Mistral… Dit kan even duren.';
 $('aiReview').showModal();$('aiReview').scrollTop=0;
 try{
  const result=await Shared.aiLookup(snapshot,await aiPhoto(selectedPhoto));
  if(seq!==aiSequence||!$('aiReview').open||editorDraft?.id!==draftId)return;
  aiRender(result,snapshot,draftId,infoSnapshot);
 }catch(err){
  if(seq===aiSequence&&$('aiReview').open)$('aiStatus').textContent=err.message||'AI-opzoeken mislukt.';
 }finally{aiRunning=false;aiButtons()}
}
$('aiRows').addEventListener('change',aiUpdateApply);
$('aiReview').addEventListener('close',()=>{if(!$('aiReview').open){aiSequence++;aiContext=null}});
$('aiApply').onclick=()=>{
 const ctx=aiContext;
 if(!ctx||!canEdit()||!$('editor').open||editorDraft?.id!==ctx.draftId||editorSaving){$('aiStatus').textContent='Open het wijnformulier opnieuw als beheerder.';return}
 const selected=[...$('aiRows').querySelectorAll('input:checked')].map(c=>c.dataset.field);
 if(!selected.length)return;
 const currentInfo=currentAIInfo();
 if(selected.some(k=>k.startsWith('ai:')?JSON.stringify(currentInfo?.[k.slice(3)]||null)!==JSON.stringify(ctx.infoSnapshot?.[k.slice(3)]||null):$(k).value.trim()!==ctx.snapshot[k])){$('aiStatus').textContent='Er zijn gegevens gewijzigd. Sluit dit venster en haal de informatie opnieuw op.';return}
 const newInfo={...currentInfo};let changedInfo=false;
 for(const k of selected){
  if(k.startsWith('ai:')){const sub=k.slice(3);if(Object.hasOwn(ctx.infoValues,sub)){newInfo[sub]=ctx.infoValues[sub];changedInfo=true}}
  else if(Object.hasOwn(ctx.values,k))$(k).value=ctx.values[k];
 }
 if(changedInfo){editorAIInfo=normalizedInfo(newInfo);renderEditorAIInfo()}
 void persistDraft();$('aiReview').close();toast('Voorstellen overgenomen. Controleer en druk op Wijn opslaan.');
};
$('editorAI').onclick=startAILookup;
$('detailAI').onclick=()=>{
 if(!canEdit()||!Shared.enabled||aiRunning)return;
 const w=wines.find(x=>x.id===viewing);if(!w)return;
 if(editorDraft&&editorDraft.original?.id!==w.id){toast('Rond eerst het openstaande concept af of verwijder het.');return}
 if(!navigator.onLine){toast('AI werkt alleen met internet.');return}
 if(!w.name&&!w.barcode&&!w.photo)return;
 $('detail').close();openEditor(w);
 if($('editor').open&&editing===w.id)void startAILookup();
};
init();
