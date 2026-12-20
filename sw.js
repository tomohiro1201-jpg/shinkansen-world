// This file runs as a standalone worker, even when the app lives in a subfolder.
const version='afadf130eda03ce71440'
const scope=self.registration.scope
const prefix='shinkansen-world:'+scope+'#'
const nameForBuild=prefix+version
const assets=['index.html','manifest.webmanifest','icon-180.png','icon-192.png','icon-512.png']
  .map(path=>new URL(path,scope).href)
const [index]=assets
const matchOptions={ignoreVary:true}

const hashes=["7c0d11a6a6945fe9d0adccaa8d619778e263472b2f6ff16c7655a22a1bf5826b","5cd256a11968b6d07a1a9b573f9d6cb1904782caaffcf3d2fb916fef3ca8a320","0aa8f7004d97f3eecb89b65adf701804f756ac2840c731428b0149096c517b61","2664b2b67d5dda1faf0ac3de96cfa6039a301811c2a4dbc39670e4c0ee93d042","59511d184940795434e4a8520fbc1a8ba8312b87468737b04b179c30e6d5dfb4"]
const types=[/^text\/html/i,/^application\/(?:manifest\+)?json/i,/^image\/png/i]
async function missingFiles(cache){
  // HTTP 200 and even the current build tag can survive a truncated download.
  // Only promote an update if every file is from the same complete package.
  const valid=await Promise.all(assets.map(async(url,i)=>{
    try{
      const r=await cache.match(url,matchOptions)
      if(!r?.ok||!types[Math.min(i,2)].test(r.headers.get('Content-Type')||''))return false
      const digest=await crypto.subtle.digest('SHA-256',await r.arrayBuffer())
      return Array.from(new Uint8Array(digest),b=>b.toString(16).padStart(2,'0')).join('')===hashes[i]
    }catch{return false}
  }))
  return assets.filter((url,i)=>!valid[i])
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
