/*
 * Guidage vers un emplacement.
 *
 * L'itinéraire vient du service public de l'IGN (profil voiture, sans trafic).
 * La progression, les annonces et les alertes de zone sont calculées ici,
 * à chaque position GPS transmise par app.js.
 */
'use strict';

const ROUTE_URL = 'https://data.geopf.fr/navigation/itineraire';

const OFF_ROUTE_M = 45;          // au-delà, on considère l'utilisateur hors itinéraire
const OFF_ROUTE_FIXES = 3;       // nombre de positions de suite avant de recalculer
const ROUTE_RETRY_MS = 8000;     // délai minimal entre deux calculs d'itinéraire
const ARRIVAL_M = 30;
const ANNOUNCE_FAR_M = 250;
const ANNOUNCE_NEAR_M = 60;
const ZONE_WARNING_M = 150;      // distance d'alerte avant l'entrée dans une zone

const guide = {
  active: false,
  spot: null,
  route: null,          // voir buildRoute
  progress: 0,          // mètres parcourus sur l'itinéraire
  offRouteCount: 0,
  loading: false,
  requestId: 0,         // ignore la réponse d'un calcul devenu inutile
  lastRequestAt: 0,
  arrived: false,
  announced: new Set(),
  refused: new Set(),   // emplacements signalés pleins pendant ce guidage
  sound: true,
  followMap: true,
  wakeLock: null,
  audio: null,
};

const routeLayer = L.layerGroup();
let arrowMarker = null;

// ---------- Itinéraire ----------

/** Distance en mètres entre deux points [lon, lat], valable à courte distance. */
function metersBetween(a, b) {
  const dx = (b[0] - a[0]) * 111320 * Math.cos((a[1] * Math.PI) / 180);
  const dy = (b[1] - a[1]) * 111320;
  return Math.hypot(dx, dy);
}

const SIDES = { left: 'à gauche', right: 'à droite' };
const TURN_ANGLES = {
  straight: 0, 'slight right': 45, right: 90, 'sharp right': 135,
  uturn: 180, 'sharp left': -135, left: -90, 'slight left': -45,
};

