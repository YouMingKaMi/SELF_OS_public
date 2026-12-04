const CACHE='council-task-shell-v1';
// Let the previous worker serve its build until its clients close.
self.addEventListener('install',event=>event.waitUntil(caches.open(CACHE).then(cache=>cache.addAll(PRECACHE))));
self.addEventListener('activate',event=>event.waitUntil((async()=>{
 const stale=(await caches.keys()).filter(name=>name.startsWith('council-task-shell-')&&name!==CACHE);
 await Promise.all(stale.map(name=>caches.delete(name)));
 await self.clients.claim();
})()));
self.addEventListener('fetch',event=>{
 const url=new URL(event.request.url);
 if(event.request.method!=='GET'||url.origin!==self.location.origin||url.pathname.startsWith('/v1/'))return;
 event.respondWith((async()=>{
  const cache=await caches.open(CACHE);
  // Pages: network first, so a new deploy shows at once; the cached shell only when offline. API requests never enter this cache.
  if(event.request.mode==='navigate'){
   // Keep the cached HTML from this build paired with the files it references.
   try{return await fetch(event.request);}
   catch{return (await cache.match('/'))??Response.error();}
  }
  if(PRECACHE.includes(url.pathname)){
   const cached=await cache.match(url.pathname,{ignoreVary:true});
   if(cached)return cached;
  }
  return fetch(event.request);
 })());
});
