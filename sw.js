const base=self.registration.scope;
const prefix='cue-assets:'+base+':', cacheName=prefix+'266492c37ee0ed1e';
const assets=["index.html","app.js","boot.js","style.css","manifest.webmanifest","icon-180.png","icon-192.png","icon-512.png","qr.js"].map(x=>new URL(x,base).href);
self.addEventListener('install',e=>e.waitUntil((async()=>{
 const c=await caches.open(cacheName);
 await c.addAll(assets.map(url=>new Request(url,{cache:'reload',credentials:'omit'})));
 await self.skipWaiting();
})()));
self.addEventListener('activate',e=>e.waitUntil((async()=>{
 for(const old of await caches.keys())if(old.startsWith(prefix)&&old!==cacheName)await caches.delete(old);
 await self.clients.claim();
})()));
self.addEventListener('fetch',e=>{
 if(e.request.method!=='GET')return;
 const u=new URL(e.request.url);u.search='';u.hash='';
 const url=u.href===base?assets[0]:u.href;
 if(!assets.includes(url))return;
 e.respondWith(caches.open(cacheName).then(c=>c.match(url)).then(r=>r||fetch(e.request)));
});
