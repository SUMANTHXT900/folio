// Folio service worker: Workbox precache + explicit update handshake.
//
// SKIP_WAITING is honored ONLY on user demand: updateManager attaches a
// one-shot controllerchange listener (which reloads the tab onto #/about),
// then posts this message after the user taps Update with a waiting worker
// present. Background installs still wait for all tabs to close (native
// waiting), so an auto-check can never yank a tab out from under open work.
import { cleanupOutdatedCaches, precacheAndRoute } from 'workbox-precaching';
import { clientsClaim } from 'workbox-core';

self.addEventListener('message', (event) => {
  if (event.data && event.data.type === 'SKIP_WAITING') void self.skipWaiting();
});

// Drop superseded precaches on every activate so an old chunk can never
// serve after a new worker takes control; claim clients immediately so the
// fresh worker controls open tabs right after skipWaiting.
cleanupOutdatedCaches();
precacheAndRoute(self.__WB_MANIFEST);
clientsClaim();
