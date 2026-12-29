/*
 * Itinéraire : calcul par l'IGN (profil voiture, sans trafic), mise en forme et aperçu.
 *
 * Un itinéraire est { coords, cumulated, steps, total, duration, zones } :
 *   coords      points [lon, lat] du tracé
 *   cumulated   distance en mètres depuis le départ, pour chaque point
 *   steps       étapes { at, action, icon, mirror, street }, at = distance depuis le départ
 */
'use strict';

const ROUTE_URL = 'https://data.geopf.fr/navigation/itineraire';
const ROUTE_TIMEOUT_MS = 20000;
const ROUTE_REUSE_MS = 60000;     // un même calcul redemandé dans ce délai n'est pas refait
const START_MOVED_M = 150;        // écart de position qui justifie de refaire l'aperçu
const ZONE_WARNING_M = 150; // distance d'alerte avant l'entrée dans une zone de vigilance

// ---------- Calcul ----------

let lastRoute = { key: '', at: 0, promise: null };

/** Itinéraire entre deux points. Le dernier calcul est gardé, même s'il est encore en cours. */
function fetchRoute(from, to) {
  // 4 décimales, soit environ 10 m : le GPS bouge toujours un peu, même à l'arrêt
  const key = [from.lon, from.lat, to.lon, to.lat].map((value) => value.toFixed(4)).join();
  if (key !== lastRoute.key || Date.now() - lastRoute.at > ROUTE_REUSE_MS) {
    const promise = downloadRoute(from, to);
    lastRoute = { key, at: Date.now(), promise };
    promise.catch(() => { if (lastRoute.promise === promise) lastRoute.key = ''; }); // échec : à refaire
  }
  return lastRoute.promise;
}

async function downloadRoute(from, to) {
  const params = new URLSearchParams({
    resource: 'bdtopo-osrm', profile: 'car', optimization: 'fastest',
    start: `${from.lon},${from.lat}`, end: `${to.lon},${to.lat}`,
    getSteps: 'true', geometryFormat: 'geojson', distanceUnit: 'meter', timeUnit: 'second',
  });
  const response = await fetch(`${ROUTE_URL}?${params}`, { signal: AbortSignal.timeout(ROUTE_TIMEOUT_MS) });
  if (!response.ok) throw new Error(`L'IGN a répondu ${response.status}`);
  return buildRoute(await response.json());
}

const SIDES = { left: 'à gauche', right: 'à droite' };
const TURN_ICONS = {
  straight: 'straight', 'slight right': 'slight', right: 'turn', 'sharp right': 'sharp',
  uturn: 'uturn', 'sharp left': 'sharp', left: 'turn', 'slight left': 'slight',
};

/** Traduit une étape de l'IGN. Renvoie action = null quand il n'y a rien à faire. */
function describeStep({ instruction, attributes }) {
  const { type, modifier = 'straight', exit } = instruction;
  const side = SIDES[modifier.split(' ').pop()] || '';
  const step = {
    action: null, icon: TURN_ICONS[modifier] || 'straight', mirror: modifier.endsWith('left'),
    street: formatStreet('', attributes?.name),
  };
  if (type === 'arrive') return { ...step, action: side ? `Arrivée, ${side}` : 'Arrivée', icon: 'arrive', mirror: false };
  if (/roundabout|rotary/.test(type)) {
    const rank = exit === 1 ? '1re' : `${exit}e`;
    return {
      ...step, icon: 'roundabout', mirror: false,
      action: exit ? `Au rond-point, prends la ${rank} sortie` : 'Au rond-point, suis l\'itinéraire',
    };
  }
  // "new name" : la rue change de nom, sans manœuvre
  if (type === 'depart' || type === 'new name') return step;
  if (type === 'on ramp') return { ...step, action: `Prends la bretelle ${side}`.trim() };
  if (type === 'off ramp') return { ...step, action: `Prends la sortie ${side}`.trim() };
  if (modifier === 'uturn') return { ...step, action: 'Fais demi-tour' };
  if (!side) return step;
  if (type === 'fork') return { ...step, action: `Reste ${side}` };
  if (type === 'merge') return { ...step, action: `Insère-toi ${side}` };
  if (modifier.startsWith('slight')) return { ...step, action: `Prends légèrement ${side}` };
  if (modifier.startsWith('sharp')) return { ...step, action: `Tourne franchement ${side}` };
  return { ...step, action: `Tourne ${side}` };
}

