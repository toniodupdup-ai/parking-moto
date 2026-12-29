/*
 * Carte : création, calques de l'app (position, itinéraire, zones), repères et gestes.
 * Le dessin du fond est dans fond.js.
 *
 * Moteur MapLibre. Attention : il écrit les coordonnées [longitude, latitude].
 */
'use strict';

const LONG_PRESS_MS = 550;

const darkMode = matchMedia('(prefers-color-scheme: dark)');
const cssColor = (name) => getComputedStyle(document.documentElement).getPropertyValue(name).trim();

const map = createMap();

function createMap() {
  try {
    return new maplibregl.Map({
      container: 'map',
      style: mapStyle(darkMode.matches),
      center: PARIS_CENTER,
      zoom: 12.5,
      maxPitch: 70,
      pixelRatio: Math.min(devicePixelRatio, 2), // au-delà, invisible à l'œil et bien plus lourd à dessiner
      attributionControl: { compact: true },
      locale: {
        'Map.Title': 'Carte',
        'NavigationControl.ZoomIn': 'Zoomer',
        'NavigationControl.ZoomOut': 'Dézoomer',
        'AttributionControl.ToggleAttribution': 'Afficher les sources de la carte',
      },
    });
  } catch (error) {
    $('map').textContent = 'Ce navigateur ne peut pas afficher la carte (WebGL indisponible).';
    throw error;
  }
}

map.addControl(new maplibregl.NavigationControl({ showCompass: false }), 'bottom-right');
map.on('styleimagemissing', ({ id }) => provideIcon(map, id));

// ---------- Calques de l'app ----------

const EMPTY = { type: 'FeatureCollection', features: [] };

// Contenu de chaque calque, gardé ici car un changement de style (clair/sombre) efface tout
const overlays = {
  zones: EMPTY, itineraire: EMPTY, parcouru: EMPTY, 'parcouru-recent': EMPTY, virage: EMPTY, precision: EMPTY, moi: EMPTY,
};
// MapLibre découpe chaque calque en tuiles, jusqu'au zoom 18 par défaut. Vue inclinée, cela en
// faisait un millier par calque jusqu'à l'horizon : on s'arrête au zoom du fond de carte.
const OVERLAY_MAX_ZOOM = 14;
const PASSED_CHUNK_M = 500;
let passedUpTo = 0; // distance déjà versée dans le calque « parcouru » (voir setRouteProgress)

function setOverlay(name, features) {
  overlays[name] = { type: 'FeatureCollection', features };
  map.getSource(name)?.setData(overlays[name]);
}

const feature = (type, coordinates, properties = {}) => (
  { type: 'Feature', geometry: { type, coordinates }, properties }
);

/** Ajoute nos calques au fond de carte. Appelée après chaque chargement de style. */
function addOverlays() {
  for (const [name, data] of Object.entries(overlays)) {
    map.addSource(name, { type: 'geojson', data, maxzoom: OVERLAY_MAX_ZOOM });
  }
  const belowLabels = 'noms-eau';
  const zone = cssColor('--zone');
  const add = (id, source, type, paint, layout = {}, before = belowLabels) => (
    map.addLayer({ id, source, type, paint, layout }, before)
  );
  const round = { 'line-cap': 'round', 'line-join': 'round' };
  const width = (far, near) => ['interpolate', ['exponential', 1.4], ['zoom'], 9, far, 18, near];

  add('zones-fond', 'zones', 'fill', { 'fill-color': zone, 'fill-opacity': 0.1 });
  add('zones-bord', 'zones', 'line', { 'line-color': zone, 'line-width': 1.2, 'line-opacity': 0.45 });
  add('itineraire-bord', 'itineraire', 'line', { 'line-color': cssColor('--route-edge'), 'line-width': width(7, 24) }, round);
  add('itineraire', 'itineraire', 'line', { 'line-color': cssColor('--route'), 'line-width': width(4.5, 17) }, round);
  for (const id of ['parcouru', 'parcouru-recent']) {
    add(id, id, 'line', { 'line-color': cssColor('--route-passed'), 'line-width': width(7, 24) }, round);
  }
  add('virage', 'virage', 'line', { 'line-color': '#fff', 'line-width': width(2, 8) }, round);
  add('virage-pointe', 'virage', 'symbol', {}, {
    'icon-image': 'pointe', 'icon-rotate': ['get', 'cap'], 'icon-rotation-alignment': 'map',
    'icon-pitch-alignment': 'map', 'icon-allow-overlap': true, 'icon-ignore-placement': true,
    'icon-size': ['interpolate', ['linear'], ['zoom'], 14, 0.5, 18, 1.1],
  });
  map.setFilter('virage-pointe', ['has', 'cap']);
  map.setFilter('virage', ['!', ['has', 'cap']]);

  const me = cssColor('--me');
  add('precision', 'precision', 'fill', { 'fill-color': me, 'fill-opacity': 0.14 });
  const flat = { 'circle-pitch-alignment': 'map' };
  add('moi-ombre', 'moi', 'circle', { ...flat, 'circle-radius': 15, 'circle-color': '#000', 'circle-opacity': 0.22, 'circle-blur': 0.7 }, {}, undefined);
  add('moi', 'moi', 'circle', { ...flat, 'circle-radius': 7.5, 'circle-color': me, 'circle-stroke-color': '#fff', 'circle-stroke-width': 3 }, {}, undefined);
}