/** Traduit une étape de l'IGN. Renvoie action = null quand il n'y a rien à faire. */
function describeStep({ instruction, attributes }) {
  const { type, modifier = 'straight', exit } = instruction;
  const side = SIDES[modifier.split(' ').pop()] || '';
  const step = {
    action: null, icon: 'arrow', angle: TURN_ANGLES[modifier] ?? 0,
    street: formatStreet('', attributes?.name),
  };
  if (type === 'arrive') {
    return { ...step, action: side ? `Arrivée, ${side}` : 'Arrivée', icon: 'arrive', angle: 0 };
  }
  if (/roundabout|rotary/.test(type)) {
    const rank = exit === 1 ? '1re' : `${exit}e`;
    return {
      ...step, icon: 'roundabout', angle: 0,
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

/** Met bout à bout les étapes : tracé, distance cumulée par point, manœuvres situées. */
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
    const length = cumulated[i + 1] - cumulated[i];
    const count = Math.max(1, Math.ceil(length / 20));
    for (let k = 0; k < count; k += 1) {
      const t = k / count;
      const point = [
        coords[i][0] + (coords[i + 1][0] - coords[i][0]) * t,
        coords[i][1] + (coords[i + 1][1] - coords[i][1]) * t,
      ];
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

/** Point de l'itinéraire le plus proche de la position, entre deux distances. */
function projectOnRoute({ coords, cumulated }, position, from, to) {
  const scaleX = 111320 * Math.cos((position.lat * Math.PI) / 180);
  const xy = ([lon, lat]) => [(lon - position.lon) * scaleX, (lat - position.lat) * 111320];
  let best = { off: Infinity, along: 0, bearing: 0 };
  for (let i = 0; i < coords.length - 1; i += 1) {
    if (cumulated[i + 1] < from || cumulated[i] > to) continue;
    const [ax, ay] = xy(coords[i]);
    const [bx, by] = xy(coords[i + 1]);
    const [dx, dy] = [bx - ax, by - ay];
    const t = Math.min(1, Math.max(0, -(ax * dx + ay * dy) / (dx * dx + dy * dy || 1)));
    const off = Math.hypot(ax + dx * t, ay + dy * t);
    if (off < best.off) {
      best = {
        off,
        along: cumulated[i] + (cumulated[i + 1] - cumulated[i]) * t,
        bearing: (Math.atan2(dx, dy) * 180) / Math.PI,
      };
    }
  }
  return best;
}

async function requestRoute() {
  const position = state.position;
  guide.loading = true;
  guide.lastRequestAt = Date.now();
  guide.requestId += 1;
  const id = guide.requestId;
  const params = new URLSearchParams({
    resource: 'bdtopo-osrm', profile: 'car', optimization: 'fastest',
    start: `${position.lon},${position.lat}`, end: `${guide.spot.lon},${guide.spot.lat}`,
    getSteps: 'true', geometryFormat: 'geojson', distanceUnit: 'meter', timeUnit: 'second',
  });
  try {
    const response = await fetch(`${ROUTE_URL}?${params}`, { signal: AbortSignal.timeout(15000) });
    if (!response.ok) throw new Error(`L'IGN a répondu ${response.status}`);
    const route = buildRoute(await response.json());
    if (id !== guide.requestId || !guide.active) return;
    Object.assign(guide, { route, progress: 0, offRouteCount: 0, arrived: false, loading: false });
    guide.announced.clear();
    drawRoute();
    updateGuide();
  } catch (error) {
    if (id !== guide.requestId || !guide.active) return;
    console.error(error);
    guide.loading = false;
    // La prochaine position GPS relancera le calcul, après ROUTE_RETRY_MS
    renderInstruction({ icon: 'arrow', angle: 0, distance: '', action: 'Itinéraire indisponible', street: 'Nouvel essai en cours' });
  }
}

// ---------- Suivi de la progression ----------

/** Appelée par app.js à chaque position GPS pendant le guidage. */
function onGuidePosition() {
  if (!guide.route) {
    drawArrow(state.position.heading || 0);
    if (!guide.loading && Date.now() - guide.lastRequestAt > ROUTE_RETRY_MS) requestRoute();
    return;
  }
  updateGuide();
}

function updateGuide() {
  const { route } = guide;
  const { position } = state;

  // On cherche d'abord près de la dernière progression : un itinéraire peut se recroiser
  let match = projectOnRoute(route, position, guide.progress - 40, guide.progress + 400);
  const tolerance = Math.max(OFF_ROUTE_M, Math.min(position.accuracy || 0, 80));
  if (match.off > tolerance) match = projectOnRoute(route, position, guide.progress, Infinity);

  if (match.off > tolerance && !guide.arrived) {
    drawArrow(position.heading || 0);
    guide.offRouteCount += 1;
    if (guide.offRouteCount >= OFF_ROUTE_FIXES && !guide.loading
        && Date.now() - guide.lastRequestAt > ROUTE_RETRY_MS) {
      say('Nouvel itinéraire');
      requestRoute();
    }
    return;
  }
  guide.offRouteCount = 0;
  drawArrow(match.bearing);
  if (guide.arrived) return;
  guide.progress = match.along;

  const remaining = route.total - guide.progress;
  if (remaining <= ARRIVAL_M) {
    arrive();
    return;
  }

  const next = route.steps.find((step) => step.action && step.at > guide.progress);
  const distance = next.at - guide.progress;
  renderInstruction({ ...next, distance: formatDistance(distance) });
  announceStep(next, distance);
  updateZone();
  renderRemaining(remaining);
}

function announceStep(step, distance) {
  const index = guide.route.steps.indexOf(step);
  const once = (key, text) => {
    if (guide.announced.has(key)) return;
    guide.announced.add(key);
    say(text);
  };
  if (step.icon === 'arrive') return; // annoncée par arrive()
  const sentence = step.street ? `${step.action}, ${step.street}` : step.action;
  if (distance <= ANNOUNCE_NEAR_M) {
    // Deux manœuvres rapprochées sont annoncées ensemble
    const after = guide.route.steps.slice(index + 1).find((s) => s.action);
    const isClose = after && after.icon !== 'arrive' && after.at - step.at < 50;
    once(`near-${index}`, isClose ? `${step.action}, puis ${after.action.toLowerCase()}` : sentence);
  } else if (distance <= ANNOUNCE_FAR_M && distance > ANNOUNCE_NEAR_M + 40) {
    once(`far-${index}`, `Dans ${Math.round(distance / 50) * 50} mètres, ${sentence.toLowerCase()}`);
  }
}

function updateZone() {
  const { route, progress } = guide;
  const zone = state.zonesVisible
    ? route.zones.find(({ from, to }) => progress >= from - ZONE_WARNING_M && progress <= to)
    : null;
  $('guide-zone').hidden = !zone;
  if (!zone || guide.announced.has(zone)) return;
  guide.announced.add(zone);
  beep();
  say('Zone de vigilance');
}

function arrive() {
  guide.arrived = true;
  const last = guide.route.steps[guide.route.steps.length - 1];
  renderInstruction({ ...last, distance: '', street: guide.spot.street });
  $('guide-zone').hidden = true;
  $('guide-remaining').textContent = 'Si c\'est plein, je te guide vers la place suivante.';
  $('btn-stop').textContent = 'Terminer';
  say(last.action);
}

// ---------- Son ----------

function say(text) {
  if (!guide.sound || !('speechSynthesis' in window)) return;
  const utterance = new SpeechSynthesisUtterance(text);
  utterance.lang = 'fr-FR';
  speechSynthesis.speak(utterance);
}

/** Deux bips courts, pour distinguer l'alerte des consignes. */
function beep() {
  if (!guide.sound || !guide.audio) return;
  for (const delay of [0, 0.22]) {
    const oscillator = guide.audio.createOscillator();
    const gain = guide.audio.createGain();
    oscillator.frequency.value = 880;
    gain.gain.value = 0.25;
    oscillator.connect(gain).connect(guide.audio.destination);
    oscillator.start(guide.audio.currentTime + delay);
    oscillator.stop(guide.audio.currentTime + delay + 0.13);
  }
}

// ---------- Affichage ----------

const ICONS = {
  arrow: 'M12 2 20 11H15V22H9V11H4Z',
  arrive: 'M12 1.5a7.5 7.5 0 0 0-7.5 7.5c0 5.6 7.5 13.5 7.5 13.5s7.5-7.9 7.5-13.5A7.5 7.5 0 0 0 12 1.5Zm0 10.3a2.8 2.8 0 1 1 0-5.6 2.8 2.8 0 0 1 0 5.6Z',
  roundabout: 'M12 3a9 9 0 1 0 9 9h-4a5 5 0 1 1-5-5v3.5L18.5 5 12-.5Z',
};

function renderInstruction({ icon, angle, distance, action, street }) {
  $('guide-icon-path').setAttribute('d', ICONS[icon]);
  $('guide-icon').style.transform = `rotate(${angle}deg)`;
  $('guide-distance').textContent = distance;
  $('guide-action').textContent = action;
  $('guide-street').textContent = street || '';
}

function renderRemaining(meters) {
  const seconds = guide.route.duration * (meters / guide.route.total);
  const eta = new Date(Date.now() + seconds * 1000)
    .toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' });
  $('guide-remaining').textContent = `${formatDistance(meters)}, ${Math.max(1, Math.round(seconds / 60))} min, arrivée vers ${eta}`;
}

function drawRoute() {
  routeLayer.clearLayers().addTo(map);
  const line = guide.route.coords.map(([lon, lat]) => [lat, lon]);
  const common = { interactive: false, lineCap: 'round', lineJoin: 'round' };
  L.polyline(line, { ...common, weight: 11, color: cssColor('--ground'), opacity: 0.9 }).addTo(routeLayer);
  L.polyline(line, { ...common, weight: 6, color: cssColor('--route') }).addTo(routeLayer);
}

function drawArrow(bearing) {
  const latLng = [state.position.lat, state.position.lon];
  if (!arrowMarker) {
    arrowMarker = L.marker(latLng, {
      interactive: false,
      icon: L.divIcon({
        className: 'me-arrow', iconSize: [38, 38],
        html: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 2 20 21 12 17 4 21Z"/></svg>',
      }),
    }).addTo(map);
  }
  arrowMarker.setLatLng(latLng);
  arrowMarker.getElement().firstElementChild.style.transform = `rotate(${bearing}deg)`;
  if (guide.followMap) map.setView(latLng, Math.max(map.getZoom(), 17), { animate: true });
}

function setFollowMap(follow) {
  guide.followMap = follow;
  $('btn-recenter').hidden = follow;
}

// ---------- Démarrage, changement de place, fin ----------

function startGuide(spot) {
  if (!navigator.geolocation) {
    setStatus('Ce navigateur ne permet pas la géolocalisation. Utilise Waze ou Google Maps.');
    return;
  }
  Object.assign(guide, { active: true, route: null, loading: false, lastRequestAt: 0, arrived: false });
  guide.refused.clear();
  // Le son doit être débloqué pendant le clic, sinon les navigateurs mobiles le refusent
  try { guide.audio ??= new AudioContext(); guide.audio.resume(); } catch { /* pas de bip */ }
  say('Guidage démarré');

  document.body.classList.add('guiding');
  $('guide').hidden = false;
  $('btn-stop').textContent = 'Arrêter';
  map.invalidateSize();
  originMarker?.remove();
  setFollowMap(true);
  keepScreenOn();
  goTo(spot);
  startTracking();
}

function goTo(spot) {
  Object.assign(guide, { spot, route: null, arrived: false });
  selectSpot(spot);
  routeLayer.clearLayers();
  $('guide-zone').hidden = true;
  $('guide-target').textContent = `${spot.street}, ${formatPlaces(spot.places)}`;
  $('guide-remaining').textContent = '';
  $('btn-stop').textContent = 'Arrêter';
  const isFresh = state.position && Date.now() - state.position.at < 15000;
  renderInstruction({
    icon: 'arrow', angle: 0, distance: '', street: '',
    action: isFresh ? 'Calcul de l\'itinéraire…' : 'Recherche de ta position…',
  });
  if (isFresh) requestRoute();
}

/** L'emplacement est plein : on part vers le plus proche de lui, sauf ceux déjà refusés. */
function goToNextSpot() {
  const current = guide.spot;
  guide.refused.add(current);
  const from = [current.lon, current.lat];
  let next = null;
  let shortest = Infinity;
  for (const spot of state.spots) {
    if (guide.refused.has(spot)) continue;
    const distance = metersBetween(from, [spot.lon, spot.lat]);
    if (distance < shortest) [next, shortest] = [spot, distance];
  }
  if (!next) return;
  say(`Place suivante, ${next.street}`);
  goTo(next);
}

function stopGuide(message) {
  guide.active = false;
  guide.requestId += 1;
  guide.wakeLock?.release().catch(() => {});
  guide.wakeLock = null;
  if ('speechSynthesis' in window) speechSynthesis.cancel();
  routeLayer.remove();
  arrowMarker?.remove();
  arrowMarker = null;

  document.body.classList.remove('guiding');
  $('guide').hidden = true;
  state.userChose = true; // garde sélectionné l'emplacement où l'on s'est arrêté
  map.invalidateSize();
  if (state.follow && state.position) {
    setOrigin(state.position.lat, state.position.lon, true);
  } else {
    stopTracking(); // le GPS ne servait qu'au guidage
    if (state.origin) drawOrigin();
    refresh();
  }
  map.setView([guide.spot.lat, guide.spot.lon], 16);
  if (message) setStatus(message);
}

/** Empêche l'écran de s'éteindre. Le verrou saute quand la page passe en arrière-plan. */
async function keepScreenOn() {
  try {
    guide.wakeLock = await navigator.wakeLock?.request('screen');
  } catch { /* refusé, par exemple en économie d'énergie */ }
}

$('sel-go').addEventListener('click', () => startGuide(state.selected));
$('btn-full').addEventListener('click', goToNextSpot);
$('btn-stop').addEventListener('click', () => stopGuide());
$('btn-sound').addEventListener('click', () => {
  guide.sound = !guide.sound;
  $('btn-sound').textContent = guide.sound ? 'Couper le son' : 'Activer le son';
  if (!guide.sound && 'speechSynthesis' in window) speechSynthesis.cancel();
});
$('btn-recenter').addEventListener('click', () => {
  setFollowMap(true);
  if (state.position) map.setView([state.position.lat, state.position.lon], 17);
});
map.on('dragstart', () => { if (guide.active) setFollowMap(false); });
document.addEventListener('visibilitychange', () => {
  if (guide.active && document.visibilityState === 'visible') keepScreenOn();
});