/** Met bout à bout les étapes : tracé, distances cumulées, manœuvres situées. */
function buildRoute(data) {
  const coords = [];
  const cumulated = [];
  const steps = [];
  for (const step of data.portions.flatMap((portion) => portion.steps)) {
    for (const point of step.geometry.coordinates) {
      const previous = coords[coords.length - 1];
      const gap = previous ? metersBetween(previous, point) : 0;
      if (previous && gap === 0) continue;
      coords.push(point);
      cumulated.push((cumulated[cumulated.length - 1] || 0) + gap);
    }
    // La manœuvre a lieu au premier point de l'étape
    const first = step.geometry.coordinates[0];
    let index = coords.length - 1;
    while (index > 0 && (coords[index][0] !== first[0] || coords[index][1] !== first[1])) index -= 1;
    steps.push({ ...describeStep(step), at: cumulated[index] });
  }
  if (coords.length < 2) throw new Error('Itinéraire vide');
  const total = cumulated[cumulated.length - 1];
  steps[steps.length - 1].at = total;

  const route = { coords, cumulated, steps, total, duration: data.duration };
  route.zones = zonesOnRoute(route);
  return route;
}

/** Portions de l'itinéraire situées dans une zone de vigilance : [{ from, to }]. */
function zonesOnRoute({ coords, cumulated }) {
  if (!state.zones) return [];
  const { radius, centers } = state.zones;
  const inside = []; // distances, tous les 20 m environ, où l'on est dans une zone
  for (let i = 0; i < coords.length - 1; i += 1) {
    if (metersBetween(coords[i], PARIS_CENTER) > 20000) continue; // zones connues à Paris seulement
    const length = cumulated[i + 1] - cumulated[i];
    const count = Math.max(1, Math.ceil(length / 20));
    for (let k = 0; k < count; k += 1) {
      const t = k / count;
      const point = [0, 1].map((axis) => coords[i][axis] + (coords[i + 1][axis] - coords[i][axis]) * t);
      if (centers.some(([lat, lon]) => metersBetween(point, [lon, lat]) <= radius)) {
        inside.push(cumulated[i] + length * t);
      }
    }
  }
  // Deux portions proches n'en font qu'une, pour ne pas répéter l'alerte
  const zones = [];
  for (const distance of inside) {
    const last = zones[zones.length - 1];
    if (last && distance - last.to <= ZONE_WARNING_M) last.to = distance;
    else zones.push({ from: distance, to: distance });
  }
  return zones;
}

// ---------- Se repérer sur l'itinéraire ----------

/** Segment contenant une distance donnée, et avancement dans ce segment (0 à 1). */
function locateOnRoute({ cumulated, total }, along) {
  const distance = Math.min(total, Math.max(0, along));
  let low = 0;
  let high = cumulated.length - 1;
  while (high - low > 1) {
    const middle = (low + high) >> 1;
    if (cumulated[middle] <= distance) low = middle;
    else high = middle;
  }
  return { index: low, t: (distance - cumulated[low]) / ((cumulated[high] - cumulated[low]) || 1) };
}

/** Position à une distance donnée du départ. */
function pointOnRoute(route, along) {
  const { index, t } = locateOnRoute(route, along);
  const [a, b] = [route.coords[index], route.coords[index + 1]];
  return [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t];
}

/** Tracé compris entre deux distances. */
function sliceRoute(route, from, to) {
  const [first, last] = [from, to].map((along) => locateOnRoute(route, along).index);
  return [pointOnRoute(route, from), ...route.coords.slice(first + 1, last + 1), pointOnRoute(route, to)];
}

