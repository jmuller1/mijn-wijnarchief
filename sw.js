const CACHE='mijn-wijnarchief-v2.0.5-'+self.registration.scope;
const ASSETS=['./','./index.html','./style.css','./app.js','./config.js','./shared.js','./barcode.js','./qr.js','./zip.js','./manifest.webmanifest','./icon-192.png','./icon-512.png'];
self.addEventListener('install',e=>e.waitUntil(caches.open(CACHE).then(c=>c.addAll(ASSETS.map(a=>new Request(a,{cache:"reload"})))).then(()=>self.skipWaiting())));
self.addEventListener('activate',e=>e.waitUntil(caches.keys().then(ks=>Promise.all(ks.filter(k=>k.startsWith('mijn-wijnarchief-')&&k.endsWith(self.registration.scope)&&k!==CACHE).map(k=>caches.delete(k)))).then(()=>self.clients.claim())));
self.addEventListener('fetch',e=>{const r=e.request,u=new URL(r.url);if(r.method!=='GET'||u.origin!==location.origin||!u.href.startsWith(self.registration.scope))return;e.respondWith((async()=>{const c=await caches.open(CACHE);if(u.pathname.endsWith('/config.js')){try{const fresh=await fetch(r,{cache:'no-store'});if(fresh.ok){await c.put(r,fresh.clone());return fresh}}catch{}return (await c.match(r))||Response.error()}return r.mode==='navigate'?(await c.match('./index.html'))||fetch(r):(await c.match(r))||fetch(r)})())});

