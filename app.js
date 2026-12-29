/*
 * GPS moto : état commun, panneau, position et démarrage.
 *
 * Les autres fichiers :
 *   fond.js        dessin du fond de carte
 *   carte.js       carte, calques et gestes
 *   recherche.js   recherche de lieux, fiche d'un lieu, récents
 *   favoris.js     adresses Maison et Travail
 *   proches.js     les 5 plus proches : liste, pastilles et choix
 *   places.js      places moto de Paris
 *   stations.js    stations-service et prix des carburants
 *   photo.js       photo d'une place moto et passage à la suivante
 *   votes.js       vote sur place : cet emplacement existe ?
 *   itineraire.js  calcul et aperçu d'un itinéraire
 *   pluie.js       pluie prévue sur le trajet
 *   conduite.js    caméra qui suit la moto
 *   guidage.js     consignes, annonces et alertes pendant le trajet
 */
'use strict';

// ---------- Configuration ----------

const PARIS_CENTER = [2.3422, 48.8566]; // [longitude, latitude]
const PARIS_RADIUS_M = 12000;           // les places moto sont connues dans ce rayon
const M_PER_DEG = 111320;               // mètres par degré de latitude
const WIDE_PX = 760;                    // au-delà, le panneau est à gauche et non en bas
const FRESH_POSITION_MS = 60000;        // au-delà, on vérifie la position en arrière-plan
const USABLE_POSITION_MS = 15 * 60000;  // au-delà, on attend une nouvelle position
const ZONES_PREFERENCE_KEY = 'parking-moto-zones';

// ---------- État ----------

/*
 * Un "lieu" est toujours { name, detail, lon, lat, kind }.
 * Une place moto est un lieu avec en plus spot : { places, regime, note }.
 */
const state = {
  position: null,      // dernière position GPS : { lat, lon, accuracy, speed, heading, at }
  watchId: null,       // suivi GPS en cours
  waiting: [],         // promesses en attente d'une première position
  followMe: false,     // vrai si la carte reste centrée sur la position
  place: null,         // lieu dont la fiche est ouverte
  spots: [],           // toutes les places moto de Paris, chargées à la demande
  zones: null,         // { radius, centers } : zones de vigilance
  zonesVisible: true,
};

const $ = (id) => document.getElementById(id);
const isWide = () => innerWidth >= WIDE_PX;

// ---------- Outils ----------

/** Distance en mètres entre deux points [lon, lat], précise à l'échelle d'une ville. */
function metersBetween(a, b) {
  const dx = (b[0] - a[0]) * M_PER_DEG * Math.cos((a[1] * Math.PI) / 180);
  const dy = (b[1] - a[1]) * M_PER_DEG;
  return Math.hypot(dx, dy);
}

/** Cap en degrés pour aller d'un point à un autre (0 = nord, 90 = est). */
function bearingBetween(a, b) {
  const dx = (b[0] - a[0]) * Math.cos((a[1] * Math.PI) / 180);
  return (Math.atan2(dx, b[1] - a[1]) * 180) / Math.PI;
}

const lonLat = ({ lon, lat }) => [lon, lat];
const isInParis = (place) => metersBetween(PARIS_CENTER, lonLat(place)) < PARIS_RADIUS_M;

function formatDistance(m) {
  if (m < 1000) return `${Math.round(m / 10) * 10} m`;
  const digits = m < 20000 ? 1 : 0;
  return `${(m / 1000).toLocaleString('fr-FR', { maximumFractionDigits: digits })} km`;
}

function formatDuration(seconds) {
  const minutes = Math.max(1, Math.round(seconds / 60));
  if (minutes < 60) return `${minutes} min`;
  return `${Math.floor(minutes / 60)} h ${String(minutes % 60).padStart(2, '0')}`;
}

const formatArrival = (seconds) => new Date(Date.now() + seconds * 1000)
  .toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' });

/** Stockage du navigateur ; il peut être plein ou désactivé, l'app marche alors sans. */
const store = {
  get(key) {
    try { return JSON.parse(localStorage.getItem(key)); } catch { return null; }
  },
  set(key, value) {
    try { localStorage.setItem(key, JSON.stringify(value)); } catch { /* rien à faire */ }
  },
};