/** Point de l'itinéraire le plus proche de la position, entre deux distances. */
function projectOnRoute({ coords, cumulated }, position, from, to) {
  const scaleX = M_PER_DEG * Math.cos((position.lat * Math.PI) / 180);
  const xy = ([lon, lat]) => [(lon - position.lon) * scaleX, (lat - position.lat) * M_PER_DEG];
  let best = { off: Infinity, along: 0 };
  for (let i = 0; i < coords.length - 1; i += 1) {
    if (cumulated[i + 1] < from || cumulated[i] > to) continue;
    const [ax, ay] = xy(coords[i]);
    const [bx, by] = xy(coords[i + 1]);
    const [dx, dy] = [bx - ax, by - ay];
    const t = Math.min(1, Math.max(0, -(ax * dx + ay * dy) / (dx * dx + dy * dy || 1)));
    const off = Math.hypot(ax + dx * t, ay + dy * t);
    if (off < best.off) best = { off, along: cumulated[i] + (cumulated[i + 1] - cumulated[i]) * t };
  }
  return best;
}

// ---------- Aperçu avant de partir ----------

const preview = { target: null, start: null, route: null, from: 'home', id: 0 };

/** Affiche l'itinéraire vers un lieu, avec durée et distance. */
function previewRoute(target) {
  const from = document.body.dataset.view;
  Object.assign(preview, { target, start: null, route: null, from: from === 'route' ? preview.from : from });
  setTargetPin(target);
  setFollowMe(false);
  $('route-target').textContent = target.name;
  $('route-detail').textContent = target.spot
    ? [`${formatPlaces(target.spot.places)}, ${target.spot.regime}.`, target.spot.note].filter(Boolean).join(' ')
    : target.detail;
  $('route-duration').textContent = 'Calcul…';
  $('route-info').textContent = '';
  $('btn-start').textContent = 'Démarrer';
  $('btn-start').disabled = true;
  $('route-favorite').hidden = !target.favorite;
  renderRain('');
  showView('route');
  showPhoto(target);
  renderVotes();
  computePreview();
}

async function computePreview() {
  preview.id += 1;
  const { id, target } = preview;
  try {
    const position = await ensurePosition();
    if (id !== preview.id) return;
    preview.start = lonLat(position);
    renderVotes(); // on est peut-être déjà sur place
    drawMe();
    const route = await fetchRoute(position, target);
    if (id !== preview.id) return;
    preview.route = route;
    drawRoute(route);
    $('route-duration').textContent = formatDuration(route.duration);
    $('route-info').textContent = `${formatDistance(route.total)} · arrivée ${formatArrival(route.duration)}`;
    showAll(route.coords);
    preloadStart(route);
    showRain(route);
  } catch (error) {
    if (id !== preview.id) return;
    console.error(error);
    preview.route = null;
    const isLocation = /Localisation|Position|navigateur/.test(error.message);
    $('route-duration').textContent = isLocation ? 'Position inconnue' : 'Itinéraire indisponible';
    $('route-info').textContent = isLocation ? error.message : 'Vérifie ta connexion, puis réessaie.';
    $('btn-start').textContent = 'Réessayer';
  }
  $('btn-start').disabled = false;
}

/** Appelée à chaque position : si le vrai départ est ailleurs, on refait le calcul. */
function checkPreviewStart(position) {
  if (document.body.dataset.view !== 'route' || !preview.route) return;
  renderVotes();
  if (metersBetween(preview.start, lonLat(position)) > START_MOVED_M) computePreview();
}

/** Télécharge d'avance le fond de carte du premier kilomètre, pour démarrer sans attendre. */
function preloadStart(route) {
  const [template] = map.getSource('fond')?.tiles || [];
  if (!template || navigator.connection?.saveData) return;
  const urls = new Set([0, 300, 600, 1000].map((along) => {
    const { x, y } = maplibregl.MercatorCoordinate.fromLngLat(pointOnRoute(route, along));
    const count = 2 ** 14; // tuiles les plus détaillées du fond de carte
    return template.replace('{z}', 14).replace('{x}', Math.floor(x * count)).replace('{y}', Math.floor(y * count));
  }));
  for (const url of urls) fetch(url, { priority: 'low' }).catch(() => { /* la carte réessaiera */ });
}

function closeRoute() {
  preview.id += 1; // ignore un calcul encore en cours
  drawRoute(null);
  if (preview.from === 'nearby') openNearby(nearby.kind, nearby.around);
  else if (preview.from === 'place') openPlace(preview.target);
  else closePlace();
}

$('btn-start').addEventListener('click', () => {
  if (preview.route) startGuide(preview.target, preview.route);
  else previewRoute(preview.target);
});
