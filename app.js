/*
 * Parking moto Paris
 *
 * Principe : on télécharge une fois tous les emplacements moto de Paris
 * (environ 6 300), puis les distances sont calculées dans le navigateur.
 * Tant qu'aucun guidage n'est lancé, la position n'est transmise à aucun service
 * de données. Le guidage (guidage.js) l'envoie à l'IGN pour calculer l'itinéraire.
 */
'use strict';

// ---------- Configuration ----------

const DATASET_URL = 'https://opendata.paris.fr/api/explore/v2.1/catalog/datasets/'
  + 'stationnement-voie-publique-emplacements/exports/json';

// Régimes ouverts aux motos. "2RM" vise les bornes de recharge Bélib' 2RM.
const DATASET_FILTER = 'regpar like "Motos payant" or regpar like "2RM" '
  + 'or (regpri="2 ROUES" and regpar="Mixte")';

const DATASET_FIELDS = 'regpar,plarel,numvoie,compnumvoie,typevoie,nomvoie,arrond,datereleve,geo_point_2d';

const CACHE_KEY = 'parking-moto-v1';
const CACHE_MAX_AGE_MS = 24 * 60 * 60 * 1000;

const GEOCODING_URL = 'https://data.geopf.fr/geocodage/search';
const PARIS_INSEE_CODE = '75056';
const ZONES_PREFERENCE_KEY = 'parking-moto-zones';

const PARIS_CENTER = [48.8566, 2.3422];
const LIST_SIZE = 15;
const OUTSIDE_PARIS_M = 2000; // au-delà, on considère l'utilisateur hors de Paris
const MIN_MOVE_M = 20;        // évite de recalculer pour le bruit du GPS

const STREET_TYPES = {
  R: 'Rue', AV: 'Avenue', BD: 'Boulevard', PL: 'Place', QU: 'Quai', VLA: 'Villa', PAS: 'Passage',
  ALL: 'Allée', SQ: 'Square', RTE: 'Route', CRS: 'Cours', IMP: 'Impasse', CITE: 'Cité',
  VOI: 'Voie',
};
const SMALL_WORDS = new Set(['de', 'du', 'des', 'la', 'le', 'les', 'et', 'au', 'aux', 'à', 'en', 'sur']);

// ---------- État ----------

const state = {
  spots: [],
  origin: null,        // { lat, lon, live, label } : point autour duquel on cherche
  position: null,      // dernière position GPS connue
  follow: false,       // vrai si la recherche suit le GPS ("Autour de moi")
  centerNext: false,   // vrai s'il faut centrer la carte à la prochaine position
  selected: null,
  userChose: false,    // vrai si l'utilisateur a choisi un emplacement lui-même
  watchId: null,       // suivi GPS en cours
  picking: false,      // vrai pendant "Choisir un point"
  zones: null,         // { radius, centers } : zones de vigilance
  zonesVisible: true,
};

const $ = (id) => document.getElementById(id);
const setStatus = (text) => { $('status').textContent = text; };

// ---------- Données ----------

