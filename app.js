/*
 * Parking moto Paris
 *
 * Principe : on télécharge une fois tous les emplacements moto de Paris
 * (environ 6 300), puis les distances sont calculées dans le navigateur.
 * La position de l'utilisateur n'est donc transmise à aucun service de données.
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

const PARIS_CENTER = [48.8566, 2.3422];
const LIST_SIZE = 15;
const OUTSIDE_PARIS_M = 2000; // au-delà, on considère l'utilisateur hors de Paris
const MIN_MOVE_M = 20;        // évite de recalculer pour le bruit du GPS

const STREET_TYPES = {
  AV: 'Avenue', BD: 'Boulevard', PL: 'Place', QU: 'Quai', VLA: 'Villa', PAS: 'Passage',
  ALL: 'Allée', SQ: 'Square', RTE: 'Route', CRS: 'Cours', IMP: 'Impasse', CITE: 'Cité',
};
const SMALL_WORDS = new Set(['de', 'du', 'des', 'la', 'le', 'les', 'et', 'au', 'aux', 'à', 'en', 'sur']);

// ---------- État ----------

const state = {
  spots: [],
  origin: null,        // { lat, lon, live } : point autour duquel on cherche
  selected: null,
  userChose: false,    // vrai si l'utilisateur a choisi un emplacement lui-même
  watchId: null,       // suivi GPS en cours
  picking: false,      // vrai pendant "Choisir un point"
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
      if (state.picking) pickPoint(event.latlng);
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
    setStatus(state.origin.live ? 'Recherche autour de ta position.' : 'Recherche autour du point choisi.');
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

  // Seule la destination est transmise ; Google Maps utilise sa propre géolocalisation.
  const params = new URLSearchParams({
    api: '1', destination: `${spot.lat},${spot.lon}`, travelmode: 'driving',
  });
  $('sel-go').href = `https://www.google.com/maps/dir/?${params}`;
}

// ---------- Position ----------

function setOrigin(lat, lon, live) {
  state.origin = { lat, lon, live };
  drawOrigin();
  refresh();
}

function stopTracking() {
  if (state.watchId !== null) navigator.geolocation.clearWatch(state.watchId);
  state.watchId = null;
}

/** Démarre le suivi GPS : la liste se met à jour pendant le déplacement. */
function locate() {
  setPicking(false);
  if (!navigator.geolocation) {
    setStatus('Ce navigateur ne permet pas la géolocalisation. Utilise « Choisir un point ».');
    return;
  }
  stopTracking();
  state.userChose = false;
  setStatus('Recherche de ta position…');

  let firstFix = true;
  state.watchId = navigator.geolocation.watchPosition(({ coords }) => {
    const { latitude, longitude } = coords;
    const moved = firstFix || !state.origin
      || map.distance([state.origin.lat, state.origin.lon], [latitude, longitude]) > MIN_MOVE_M;
    if (!moved) return;
    // On centre la carte une seule fois, pour ne pas gêner l'utilisateur qui l'explore
    if (firstFix) map.setView([latitude, longitude], 16);
    firstFix = false;
    setOrigin(latitude, longitude, true);
  }, (error) => {
    if (!firstFix && error.code !== error.PERMISSION_DENIED) return; // perte de signal passagère
    stopTracking();
    setStatus(error.code === error.PERMISSION_DENIED
      ? 'Localisation refusée. Autorise-la dans le navigateur, ou utilise « Choisir un point ».'
      : 'Position introuvable. Réessaie, ou utilise « Choisir un point ».');
  }, { enableHighAccuracy: true, timeout: 20000, maximumAge: 10000 });
}

function setPicking(active) {
  state.picking = active;
  $('btn-pick').setAttribute('aria-pressed', String(active));
  $('map').classList.toggle('picking', active);
}

function pickPoint({ lat, lng }) {
  setPicking(false);
  stopTracking();
  state.userChose = false;
  setOrigin(lat, lng, false);
  map.setView([lat, lng], Math.max(map.getZoom(), 16));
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
map.on('click', (event) => { if (state.picking) pickPoint(event.latlng); });
map.on('zoomend', () => state.spots.forEach(restyleSpot));
matchMedia('(prefers-color-scheme: dark)').addEventListener('change', () => {
  state.spots.forEach(restyleSpot);
  if (state.origin) drawOrigin();
});

loadSpots();

// Si la localisation a déjà été autorisée, on démarre sans attendre de clic
navigator.permissions?.query({ name: 'geolocation' })
  .then((permission) => { if (permission.state === 'granted') locate(); })
  .catch(() => { /* API absente : le bouton suffit */ });
