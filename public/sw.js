const CACHE_NAME = 'cloudpool-shell-v1';
const APP_SHELL = ['/', '/index.html', '/manifest.webmanifest', '/icons/icon.svg'];

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(CACHE_NAME).then((cache) => cache.addAll(APP_SHELL)).catch(() => undefined)
  );
  self.skipWaiting();
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) => Promise.all(keys.filter((k) => k !== CACHE_NAME).map((k) => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', (event) => {
  const { request } = event;
  const url = new URL(request.url);
  if (request.method === 'POST' && url.origin === self.location.origin && url.pathname === '/share-target') {
    event.respondWith(
      storeSharedFiles(request).catch((error) => {
        console.error('Could not save shared files for CloudPool.', error);
        return new Response('CloudPool could not save the shared files. Reopen the app and try again.', {
          status: 500,
          headers: { 'Content-Type': 'text/plain; charset=utf-8' },
        });
      })
    );
    return;
  }
  if (request.method !== 'GET') return;

  // Never cache serverless API calls, OAuth callbacks, or Google API requests
  if (
    url.origin !== self.location.origin ||
    url.pathname.startsWith('/api/') ||
    url.pathname.startsWith('/functions/v1/') ||
    url.hostname.includes('googleapis.com') ||
    url.hostname.includes('accounts.google.com') ||
    url.hostname.includes('supabase.co')
  ) {
    return;
  }

  // Network-first for navigation requests so updates arrive quickly
  if (request.mode === 'navigate') {
    event.respondWith(
      fetch(request)
        .then((response) => {
          if (response.ok) {
            const copy = response.clone();
            caches.open(CACHE_NAME).then((cache) => cache.put('/index.html', copy));
          }
          return response;
        })
        .catch(() => caches.match('/index.html'))
    );
    return;
  }

  // Stale-while-revalidate for static assets
  if (url.origin === self.location.origin) {
    event.respondWith(
      caches.match(request).then((cached) => {
        const networkFetch = fetch(request)
          .then((response) => {
            if (response.ok) {
              const copy = response.clone();
              caches.open(CACHE_NAME).then((cache) => cache.put(request, copy));
            }
            return response;
          })
          .catch(() => cached || Response.error());
        return cached || networkFetch;
      })
    );
  }
});

async function storeSharedFiles(request) {
  const formData = await request.formData();
  const shared = formData.getAll('shared_files').filter((entry) => typeof entry !== 'string');
  if (shared.length === 0) {
    return new Response('No photos or videos were shared with CloudPool.', {
      status: 400,
      headers: { 'Content-Type': 'text/plain; charset=utf-8' },
    });
  }

  const db = await new Promise((resolve, reject) => {
    const openRequest = indexedDB.open('cloudpool-local', 3);
    openRequest.onupgradeneeded = () => {
      const database = openRequest.result;
      if (!database.objectStoreNames.contains('workspace')) database.createObjectStore('workspace');
      if (!database.objectStoreNames.contains('thumbnails')) database.createObjectStore('thumbnails');
      if (!database.objectStoreNames.contains('shared-files')) database.createObjectStore('shared-files');
    };
    openRequest.onsuccess = () => resolve(openRequest.result);
    openRequest.onerror = () => reject(openRequest.error || new Error('Could not open share storage.'));
  });

  await new Promise((resolve, reject) => {
    const transaction = db.transaction('shared-files', 'readwrite');
    const store = transaction.objectStore('shared-files');
    for (const entry of shared) {
      const file = entry;
      const id = crypto.randomUUID();
      store.put(
        {
          name: file.name || `shared-${id}`,
          type: file.type || 'application/octet-stream',
          lastModified: file.lastModified || Date.now(),
          blob: file,
        },
        id
      );
    }
    transaction.oncomplete = resolve;
    transaction.onerror = () => reject(transaction.error || new Error('Could not save shared files.'));
    transaction.onabort = () => reject(transaction.error || new Error('Saving shared files was interrupted.'));
  }).finally(() => db.close());

  return Response.redirect(new URL('/?shared_upload=1', self.location.origin), 303);
}
