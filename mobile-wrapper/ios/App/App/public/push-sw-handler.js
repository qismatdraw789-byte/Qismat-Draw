// QismatDraw Service Worker notification & push event handlers
self.addEventListener('push', function (event) {
  let payload = {
    title: 'QismatDraw Update',
    body: 'Check your live lucky draws and tickets on QismatDraw.',
    url: '/',
  };
  try {
    if (event.data) {
      const parsed = event.data.json();
      if (parsed && typeof parsed === 'object') {
        payload = {
          title: parsed.title || payload.title,
          body: parsed.body || parsed.message || payload.body,
          url: parsed.url || '/',
        };
      }
    }
  } catch (_err) {
    try {
      const text = event.data ? event.data.text() : '';
      if (text) payload.body = text;
    } catch (_e) {
      // keep fallback payload
    }
  }

  event.waitUntil(
    self.registration.showNotification(payload.title, {
      body: payload.body,
      icon: '/pwa-192x192.png?v=2',
      badge: '/favicon-48x48.png?v=2',
      data: { url: payload.url || '/' },
    })
  );
});

self.addEventListener('notificationclick', function (event) {
  event.notification.close();
  const targetUrl =
    (event.notification && event.notification.data && event.notification.data.url) || '/';

  event.waitUntil(
    self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then(function (clientList) {
      for (let i = 0; i < clientList.length; i++) {
        const client = clientList[i];
        if ('focus' in client) {
          client.focus();
          if ('navigate' in client && targetUrl !== '/') {
            return client.navigate(targetUrl);
          }
          return client;
        }
      }
      if (self.clients.openWindow) {
        return self.clients.openWindow(targetUrl);
      }
      return undefined;
    })
  );
});
