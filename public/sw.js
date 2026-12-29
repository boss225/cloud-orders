const CACHE_NAME = 'cloud-order-v7';
const ASSETS_TO_CACHE = [
  '/manifest.json',
  '/logo.png',
  '/icons/icon-192x192.png',
  '/icons/icon-512x512.png',
  '/icons/apple-touch-icon.png',
  '/favicon.ico',
];

const isLocalhost = () =>
  self.location.hostname === 'localhost' || self.location.hostname === '127.0.0.1';

self.addEventListener('install', (event) => {
  if (!isLocalhost()) {
    event.waitUntil(
      caches.open(CACHE_NAME).then((cache) => cache.addAll(ASSETS_TO_CACHE)),
    );
  }
  self.skipWaiting();
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys().then((keys) =>
      Promise.all(
        keys.map((key) => {
          if (isLocalhost() || key !== CACHE_NAME) {
            return caches.delete(key);
          }
        }),
      ),
    ),
  );
  self.clients.claim();
});

self.addEventListener('fetch', (event) => {
  if (event.request.method !== 'GET') return;
  if (isLocalhost()) return;

  let url;
  try {
    url = new URL(event.request.url);
  } catch {
    return;
  }

  // Không bao giờ can thiệp request cross-origin (đặc biệt là Firestore Listen/channel streaming)
  if (url.origin !== self.location.origin) {
    return;
  }

  if (
    url.pathname.startsWith('/_next/') ||
    url.pathname.startsWith('/api/') ||
    url.href.includes('webpack')
  ) {
    return;
  }

  // Điều hướng HTML: luôn ưu tiên mạng (network-first) để tránh nạp HTML cũ lệch chunk/ngày
  if (event.request.mode === 'navigate') {
    event.respondWith(
      fetch(event.request).catch(() => caches.match(event.request).then((res) => res || Response.error())),
    );
    return;
  }

  event.respondWith(
    caches.match(event.request).then((cachedResponse) => {
      const fetchPromise = fetch(event.request)
        .then((networkResponse) => {
          if (
            networkResponse &&
            networkResponse.status === 200 &&
            networkResponse.type === 'basic'
          ) {
            const responseToCache = networkResponse.clone();
            caches.open(CACHE_NAME).then((cache) => {
              cache.put(event.request, responseToCache);
            });
          }
          return networkResponse;
        })
        .catch(() => cachedResponse || Response.error());

      return cachedResponse || fetchPromise;
    }),
  );
});

self.addEventListener('push', (event) => {
  let data = {};
  try {
    data = event.data ? event.data.json() : {};
  } catch {
    data = {
      title: 'Nhận tiền chuyển khoản',
      body: event.data ? event.data.text() : '',
    };
  }

  const title = data.title || 'Nhận tiền chuyển khoản';
  const options = {
    body: data.body || '',
    icon: '/icons/icon-192x192.png',
    badge: '/icons/icon-192x192.png',
    tag: data.tag || `bank-payment-${Date.now()}`,
    renotify: true,
    vibrate: [150, 80, 150],
    data: {
      url: data.url || '/admin/invoice',
      eventId: data.eventId || null,
      amount: data.amount ?? null,
      orderCode: data.orderCode || null,
      bank: data.bank || null,
      customerLabel: data.customerLabel || null,
    },
  };

  event.waitUntil(
    Promise.all([
      self.registration.showNotification(title, options),
      self.clients
        .matchAll({ type: 'window', includeUncontrolled: true })
        .then((clients) => {
          clients.forEach((client) => {
            client.postMessage({ type: 'BANK_PUSH_RECEIVED', payload: data });
          });
        })
        .catch(() => undefined),
    ]),
  );
});

self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  const notifData = event.notification?.data || {};
  const targetUrl = notifData.url || '/admin/invoice';
  const fullTarget = new URL(targetUrl, self.location.origin).href;

  event.waitUntil(
    self.clients
      .matchAll({ type: 'window', includeUncontrolled: true })
      .then((clients) => {
        for (const client of clients) {
          if (client.url.startsWith(self.location.origin) && 'focus' in client) {
            if ('navigate' in client && client.url !== fullTarget) {
              return client.navigate(fullTarget).then((c) => {
                c?.postMessage({ type: 'BANK_PUSH_FOCUS', payload: notifData });
                return c?.focus();
              });
            }
            client.postMessage({ type: 'BANK_PUSH_FOCUS', payload: notifData });
            return client.focus();
          }
        }
        if (self.clients.openWindow) {
          return self.clients.openWindow(fullTarget);
        }
      }),
  );
});
