/* Service Worker – Club D123 · DJ Request
   Zajišťuje push notifikace (i při zavřeném prohlížeči) a tap na notifikaci. */
self.addEventListener('install', (e) => {
  self.skipWaiting();
});

self.addEventListener('activate', (e) => {
  e.waitUntil(self.clients.claim());
});

self.addEventListener('push', (e) => {
  let data = {};
  try { data = e.data.json(); } catch (err) { data = { body: e.data && e.data.text() }; }
  const title = data.title || 'Club D123';
  const options = {
    body: data.body || '',
    icon: '/icons/icon-512.png',
    badge: '/icons/icon-192.png',
    tag: data.tag || 'd123',
    vibrate: [120, 40, 120],
    data: { url: data.url || '/host' },
  };
  e.waitUntil(self.registration.showNotification(title, options));
});

self.addEventListener('notificationclick', (e) => {
  e.notification.close();
  const url = (e.notification.data && e.notification.data.url) || '/host';
  e.waitUntil(
    self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then((list) => {
      for (const c of list) {
        if ('focus' in c) {
          c.navigate(url);
          return c.focus();
        }
      }
      return self.clients.openWindow(url);
    })
  );
});