/**
 * Allège la carte selon l'usage : immeubles en relief seulement vue inclinée,
 * commerces et monuments seulement hors guidage.
 * Chaque bascule recharge toutes les tuiles : au départ, on fait les deux d'un coup.
 */
function showDetails() {
  const wanted = { 'batiments-3d': guide.active || map.getPitch() > 5, lieux: !guide.active };
  for (const [id, visible] of Object.entries(wanted)) {
    const value = visible ? 'visible' : 'none';
    if (map.getLayer(id) && map.getLayoutProperty(id, 'visibility') !== value) map.setLayoutProperty(id, 'visibility', value);
  }
}

map.on('style.load', addOverlays);
map.on('style.load', showDetails);
darkMode.addEventListener('change', () => map.setStyle(mapStyle(darkMode.matches), { diff: false }));

// ---------- Dessin ----------

function drawMe() {
  const { position } = state;
  const visible = position && !guide.active;
  setOverlay('moi', visible ? [feature('Point', [position.lon, position.lat])] : []);
  setOverlay('precision', visible && position.accuracy > 15
    ? [feature('Polygon', [circleAround(position.lon, position.lat, Math.min(position.accuracy, 2000))])] : []);
}

function drawRoute(route) {
  setOverlay('itineraire', route ? [feature('LineString', route.coords)] : []);
  if (!route) setOverlay('virage', []);
  setOverlay('parcouru', []);
  setOverlay('parcouru-recent', []);
  passedUpTo = 0;
}

/**
 * Recouvre de gris la partie parcourue. Seul le bout récent, très court, est redessiné
 * souvent ; il est versé dans le calque « parcouru » tous les 500 m.
 */
function setRouteProgress(route, along) {
  if (along - passedUpTo > PASSED_CHUNK_M || along < passedUpTo) {
    setOverlay('parcouru', [feature('LineString', sliceRoute(route, 0, along))]);
    passedUpTo = along;
  }
  setOverlay('parcouru-recent', [feature('LineString', sliceRoute(route, passedUpTo, along))]);
}

/** Flèche blanche posée sur la prochaine manœuvre. */
function drawTurn(route, at) {
  if (at === null) {
    setOverlay('virage', []);
    return;
  }
  const line = [];
  for (let d = Math.max(0, at - 28); d <= Math.min(route.total, at + 28); d += 4) line.push(pointOnRoute(route, d));
  const end = Math.min(route.total, at + 28);
  setOverlay('virage', [
    feature('LineString', line),
    feature('Point', pointOnRoute(route, end), { cap: bearingBetween(pointOnRoute(route, end - 8), pointOnRoute(route, end)) }),
  ]);
}

function drawZones() {
  const visible = state.zones && state.zonesVisible;
  setOverlay('zones', visible ? state.zones.centers.map(([lat, lon]) => (
    feature('Polygon', [circleAround(lon, lat, state.zones.radius)])
  )) : []);
}

/** Contour d'un cercle de rayon donné en mètres. */
function circleAround(lon, lat, radius) {
  const points = [];
  for (let i = 0; i <= 48; i += 1) {
    const angle = (i / 48) * 2 * Math.PI;
    points.push([
      lon + (radius * Math.cos(angle)) / (M_PER_DEG * Math.cos((lat * Math.PI) / 180)),
      lat + (radius * Math.sin(angle)) / M_PER_DEG,
    ]);
  }
  return points;
}

// ---------- Repères ----------

let targetPin = null;
let spotPins = [];

/** Épingle rouge sur la destination ; null pour l'enlever. */
function setTargetPin(place) {
  targetPin?.remove();
  targetPin = null;
  if (!place) return;
  const element = document.createElement('div');
  element.className = 'target-pin';
  element.innerHTML = '<svg viewBox="0 0 40 52" aria-hidden="true"><path d="M20 51C17 42 3 35 3 19a17 17 0 0 1 34 0c0 16-14 23-17 32z"/><circle cx="20" cy="19" r="7"/></svg>';
  targetPin = new maplibregl.Marker({ element, anchor: 'bottom' }).setLngLat([place.lon, place.lat]).addTo(map);
}

