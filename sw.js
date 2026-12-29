/*
 * Garde dans le navigateur les fichiers de l'app, pour ne pas les redemander à chaque ouverture.
 *
 * Seuls les fichiers de ce site appelés avec « ?v= » sont concernés : quand index.html demande
 * une nouvelle version, elle est téléchargée et remplace l'ancienne. Tout le reste (la page
 * elle-même, la carte, les itinéraires…) passe par le réseau comme d'habitude.
 */
'use strict';

const CACHE = 'gps-moto';

self.addEventListener('fetch', (event) => {
  const url = new URL(event.request.url);
  if (event.request.method !== 'GET' || url.origin !== location.origin || !url.searchParams.has('v')) return;
  event.respondWith(cachedFile(event.request));
});

async function cachedFile(request) {
  const cache = await caches.open(CACHE);
  const known = await cache.match(request);
  if (known) return known;
  const response = await fetch(request);
  if (response.ok) {
    await cache.delete(request, { ignoreSearch: true }); // l'ancienne version de ce fichier
    await cache.put(request, response.clone());
  }
  return response;
}
