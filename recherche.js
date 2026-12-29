/*
 * Recherche d'un lieu ou d'une adresse, fiche du lieu et destinations récentes.
 *
 * Deux services se complètent, tous deux gratuits et sans clé :
 *   Photon (données OpenStreetMap) pour les lieux, les commerces et les villes ;
 *   l'IGN pour les adresses précises, et en secours si Photon ne répond pas.
 */
'use strict';

const PHOTON_URL = 'https://photon.komoot.io/api/';
const GEOCODING_URL = 'https://data.geopf.fr/geocodage';
const FRANCE_BOX = '-5.5,41.2,9.8,51.3'; // l'IGN ne calcule des itinéraires qu'en métropole
const SEARCH_DELAY_MS = 280;
const MAX_RESULTS = 8;
const RECENTS_KEY = 'gps-moto-recents';
const MAX_RECENTS = 5;

let searchTimer = 0;
let searchId = 0; // ignore les réponses arrivées dans le désordre
let results = [];

// ---------- Interrogation des services ----------

async function getJson(url, params) {
  const response = await fetch(`${url}?${new URLSearchParams(params)}`, { signal: AbortSignal.timeout(8000) });
  if (!response.ok) throw new Error(`${new URL(url).hostname} a répondu ${response.status}`);
  return response.json();
}

/** Famille d'un résultat Photon, d'après ses étiquettes OpenStreetMap. */
function photonKind({ osm_key: key, osm_value: value }) {
  if (/restaurant|fast_food|food_court/.test(value)) return 'food';
  if (/cafe|bar|pub|bakery|ice_cream/.test(value)) return 'cafe';
  if (/fuel|charging_station/.test(value)) return 'fuel';
  if (/hospital|pharmacy|clinic|doctors|dentist/.test(value)) return 'health';
  if (/hotel|hostel|guest_house|camp_site|motel/.test(value)) return 'lodging';
  if (/school|university|college|kindergarten/.test(value)) return 'school';
  if (/^(park|garden|playground|nature_reserve)$/.test(value)) return 'park';
  if (key === 'shop') return 'shop';
  if (key === 'railway' || key === 'aeroway' || /station$/.test(value)) return 'train';
  if (key === 'tourism' || key === 'historic' || /theatre|cinema|museum|library|arts_centre|tower/.test(value)) return 'culture';
  if (/^(city|town|village|suburb|quarter|hamlet|administrative|neighbourhood)$/.test(value)) return 'city';
  return key === 'amenity' || key === 'leisure' || key === 'office' ? 'service' : 'address';
}

async function searchPhoton(query, near) {
  const { features } = await getJson(PHOTON_URL, { q: query, ...near, limit: 15, lang: 'fr', bbox: FRANCE_BOX });
  return features
    .filter(({ properties: p }) => p.countrycode === 'FR' && p.osm_value !== 'bus_stop')
    .map(({ geometry, properties: p }) => {
      const street = [p.housenumber, p.street].filter(Boolean).join(' ');
      const city = [p.postcode, p.city].filter(Boolean).join(' ');
      return {
        name: p.name || street || city,
        detail: [p.name ? street : '', city || p.county || p.state].filter(Boolean).join(', '),
        lon: geometry.coordinates[0], lat: geometry.coordinates[1],
        kind: p.name ? photonKind(p) : 'address',
      };
    });
}

async function searchIgn(query, near) {
  const { features } = await getJson(`${GEOCODING_URL}/search`, {
    q: query, ...near, index: 'address', autocomplete: 1, limit: 5,
  });
  return features.map(({ geometry, properties: p }) => ({
    name: p.name || p.label,
    detail: [p.postcode, p.city].filter(Boolean).join(' '),
    lon: geometry.coordinates[0], lat: geometry.coordinates[1],
    kind: p.type === 'municipality' ? 'city' : 'address',
  }));
}

/** Cherche les lieux correspondant au texte, les plus pertinents d'abord. */
async function findPlaces(query) {
  // Centre de la carte arrondi à 1 km : suffisant pour trier, sans donner une position exacte
  const { lng, lat } = map.getCenter();
  const near = { lon: lng.toFixed(2), lat: lat.toFixed(2) };
  const isAddress = /^\d+\s*(bis|ter|quater)?[ ,]/i.test(query);
  const [photon, ign] = await Promise.allSettled([
    searchPhoton(query, near), isAddress ? searchIgn(query, near) : [],
  ]);
  let found = [...(ign.value || []), ...(photon.value || [])];
  if (!found.length && !isAddress) found = await searchIgn(query, near);
  if (!found.length && photon.status === 'rejected') throw photon.reason;

  // Un même lieu existe souvent en plusieurs exemplaires (bâtiment, quai, entrée…)
  const unique = [];
  for (const place of found) {
    const isKnown = unique.some((other) => other.name.toLowerCase() === place.name.toLowerCase()
      && (other.detail === place.detail || metersBetween(lonLat(other), lonLat(place)) < 400));
    if (!isKnown) unique.push(place);
  }
  return unique.slice(0, MAX_RESULTS);
}

/** Adresse la plus proche d'un point, ou null. */
async function addressAt(lon, lat) {
  try {
    const { features } = await getJson(`${GEOCODING_URL}/reverse`, { lon, lat, index: 'address', limit: 1 });
    return features[0]?.properties.label || null;
  } catch (error) {
    console.error(error);
    return null;
  }
}