/** Pastilles numérotées des places moto proposées. */
function setSpotPins(choices, onChoose) {
  for (const pin of spotPins) pin.remove();
  spotPins = choices.map(({ place }, index) => {
    const element = document.createElement('button');
    element.type = 'button';
    element.className = 'spot-pin';
    element.textContent = index + 1;
    element.setAttribute('aria-label', `Place ${index + 1} : ${place.name}`);
    element.addEventListener('click', (event) => {
      event.stopPropagation(); // sinon la carte reçoit aussi le clic
      onChoose(place);
    });
    return new maplibregl.Marker({ element, anchor: 'bottom' }).setLngLat([place.lon, place.lat]).addTo(map);
  });
}

// ---------- Cadrage ----------

/** Marges occupées par les panneaux, pour cadrer dans la partie visible de la carte. */
function visibleArea() {
  const sheet = $('sheet').getBoundingClientRect();
  if (isWide()) return { top: 50, bottom: 50, left: sheet.right + 50, right: 90 };
  const top = guide.active ? $('banner').getBoundingClientRect().bottom + 50 : 60;
  // Le panneau ne doit jamais prendre toute la hauteur utile
  const bottom = Math.min(innerHeight - sheet.top + 30, innerHeight - top - 120);
  return { top, bottom, left: 45, right: 70 };
}

function showPoint(lon, lat, zoom = Math.max(map.getZoom(), 15)) {
  const { top, bottom, left, right } = visibleArea();
  map.easeTo({ center: [lon, lat], zoom, offset: [(left - right) / 2, (top - bottom) / 2], duration: 700 });
}

function showAll(points, maxZoom = 16.5) {
  const bounds = new maplibregl.LngLatBounds();
  for (const point of points) bounds.extend(point);
  map.fitBounds(bounds, { padding: visibleArea(), maxZoom, bearing: 0, pitch: 0, duration: 800 });
}

// ---------- Gestes ----------

/** Un clic sur un lieu de la carte ouvre sa fiche. */
map.on('click', ({ point }) => {
  if (guide.active || !map.getLayer('lieux') || Date.now() - lastPressAt < 800) return;
  const box = [[point.x - 10, point.y - 10], [point.x + 10, point.y + 10]];
  const [found] = map.queryRenderedFeatures(box, { layers: ['gares', 'lieux'] });
  if (!found) return;
  const { properties, geometry } = found;
  const [lon, lat] = geometry.coordinates;
  const kind = Object.entries(PLACE_KINDS).find(([, { classes }]) => classes.includes(properties.class))?.[0];
  openPlace({ name: properties['name:fr'] || properties.name, detail: '', lon, lat, kind: kind || 'service' });
});

/** Un appui long (ou un clic droit) pose un repère. */
let lastPressAt = 0;
let pressTimer = 0;

function onLongPress({ lng, lat }) {
  clearTimeout(pressTimer);
  if (guide.active || Date.now() - lastPressAt < 1000) return;
  lastPressAt = Date.now();
  openPlace({ name: 'Repère placé', detail: '', lon: lng, lat, kind: 'address' });
}

map.on('contextmenu', ({ lngLat }) => onLongPress(lngLat));
map.on('touchstart', ({ lngLat, points }) => {
  clearTimeout(pressTimer);
  if (points.length === 1) pressTimer = setTimeout(onLongPress, LONG_PRESS_MS, lngLat);
});
for (const type of ['touchend', 'touchcancel', 'movestart']) map.on(type, () => clearTimeout(pressTimer));

map.on('dragstart', () => setFollowMe(false));
for (const id of ['lieux', 'gares']) {
  map.on('mouseenter', id, () => { map.getCanvas().style.cursor = 'pointer'; });
  map.on('mouseleave', id, () => { map.getCanvas().style.cursor = ''; });
}

map.on('rotate', () => {
  if (guide.active) return; // la caméra tourne à chaque image, et la boussole est masquée
  const bearing = map.getBearing();
  $('btn-compass').hidden = Math.abs(bearing) < 1 && map.getPitch() < 1;
  $('compass-needle').style.transform = `rotate(${-bearing}deg)`;
});
map.on('pitchend', () => map.fire('rotate'));
map.on('pitch', showDetails);
$('btn-compass').addEventListener('click', () => map.easeTo({ bearing: 0, pitch: 0, duration: 500 }));
