// Do not handle SKIP_WAITING: older Folio clients send it automatically.
// Native waiting protects every open client, including those older versions.
import { precacheAndRoute } from 'workbox-precaching';
import { clientsClaim } from 'workbox-core';

precacheAndRoute(self.__WB_MANIFEST);
clientsClaim();
