const CACHE_VERSION = 'gfarm-pwa-v5-offline-inventario';
const STATIC_CACHE = `${CACHE_VERSION}-static`;

const NEVER_CACHE_PREFIXES = [
  '/api/',
  '/uploads/',
];

self.addEventListener('install',event=>{
  event.waitUntil((async()=>{
    const cache=await caches.open(STATIC_CACHE),root=await fetch('/',{cache:'no-store'});
    if(!root.ok)throw Error('Aplicativo indisponível');
    const html=await root.clone().text();
    const assets=[...new Set([...html.matchAll(/(?:src|href)=["'](\/assets\/[^"']+\.(?:js|css))["']/g)].map(m=>m[1]))];
    await cache.addAll(assets);await cache.put('/',root);await self.skipWaiting();
  })());
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys().then((keys) =>
      Promise.all(
        keys
          .filter((key) => key.startsWith('gfarm-pwa-') && key !== STATIC_CACHE)
          .map((key) => caches.delete(key))
      )
    )
  );

  self.clients.claim();
});

function shouldBypass(url, request) {
  if (request.method !== 'GET') return true;
  if (url.origin !== self.location.origin) return true;

  return NEVER_CACHE_PREFIXES.some((prefix) =>
    url.pathname.startsWith(prefix)
  );
}

self.addEventListener('fetch', (event) => {
  const request = event.request;
  const url = new URL(request.url);

  if (shouldBypass(url, request)) {
    return;
  }

  // Navigation: network first so a newly published version is preferred.
  if (request.mode === 'navigate') {
    event.respondWith(
      fetch(request, { cache: 'no-store' })
        .then((response) => {
          if (response && response.ok) {
            const copy = response.clone();
            caches.open(STATIC_CACHE).then((cache) => {
              cache.put(request, copy);
            });
          }
          return response;
        })
        .catch(async () => {
          const cached = await caches.match(request);
          if (cached) return cached;

          const root = await caches.match('/');
          if (root) return root;

          return new Response(
            'Aplicativo temporariamente indisponível.',
            {
              status: 503,
              headers: { 'Content-Type': 'text/plain; charset=utf-8' },
            }
          );
        })
    );
    return;
  }

  if(url.pathname.startsWith('/assets/')&&(request.destination==='script'||request.destination==='style')){
    event.respondWith(caches.open(STATIC_CACHE).then(async cache=>{const hit=await cache.match(request);if(hit)return hit;const res=await fetch(request);if(res.ok)await cache.put(request,res.clone());return res;}));return;
  }
  // O navegador nunca deve exibir JS/CSS antigo depois de uma atualizacao:
  // rede primeiro, cache apenas para funcionamento offline.
  if (request.destination === 'script' || request.destination === 'style') {
    event.respondWith(
      fetch(request, { cache: 'no-store' })
        .then(async (response) => {
          if (response && response.ok) {
            const cache = await caches.open(STATIC_CACHE);
            await cache.put(request, response.clone());
          }
          return response;
        })
        .catch(async () => (await caches.match(request)) || Response.error())
    );
    return;
  }

  // Manifest and icons: versioned URLs; other static assets use stale-while-revalidate.
  event.respondWith(
    caches.open(STATIC_CACHE).then(async (cache) => {
      const cached = await cache.match(request);

      const network = fetch(request)
        .then((response) => {
          if (response && response.ok) {
            cache.put(request, response.clone());
          }
          return response;
        })
        .catch(() => null);

      return cached || (await network) || fetch(request);
    })
  );
});