/** "AV DES" + "GOBELINS" devient "Avenue des Gobelins". */
function formatStreet(type, name) {
  const words = `${type || ''} ${name || ''}`.trim().toLowerCase()
    .replace(/' /g, "'")
    .split(/\s+/);
  const expanded = STREET_TYPES[words[0].toUpperCase()];
  return words.map((word, i) => {
    if (i === 0 && expanded) return expanded;
    if (i > 0 && SMALL_WORDS.has(word)) return word;
    if (i > 0 && /^(i{2,3}|iv|vi{1,3}|ix|x[iv]+)$/.test(word)) return word.toUpperCase(); // Henri IV
    // Majuscule au début et après un tiret ou une apostrophe, sauf pour "d'" et "l'"
    return word.replace(/(^|[-'])(\p{L})/gu, (_, sep, c) => sep + c.toUpperCase())
      .replace(/^([DL])'/, (m) => (i > 0 ? m.toLowerCase() : m));
  }).join(' ');
}

/** Convertit une ligne de Paris Data en objet utilisé par l'app. */
function toSpot(row) {
  // Champ libre : tantôt "BIS", tantôt "angle rue X", tantôt "Travaux du ... au ..."
  const extra = (row.compnumvoie || '').replace(/\*+/g, '').trim();
  const isSuffix = /^(bis|ter|quater)$/i.test(extra);
  const number = row.numvoie ? `${row.numvoie}${isSuffix ? ` ${extra.toLowerCase()}` : ''} ` : '';
  return {
    lat: row.geo_point_2d.lat,
    lon: row.geo_point_2d.lon,
    places: row.plarel || 0,
    street: number + formatStreet(row.typevoie, row.nomvoie),
    district: row.arrond,
    regime: row.regpar,
    surveyYear: Number((row.datereleve || '').slice(0, 4)) || null,
    detail: !isSuffix && /\p{L}{3}/u.test(extra) ? extra : '',
  };
}

async function downloadSpots() {
  const params = new URLSearchParams({ where: DATASET_FILTER, select: DATASET_FIELDS });
  const response = await fetch(`${DATASET_URL}?${params}`);
  if (!response.ok) throw new Error(`Paris Data a répondu ${response.status}`);
  const rows = await response.json();
  const spots = rows.filter((row) => row.geo_point_2d).map(toSpot);
  if (!spots.length) throw new Error('Paris Data n\'a renvoyé aucun emplacement');
  try {
    localStorage.setItem(CACHE_KEY, JSON.stringify({ savedAt: Date.now(), spots }));
  } catch { /* stockage plein ou désactivé : l'app fonctionne sans cache */ }
  return spots;
}

function readCache() {
  try {
    const cache = JSON.parse(localStorage.getItem(CACHE_KEY));
    return cache?.spots?.length ? cache : null;
  } catch {
    return null;
  }
}

/** Affiche le cache tout de suite s'il existe, et le rafraîchit s'il a plus d'un jour. */
async function loadSpots() {
  $('btn-retry').hidden = true;
  const cache = readCache();
  if (cache) {
    showSpots(cache.spots);
    if (Date.now() - cache.savedAt < CACHE_MAX_AGE_MS) return;
  } else {
    setStatus('Chargement des emplacements. La première fois peut prendre une quinzaine de secondes.');
  }
  try {
    showSpots(await downloadSpots());
  } catch (error) {
    console.error(error);
    if (cache) return; // on garde les données déjà affichées
    setStatus('Impossible de charger les emplacements. Vérifie ta connexion.');
    $('btn-retry').hidden = false;
  }
}

function showSpots(spots) {
  state.spots = spots;
  // Après un rafraîchissement, on retrouve la sélection parmi les nouveaux objets
  if (state.selected) {
    const { lat, lon } = state.selected;
    state.selected = spots.find((s) => s.lat === lat && s.lon === lon) || null;
    if (!state.selected) state.userChose = false;
  }
  drawSpots();
  refresh();
  if (!state.origin) setStatus(`${spots.length.toLocaleString('fr-FR')} emplacements moto à Paris.`);
}

// ---------- Textes ----------

const formatDistance = (m) => (m < 1000
  ? `${Math.round(m / 10) * 10} m`
  : `${(m / 1000).toLocaleString('fr-FR', { maximumFractionDigits: 1 })} km`);

const formatPlaces = (n) => (n ? `${n} place${n > 1 ? 's' : ''}` : 'Nombre inconnu');

function formatDistrict({ district, lon }) {
  if (district >= 1 && district <= 20) return district === 1 ? '1er arrondissement' : `${district}e arrondissement`;
  return lon < 2.35 ? 'Bois de Boulogne' : 'Bois de Vincennes';
}

function formatRegime(regime) {
  if (/rotatif/i.test(regime)) return 'Payant rotatif';
  if (/payant mixte/i.test(regime)) return 'Payant mixte';
  if (/2RM/.test(regime)) return 'Recharge électrique';
  return 'Vélos et motos';
}

// ---------- Carte ----------

const map = L.map('map', { preferCanvas: true, zoomControl: false }).setView(PARIS_CENTER, 13);
L.control.zoom({ position: 'topright', zoomInTitle: 'Zoomer', zoomOutTitle: 'Dézoomer' }).addTo(map);
L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', {
  maxZoom: 19,
  attribution: '© <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>',
}).addTo(map);

const zoneLayer = L.layerGroup();
const spotLayer = L.layerGroup().addTo(map);
const markers = new Map(); // emplacement -> point sur la carte
let originMarker = null;

const cssColor = (name) => getComputedStyle(document.documentElement).getPropertyValue(name).trim();

/** Plus l'emplacement a de places, plus le point est gros ; réduit quand on dézoome. */
function spotRadius(spot) {
  const zoomFactor = Math.min(1, Math.max(0.3, (map.getZoom() - 11) / 5));
  return Math.min(14, 4 + Math.sqrt(spot.places) * 1.4) * zoomFactor;
}

function spotStyle(spot) {
  const isSelected = spot === state.selected;
  return {
    radius: isSelected ? Math.max(9, spotRadius(spot) + 2) : spotRadius(spot),
    fillColor: cssColor(isSelected ? '--spot-selected' : '--spot'),
    fillOpacity: isSelected ? 1 : 0.8,
    color: cssColor('--ground'),
    weight: isSelected ? 3 : 1,
  };
}

function drawSpots() {
  spotLayer.clearLayers();
  markers.clear();
  for (const spot of state.spots) {
    const marker = L.circleMarker([spot.lat, spot.lon], { ...spotStyle(spot), bubblingMouseEvents: false });
    marker.on('click', (event) => {
      // En mode "Choisir un point", un clic sur un emplacement compte comme un clic sur la carte
      if (guide.active) return;
      if (state.picking) searchAround(event.latlng.lat, event.latlng.lng);
      else chooseSpot(spot);
    });
    markers.set(spot, marker);
    spotLayer.addLayer(marker);
  }
}

function restyleSpot(spot) {
  const marker = markers.get(spot);
  if (!marker) return;
  const style = spotStyle(spot);
  marker.setStyle(style).setRadius(style.radius);
}

function drawOrigin() {
  originMarker?.remove();
  originMarker = L.circleMarker([state.origin.lat, state.origin.lon], {
    radius: 8, weight: 3, color: '#fff', fillColor: cssColor('--me'), fillOpacity: 1, interactive: false,
  }).addTo(map);
}

// ---------- Zones de vigilance ----------

/** zones.json est produit par outils/construire_zones.py. */
async function loadZones() {
  try {
    const response = await fetch('zones.json');
    if (!response.ok) throw new Error(`zones.json : ${response.status}`);
    const data = await response.json();
    state.zones = { radius: data.rayon_m, centers: data.zones };
    drawZones();
  } catch (error) {
    console.error(error); // l'app reste utilisable sans les zones
  }
}

function drawZones() {
  zoneLayer.clearLayers();
  if (!state.zones || !state.zonesVisible) return;
  for (const center of state.zones.centers) {
    L.circle(center, {
      radius: state.zones.radius, interactive: false, weight: 1.5,
      color: cssColor('--zone'), fillColor: cssColor('--zone'), fillOpacity: 0.16,
    }).addTo(zoneLayer);
  }
  zoneLayer.addTo(map).eachLayer((circle) => circle.bringToBack());
}

// ---------- Sélection et liste ----------

function selectSpot(spot) {
  const previous = state.selected;
  state.selected = spot;
  if (previous) restyleSpot(previous);
  if (spot) {
    restyleSpot(spot);
    markers.get(spot)?.bringToFront();
  }
  renderSelected();
  for (const row of document.querySelectorAll('.row')) {
    row.setAttribute('aria-current', String(row.spot === spot));
  }
}

/** Sélection faite par l'utilisateur, depuis la carte ou la liste. */
function chooseSpot(spot) {
  state.userChose = true;
  selectSpot(spot);
  map.panInside([spot.lat, spot.lon], { padding: [60, 60] });
}

const distanceTo = (spot) => map.distance([state.origin.lat, state.origin.lon], [spot.lat, spot.lon]);

/** Recalcule les plus proches, puis met à jour la liste et la sélection. */
function refresh() {
  if (!state.origin || !state.spots.length) {
    renderSelected();
    return;
  }
  const nearest = state.spots
    .map((spot) => ({ spot, distance: distanceTo(spot) }))
    .sort((a, b) => a.distance - b.distance)
    .slice(0, LIST_SIZE);

  $('list').replaceChildren(...nearest.map(renderRow));
  $('nearby').hidden = false;

  if (nearest[0].distance > OUTSIDE_PARIS_M) {
    setStatus('Ce point semble hors de Paris. Les données couvrent seulement Paris.');
  } else {
    const { live, label } = state.origin;
    if (live) setStatus('Recherche autour de ta position.');
    else setStatus(label ? `Recherche près de : ${label}.` : 'Recherche autour du point choisi.');
  }

  selectSpot(state.userChose && state.selected ? state.selected : nearest[0].spot);
}

function renderRow({ spot, distance }) {
  const item = document.createElement('li');
  const row = document.createElement('button');
  row.type = 'button';
  row.className = 'row';
  row.spot = spot;
  for (const [className, text] of [
    ['row-street', spot.street],
    ['row-distance', formatDistance(distance)],
    ['row-info', `${formatPlaces(spot.places)}, ${formatRegime(spot.regime).toLowerCase()}`],
  ]) {
    const span = document.createElement('span');
    span.className = className;
    span.textContent = text;
    row.append(span);
  }
  row.addEventListener('click', () => chooseSpot(spot));
  item.append(row);
  return item;
}

function renderSelected() {
  const spot = state.selected;
  $('selected').hidden = !spot;
  if (!spot) return;

  $('sel-district').textContent = formatDistrict(spot);
  $('sel-street').textContent = spot.street;
  $('sel-places').textContent = spot.places || 'Inconnu';
  $('sel-regime').textContent = formatRegime(spot.regime);
  $('sel-distance-row').hidden = !state.origin;
  if (state.origin) $('sel-distance').textContent = formatDistance(distanceTo(spot));

  const notes = [];
  if (spot.detail) notes.push(`Indication de la Ville : ${spot.detail}.`);
  if (spot.surveyYear > 2000) notes.push(`Relevé sur place en ${spot.surveyYear}.`);
  $('sel-note').textContent = notes.join(' ');

  // Seule la destination est transmise ; ces apps utilisent leur propre géolocalisation.
  const destination = `${spot.lat},${spot.lon}`;
  $('sel-waze').href = `https://waze.com/ul?${new URLSearchParams({ ll: destination, navigate: 'yes' })}`;
  $('sel-maps').href = `https://www.google.com/maps/dir/?${new URLSearchParams({
    api: '1', destination, travelmode: 'driving',
  })}`;
}

// ---------- Position ----------

function setOrigin(lat, lon, live, label = '') {
  state.origin = { lat, lon, live, label };
  drawOrigin();
  refresh();
}

function startTracking() {
  if (state.watchId !== null) return;
  state.watchId = navigator.geolocation.watchPosition(onPosition, onPositionError, {
    enableHighAccuracy: true, timeout: 20000, maximumAge: 1000,
  });
}

function stopTracking() {
  if (state.watchId !== null) navigator.geolocation.clearWatch(state.watchId);
  state.watchId = null;
}

function onPosition({ coords }) {
  const { latitude: lat, longitude: lon, accuracy, heading } = coords;
  state.position = { lat, lon, accuracy, heading, at: Date.now() };
  if (guide.active) {
    onGuidePosition();
    return;
  }
  if (!state.follow) return;
  const moved = state.centerNext || !state.origin
    || map.distance([state.origin.lat, state.origin.lon], [lat, lon]) > MIN_MOVE_M;
  if (!moved) return;
  // On centre la carte une seule fois, pour ne pas gêner l'utilisateur qui l'explore
  if (state.centerNext) map.setView([lat, lon], 16);
  state.centerNext = false;
  setOrigin(lat, lon, true);
}

function onPositionError(error) {
  const denied = error.code === error.PERMISSION_DENIED;
  if (state.position && !denied) return; // perte de signal passagère
  stopTracking();
  state.follow = false;
  const message = denied
    ? 'Localisation refusée. Autorise-la dans le navigateur, ou cherche une adresse.'
    : 'Position introuvable. Réessaie, ou cherche une adresse.';
  if (guide.active) stopGuide(message);
  else setStatus(message);
}

/** "Autour de moi" : la liste suit le GPS et se met à jour pendant le déplacement. */
function locate() {
  setPicking(false);
  if (!navigator.geolocation) {
    setStatus('Ce navigateur ne permet pas la géolocalisation. Cherche plutôt une adresse.');
    return;
  }
  stopTracking();
  Object.assign(state, { userChose: false, follow: true, centerNext: true });
  setStatus('Recherche de ta position…');
  startTracking();
}

/** Cherche autour d'un point fixe : adresse trouvée ou point touché sur la carte. */
function searchAround(lat, lon, label = '') {
  setPicking(false);
  stopTracking();
  Object.assign(state, { userChose: false, follow: false });
  setOrigin(lat, lon, false, label);
  map.setView([lat, lon], Math.max(map.getZoom(), 16));
}

function setPicking(active) {
  state.picking = active;
  $('btn-pick').setAttribute('aria-pressed', String(active));
  $('map').classList.toggle('picking', active);
}

// ---------- Recherche d'adresse ----------

let addressTimer = null;
let addressRequest = 0;

/** Propose les adresses parisiennes correspondant au texte saisi. */
async function suggestAddresses(chooseFirst) {
  const query = $('address').value.trim();
  addressRequest += 1;
  const id = addressRequest; // ignore les réponses arrivées dans le désordre
  if (query.length < 3) {
    showSuggestions([]);
    return;
  }
  const params = new URLSearchParams({ q: query, limit: '5', autocomplete: '1', citycode: PARIS_INSEE_CODE });
  try {
    const response = await fetch(`${GEOCODING_URL}?${params}`);
    if (!response.ok) throw new Error(`L'IGN a répondu ${response.status}`);
    const { features } = await response.json();
    if (id !== addressRequest) return;
    if (chooseFirst && features.length) chooseAddress(features[0]);
    else showSuggestions(features);
    if (!features.length) setStatus('Aucune adresse trouvée à Paris.');
  } catch (error) {
    if (id !== addressRequest) return;
    console.error(error);
    setStatus('Recherche d\'adresse indisponible. Utilise « Choisir un point ».');
  }
}

function showSuggestions(features) {
  $('suggestions').hidden = !features.length;
  $('suggestions').replaceChildren(...features.map((feature) => {
    const item = document.createElement('li');
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'row';
    button.textContent = feature.properties.label;
    button.addEventListener('click', () => chooseAddress(feature));
    item.append(button);
    return item;
  }));
}

function chooseAddress({ geometry, properties }) {
  addressRequest += 1;
  showSuggestions([]);
  $('address').value = properties.label;
  $('address').blur(); // referme le clavier du téléphone
  const [lon, lat] = geometry.coordinates;
  searchAround(lat, lon, properties.label);
}

// ---------- Démarrage ----------

$('btn-locate').addEventListener('click', locate);
$('btn-retry').addEventListener('click', loadSpots);
$('btn-pick').addEventListener('click', () => {
  setPicking(!state.picking);
  if (state.picking) setStatus('Touche la carte à l\'endroit voulu.');
  else if (state.origin) refresh();
  else setStatus('');
});
$('address').addEventListener('input', () => {
  clearTimeout(addressTimer);
  addressTimer = setTimeout(suggestAddresses, 300);
});
$('search').addEventListener('submit', (event) => {
  event.preventDefault();
  clearTimeout(addressTimer);
  suggestAddresses(true);
});
try {
  state.zonesVisible = localStorage.getItem(ZONES_PREFERENCE_KEY) !== 'non';
} catch { /* stockage désactivé : zones affichées */ }
$('zones-visible').checked = state.zonesVisible;
$('zones-visible').addEventListener('change', (event) => {
  state.zonesVisible = event.target.checked;
  try {
    localStorage.setItem(ZONES_PREFERENCE_KEY, state.zonesVisible ? 'oui' : 'non');
  } catch { /* stockage désactivé : le choix vaut pour cette visite */ }
  drawZones();
});
map.on('click', (event) => {
  if (state.picking) searchAround(event.latlng.lat, event.latlng.lng);
});
map.on('zoomend', () => state.spots.forEach(restyleSpot));
matchMedia('(prefers-color-scheme: dark)').addEventListener('change', () => {
  drawZones();
  state.spots.forEach(restyleSpot);
  if (guide.route) drawRoute();
  if (state.origin && !guide.active) drawOrigin();
});

// Lancé une fois guidage.js chargé, car les deux fichiers s'appellent l'un l'autre
window.addEventListener('DOMContentLoaded', () => {
  loadZones();
  loadSpots();
  // Si la localisation a déjà été autorisée, on démarre sans attendre de clic
  navigator.permissions?.query({ name: 'geolocation' })
    .then((permission) => { if (permission.state === 'granted') locate(); })
    .catch(() => { /* API absente : le bouton suffit */ });
});