// ---------- Champ de recherche ----------

function openSearch() {
  $('btn-cancel').hidden = false;
  setSheetSize('full');
}

function closeSearch() {
  searchId += 1;
  clearTimeout(searchTimer);
  $('query').value = '';
  $('query').blur(); // referme le clavier du téléphone
  $('btn-cancel').hidden = true;
  setFavoriteToSet(null);
  showResults(null);
  setSheetSize('open');
}

function showResults(list, message = '') {
  results = list || [];
  $('results').hidden = list === null;
  $('home-content').hidden = list !== null;
  if (list === null) return;
  if (!list.length) {
    const item = document.createElement('li');
    item.className = 'empty';
    item.textContent = message;
    $('results').replaceChildren(item);
    return;
  }
  $('results').replaceChildren(...list.map(placeRow));
}

function placeRow(place) {
  return renderRow({
    badge: kindBadge(place.kind), title: place.name, detail: place.detail,
    aside: state.position ? formatDistance(metersBetween(lonLat(state.position), lonLat(place))) : '',
    onClick: () => choosePlace(place),
  });
}

async function runSearch(chooseFirst = false) {
  const query = $('query').value.trim();
  searchId += 1;
  const id = searchId;
  if (query.length < 2) {
    showResults(null);
    return;
  }
  try {
    const found = await findPlaces(query);
    if (id !== searchId) return;
    if (chooseFirst && found.length) choosePlace(found[0]);
    else showResults(found, 'Aucun lieu trouvé. Essaie avec la ville ou le code postal.');
  } catch (error) {
    if (id !== searchId) return;
    console.error(error);
    showResults([], 'Recherche indisponible. Vérifie ta connexion, puis réessaie.');
  }
}

$('query').addEventListener('focus', openSearch);
$('query').addEventListener('input', () => {
  clearTimeout(searchTimer);
  searchTimer = setTimeout(runSearch, SEARCH_DELAY_MS);
});
$('search').addEventListener('submit', (event) => {
  event.preventDefault();
  clearTimeout(searchTimer);
  if (results.length && !$('results').hidden) choosePlace(results[0]);
  else runSearch(true);
});
$('btn-cancel').addEventListener('click', closeSearch);

// ---------- Récents (gardés dans ce navigateur seulement) ----------

function addRecent({ name, detail, lon, lat, kind }) {
  const others = (store.get(RECENTS_KEY) || []).filter((place) => place.name !== name || place.detail !== detail);
  store.set(RECENTS_KEY, [{ name, detail, lon, lat, kind }, ...others].slice(0, MAX_RECENTS));
  renderRecents();
}

function renderRecents() {
  const recents = store.get(RECENTS_KEY) || [];
  $('recents').hidden = !recents.length;
  $('recents-list').replaceChildren(...recents.map(placeRow));
}

$('btn-clear-recents').addEventListener('click', () => {
  store.set(RECENTS_KEY, []);
  renderRecents();
});

// ---------- Fiche d'un lieu ----------

/** Lieu choisi dans la recherche ou les récents. */
function choosePlace(place) {
  const favorite = favoriteToSet; // closeSearch l'oublie
  closeSearch();
  if (favorite) {
    saveFavorite(favorite, place);
    return;
  }
  addRecent(place);
  openPlace(place);
  showPoint(place.lon, place.lat, place.kind === 'city' ? 12.5 : 16);
}

function openPlace(place) {
  resetMap();
  setFollowMe(false);
  state.place = place;
  setTargetPin(place);
  renderPlace();
  showView('place');
  if (place.detail) return;
  // Lieu touché sur la carte : on cherche son adresse
  addressAt(place.lon, place.lat).then((address) => {
    place.detail = address || 'Adresse inconnue';
    if (state.place === place) renderPlace();
  });
}

function renderPlace() {
  const { place } = state;
  const distance = state.position ? formatDistance(metersBetween(lonLat(state.position), lonLat(place))) : '';
  $('place-name').textContent = place.name;
  $('place-detail').textContent = [place.detail || 'Recherche de l\'adresse…', distance].filter(Boolean).join(' · ');
  $('btn-park-there').hidden = !isInParis(place);
  // Seule la destination est transmise ; ces apps utilisent leur propre géolocalisation
  const destination = `${place.lat},${place.lon}`;
  $('link-waze').href = `https://waze.com/ul?${new URLSearchParams({ ll: destination, navigate: 'yes' })}`;
  $('link-maps').href = `https://www.google.com/maps/dir/?${new URLSearchParams({ api: '1', destination, travelmode: 'driving' })}`;
}

function closePlace() {
  resetMap();
  showView('home');
}

$('btn-route').addEventListener('click', () => previewRoute(state.place));
// Le calcul part dès que la souris ou le doigt arrive sur le bouton : au clic, il est souvent prêt
for (const type of ['pointerenter', 'pointerdown']) {
  $('btn-route').addEventListener(type, () => {
    if (state.position && state.place) fetchRoute(state.position, state.place).catch(() => { /* signalé au clic */ });
  });
}
$('btn-park-there').addEventListener('click', () => openNearby('parking', state.place));
