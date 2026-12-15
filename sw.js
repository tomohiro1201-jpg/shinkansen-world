// This file runs as a standalone worker, even when the app lives in a subfolder.
const version='07dc0b5f20d813228c38'
const scope=self.registration.scope
const prefix='shinkansen-world:'+scope+'#'
const nameForBuild=prefix+version
const assets=['index.html','manifest.webmanifest','icon-180.png','icon-192.png','icon-512.png']
  .map(path=>new URL(path,scope).href)
const [index]=assets
const matchOptions={ignoreVary:true}

const marker='<meta name="train-build" content="'+version+'">'
const types=[/^text\/html/i,/^application\/(?:manifest\+)?json/i,/^image\/png/i]
async function missingFiles(cache){
  // A CDN can temporarily send yesterday’s game or an HTML error page with
  // status 200. Only accept the document that belongs to this exact worker.
  const entries=await Promise.all(assets.map(url=>cache.match(url,matchOptions)))
  const html=entries[0]
  const verified=html?.ok&&(await html.text()).includes(marker)
  return assets.filter((url,i)=>{
    const r=entries[i]
    return !r?.ok||(url===index&&!verified)||!types[Math.min(i,2)].test(r.headers.get('Content-Type')||'')
  })
}

// A failed install cannot overwrite the active build. On later checks repair
// only evicted entries, keeping the usable ones even if the network is down.
let saving
function ensureSaved(install=false){
  if(!saving)saving=(async()=>{
    const cache=await caches.open(nameForBuild)
    const files=install?assets:await missingFiles(cache)
    if(!files.length)return
    const requests=files.map(url=>new Request(url,{cache:'reload',redirect:'error'}))
    await cache.addAll(requests)
    const invalid=await missingFiles(cache)
    if(invalid.length){
      await Promise.all(invalid.map(url=>cache.delete(url,matchOptions)))
      throw new Error('Incomplete game package')
    }
  })().finally(()=>{saving=null})
  return saving
}

self.addEventListener('install',event=>{
  event.waitUntil(ensureSaved(true).catch(async error=>{
    await caches.delete(nameForBuild)
    throw error
  }).then(()=>self.skipWaiting()))
})

self.addEventListener('activate',event=>{
  event.waitUntil((async()=>{
    await self.clients.claim()
    // CacheStorage is shared by the entire origin, not just this registration.
    for(const key of await caches.keys()){
      if(key.startsWith(prefix)&&key!==nameForBuild)await caches.delete(key)
    }
  })())
})

self.addEventListener('fetch',event=>{
  const req=event.request
  if(req.method!=='GET'||req.headers.has('Range'))return
  const url=new URL(req.url)
  url.search=url.hash=''
  const asset=url.href===scope?index:url.href
  if(!assets.includes(asset))return
  event.respondWith((async()=>{
    const hit=await caches.match(asset,{cacheName:nameForBuild,...matchOptions}).catch(()=>null)
    return hit||fetch(req)
  })())
})

self.addEventListener('message',event=>{
  if(event.data?.type!=='CHECK_OFFLINE'||!event.ports[0])return
  event.waitUntil((async()=>{
    let ready=false
    try{
      await ensureSaved()
      ready=true
    }catch{}
    event.ports[0].postMessage({ready,version})
  })())
})
