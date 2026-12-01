// Folio service worker: Workbox precache + explicit update handshake.
//
// SKIP_WAITING is honored ONLY on user demand: updateManager attaches a
// one-shot controllerchange listener (which reloads the tab), then posts
// this message after the user taps Update with a waiting worker present.
// Background installs still wait for all tabs to close (native waiting), so
// an auto-check can never yank a tab out from under open work.
self.addEventListener('message', (event) => {
  if (event.data && event.data.type === 'SKIP_WAITING') void self.skipWaiting();
});
self.addEventListener('activate', (event) => {
  event.waitUntil(self.clients.claim());
});
import { precacheAndRoute } from 'workbox-precaching';
import { clientsClaim } from 'workbox-core';

precacheAndRoute(self.__WB_MANIFEST);
clientsClaim();