/** Ligne cliquable d'une liste : pastille, titre, détail et valeur à droite (en vert si best). */
function renderRow({ badge, title, detail, aside, best = false, onClick }) {
  const item = document.createElement('li');
  const button = document.createElement('button');
  button.type = 'button';
  button.className = 'row';
  const text = (className, content) => {
    const span = document.createElement('span');
    span.className = className;
    span.textContent = content;
    return span;
  };
  const label = document.createElement('span');
  label.className = 'row-text';
  label.append(text('row-title', title), text('row-detail', detail || ''));
  button.append(badge, label, text(best ? 'row-aside best' : 'row-aside', aside || ''));
  button.addEventListener('click', onClick);
  item.append(button);
  return item;
}

/** Pastille colorée d'une famille de lieux, identique à celle de la carte. */
function kindBadge(name) {
  const { color, path } = PLACE_KINDS[name] || PLACE_KINDS.address;
  const badge = document.createElement('span');
  badge.className = 'badge';
  badge.style.background = color;
  badge.innerHTML = `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="${path}"/></svg>`;
  return badge;
}

let toastTimer = 0;

function toast(message) {
  $('toast').textContent = message;
  $('toast').hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { $('toast').hidden = true; }, 5000);
}

// ---------- Panneau ----------

/** Affiche une vue du panneau : home, place, nearby, route, nav ou options. */
function showView(name) {
  document.body.dataset.view = name;
  for (const view of document.querySelectorAll('.view')) view.hidden = view.dataset.name !== name;
  setSheetSize('open');
}

/** compact : titre seul ; open : hauteur du contenu ; full : presque tout l'écran. */
function setSheetSize(size) {
  $('sheet').dataset.size = size;
}

const CLOSE_VIEW = {
  place: () => closePlace(),
  nearby: () => closeNearby(),
  route: () => closeRoute(),
  options: () => showView(guide.active ? 'nav' : 'home'),
};
for (const button of document.querySelectorAll('[data-close]')) {
  button.addEventListener('click', () => CLOSE_VIEW[document.body.dataset.view]());
}

/** Glisser le panneau vers le bas le réduit, vers le haut l'agrandit. */
function setUpSheetGesture() {
  const sheet = $('sheet');
  let startY = null;
  let moved = 0;
  sheet.addEventListener('pointerdown', (event) => {
    if (isWide() || !event.target.closest('.grabber, .view-head, .nav-head') || event.target.closest('.close, .btn')) return;
    startY = event.clientY;
    moved = 0;
  });
  window.addEventListener('pointermove', (event) => {
    if (startY === null) return;
    moved = event.clientY - startY;
    sheet.style.transition = 'none';
    sheet.style.transform = `translateY(${Math.max(-24, moved)}px)`;
  });
  const end = () => {
    if (startY === null) return;
    startY = null;
    sheet.style.transition = '';
    sheet.style.transform = '';
    if (moved > 40) setSheetSize('compact');
    if (moved < -24) setSheetSize('open');
  };
  window.addEventListener('pointerup', end);
  window.addEventListener('pointercancel', end);
  $('grabber').addEventListener('click', () => {
    if (Math.abs(moved) < 6) setSheetSize(sheet.dataset.size === 'compact' ? 'open' : 'compact');
  });
}

/** Transmet la taille des panneaux au CSS, pour placer les boutons autour. */
function watchPanelSizes() {
  const update = () => {
    const root = document.documentElement.style;
    root.setProperty('--sheet-height', `${$('sheet').offsetHeight}px`);
    root.setProperty('--banner-height', `${$('banner').offsetHeight}px`);
  };
  const observer = new ResizeObserver(update);
  observer.observe($('sheet'));
  observer.observe($('banner'));
}

// ---------- Position ----------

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

/**
 * Renvoie la position, tout de suite si elle est connue. Si elle date un peu, on relance le GPS
 * sans attendre : l'aperçu se corrige tout seul si l'on a bougé (voir onPosition).
 */
function ensurePosition() {
  const { position } = state;
  const age = position ? Date.now() - position.at : Infinity;
  if (age < USABLE_POSITION_MS) {
    if (age > FRESH_POSITION_MS) { stopTracking(); startTracking(); }
    return Promise.resolve(position);
  }
  if (!navigator.geolocation) {
    return Promise.reject(new Error('Ce navigateur ne permet pas la géolocalisation.'));
  }
  // On relance le suivi : un ordinateur immobile ne renvoie plus rien après la première position
  if (!state.waiting.length) stopTracking();
  startTracking();
  // En parallèle, une position approximative : elle arrive en général bien avant la précise
  navigator.geolocation.getCurrentPosition((fix) => {
    if (!state.waiting.length) return; // la précise est déjà là
    onPosition(fix);
    state.position.approximate = true;
  }, () => { /* on attend la précise */ }, { enableHighAccuracy: false, maximumAge: 5 * 60000, timeout: 10000 });
  return new Promise((resolve, reject) => { state.waiting.push({ resolve, reject }); });
}

function onPosition({ coords }) {
  const { latitude: lat, longitude: lon, accuracy, heading } = coords;
  const previous = state.position;
  const at = Date.now();
  let { speed } = coords; // en m/s, absent sur certains appareils : on le déduit alors
  if (!Number.isFinite(speed)) {
    // Passer d'une position approximative à la précise n'est pas un déplacement
    const seconds = previous && !previous.approximate ? (at - previous.at) / 1000 : 0;
    if (seconds > 0.2 && seconds < 5) {
      const raw = metersBetween(lonLat(previous), [lon, lat]) / seconds;
      speed = previous.speed + (raw - previous.speed) * 0.35; // lissé : l'écart du GPS fait sauter la valeur
    } else {
      speed = previous && seconds > 0 && seconds <= 0.2 ? previous.speed : 0;
    }
  }
  state.position = {
    lat, lon, accuracy, speed, at, heading: Number.isFinite(heading) ? heading : null,
  };
  for (const { resolve } of state.waiting.splice(0)) resolve(state.position);
  if (guide.active) {
    onGuidePosition();
    return;
  }
  drawMe();
  checkPreviewStart(state.position);
  checkNearbyStart(state.position);
  if (state.followMe) showPoint(lon, lat, map.getZoom());
}

function onPositionError(error) {
  const denied = error.code === error.PERMISSION_DENIED;
  if (state.position && !denied) { // perte de signal passagère : on garde la dernière position
    for (const { resolve } of state.waiting.splice(0)) resolve(state.position);
    return;
  }
  stopTracking();
  setFollowMe(false);
  const message = denied
    ? 'Localisation refusée. Autorise-la pour ce site dans les réglages du navigateur.'
    : 'Position introuvable. Réessaie à l\'extérieur ou près d\'une fenêtre.';
  for (const { reject } of state.waiting.splice(0)) reject(new Error(message));
  if (guide.active) stopGuide();
  toast(message);
}

function setFollowMe(follow) {
  state.followMe = follow;
  $('btn-locate').setAttribute('aria-pressed', String(follow));
}

/** Centre la carte sur la position, puis la suit jusqu'à ce que l'on déplace la carte. */
async function locate() {
  try {
    const { lon, lat } = await ensurePosition();
    drawMe();
    showPoint(lon, lat);
    setFollowMe(true);
  } catch (error) {
    toast(error.message);
  }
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

// ---------- Démarrage ----------

$('btn-locate').addEventListener('click', locate);
$('btn-options').addEventListener('click', () => {
  if (document.body.dataset.view === 'options') CLOSE_VIEW.options();
  else {
    if (!guide.active) resetMap();
    showView('options');
  }
});
$('zones-visible').addEventListener('change', (event) => {
  state.zonesVisible = event.target.checked;
  store.set(ZONES_PREFERENCE_KEY, state.zonesVisible);
  drawZones();
});

/** Enlève repères et itinéraire de la carte. */
function resetMap() {
  state.place = null;
  setTargetPin(null);
  setSpotPins([]);
  drawRoute(null);
}

// Lancé une fois tous les fichiers chargés, car ils s'appellent les uns les autres
window.addEventListener('DOMContentLoaded', () => {
  state.zonesVisible = store.get(ZONES_PREFERENCE_KEY) ?? true;
  $('zones-visible').checked = state.zonesVisible;
  setUpSheetGesture();
  watchPanelSizes();
  renderRecents();
  loadZones();
  // Si la localisation a déjà été autorisée, on démarre sans attendre de clic
  navigator.permissions?.query({ name: 'geolocation' })
    .then((permission) => { if (permission.state === 'granted') locate(); })
    .catch(() => { /* API absente : le bouton suffit */ });
  // Une fois la carte affichée, on charge d'avance les places moto
  map.once('idle', () => loadSpots().catch(console.error));
});

// Garde les fichiers de l'app dans le navigateur (voir sw.js)
navigator.serviceWorker?.register('sw.js').catch(console.error);
