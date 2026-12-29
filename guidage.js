/*
 * Guidage vers n'importe quel lieu : progression, consignes, annonces et alertes.
 *
 * Tout est recalculé à chaque position GPS transmise par app.js.
 * L'itinéraire vient d'itineraire.js, la caméra est dans conduite.js.
 */
'use strict';

const OFF_ROUTE_M = 45;          // au-delà, on considère la moto hors itinéraire
const OFF_ROUTE_FIXES = 3;       // nombre de positions de suite avant de recalculer
const ROUTE_RETRY_MS = 8000;     // délai minimal entre deux calculs d'itinéraire
const ARRIVAL_M = 30;
const CLOSE_TURNS_M = 120;       // deux manœuvres plus proches que ça sont montrées ensemble

// Les annonces partent plus tôt quand on roule vite : [secondes avant, minimum, maximum en mètres]
const ANNOUNCE_FAR = [25, 250, 1000];
const ANNOUNCE_NEAR = [6, 60, 220];

const guide = {
  active: false,
  target: null,         // lieu visé (voir app.js)
  route: null,          // voir itineraire.js
  progress: 0,          // mètres parcourus sur l'itinéraire
  turnAt: null,         // manœuvre actuellement dessinée sur la carte
  offRouteCount: 0,
  loading: false,
  requestId: 0,         // ignore la réponse d'un calcul devenu inutile
  lastRequestAt: 0,
  arrived: false,
  announced: new Set(),
  refused: new Set(),   // places signalées pleines pendant ce trajet
  sound: true,
  wakeLock: null,
  audio: null,
};

// ---------- Itinéraire ----------

function useRoute(route) {
  Object.assign(guide, { route, progress: 0, turnAt: null, offRouteCount: 0, arrived: false, loading: false });
  guide.announced.clear();
  drawRoute(route);
  updateGuide();
}

async function requestRoute() {
  guide.loading = true;
  guide.lastRequestAt = Date.now();
  guide.requestId += 1;
  const id = guide.requestId;
  const isCurrent = () => id === guide.requestId && guide.active;
  try {
    const route = await fetchRoute(state.position, guide.target);
    if (isCurrent()) useRoute(route);
  } catch (error) {
    if (!isCurrent()) return;
    console.error(error);
    guide.loading = false;
    // La prochaine position GPS relancera le calcul, après ROUTE_RETRY_MS
    renderTurn({ icon: null, distance: '', street: 'Itinéraire indisponible', action: 'Nouvel essai en cours' });
  }
}

// ---------- Suivi de la progression ----------

/** Appelée par app.js à chaque position GPS pendant le guidage. */
function onGuidePosition() {
  if (guide.route) {
    updateGuide();
    return;
  }
  driveTo({});
  if (!guide.loading && Date.now() - guide.lastRequestAt > ROUTE_RETRY_MS) requestRoute();
}

function updateGuide() {
  const { route } = guide;
  const { position } = state;

  // On cherche d'abord près de la dernière progression : un itinéraire peut se recroiser
  let match = projectOnRoute(route, position, guide.progress - 40, guide.progress + 400);
  const tolerance = Math.max(OFF_ROUTE_M, Math.min(position.accuracy || 0, 80));
  if (match.off > tolerance) match = projectOnRoute(route, position, guide.progress, Infinity);

  if (match.off > tolerance && !guide.arrived) {
    driveTo({});
    guide.offRouteCount += 1;
    if (guide.offRouteCount >= OFF_ROUTE_FIXES && !guide.loading
        && Date.now() - guide.lastRequestAt > ROUTE_RETRY_MS) {
      say('Nouvel itinéraire');
      requestRoute();
    }
    return;
  }
  guide.offRouteCount = 0;
  if (guide.arrived) {
    driveTo({ route, along: match.along, turnDistance: 0 });
    return;
  }
  guide.progress = match.along;

  const remaining = route.total - guide.progress;
  if (remaining <= ARRIVAL_M) {
    driveTo({ route, along: match.along, turnDistance: 0 });
    arrive();
    return;
  }

  const index = route.steps.findIndex((step) => step.action && step.at > guide.progress);
  const next = route.steps[index];
  const distance = next.at - guide.progress;
  const after = route.steps.slice(index + 1).find((step) => step.action);
  const chained = after && after.icon !== 'arrive' && after.at - next.at < CLOSE_TURNS_M ? after : null;

  driveTo({ route, along: match.along, turnDistance: distance });
  renderTurn({ ...next, distance: formatDistance(distance), chained });
  if (guide.turnAt !== next.at) {
    guide.turnAt = next.at;
    drawTurn(route, next.icon === 'arrive' ? null : next.at);
  }
  announceTurn(next, distance, chained, index);
  updateZone();
  renderRemaining(remaining);
}

function arrive() {
  guide.arrived = true;
  const last = guide.route.steps[guide.route.steps.length - 1];
  renderTurn({ ...last, distance: '', street: guide.target.name });
  drawTurn(guide.route, null);
  $('zone-alert').hidden = true;
  renderNavButton();
  $('btn-stop').textContent = 'Terminer';
  say(last.action);
}

// ---------- Annonces ----------

const announceDistance = ([seconds, min, max], speed) => Math.min(max, Math.max(min, speed * seconds));

function announceTurn(step, distance, chained, index) {
  if (step.icon === 'arrive') return; // annoncée par arrive()
  const once = (key, text) => {
    if (guide.announced.has(key)) return;
    guide.announced.add(key);
    say(text);
  };
  const { speed } = state.position;
  const near = announceDistance(ANNOUNCE_NEAR, speed);
  const sentence = step.street ? `${step.action}, ${step.street}` : step.action;
  if (distance <= near) {
    once(`near-${index}`, chained ? `${step.action}, puis ${chained.action.toLowerCase()}` : sentence);
  } else if (distance > near + 40 && distance <= announceDistance(ANNOUNCE_FAR, speed)) {
    once(`far-${index}`, `Dans ${spokenDistance(distance)}, ${sentence.toLowerCase()}`);
  } else if (speed > 25 && distance > 1500 && distance <= 2000) {
    once(`early-${index}`, `Dans 2 kilomètres, ${sentence.toLowerCase()}`); // voie rapide
  }
}

function spokenDistance(meters) {
  if (meters >= 950) return '1 kilomètre';
  const step = meters >= 300 ? 100 : 50;
  return `${Math.max(50, Math.round(meters / step) * step)} mètres`;
}

function updateZone() {
  const { route, progress } = guide;
  const zone = state.zonesVisible
    ? route.zones.find(({ from, to }) => progress >= from - ZONE_WARNING_M && progress <= to)
    : null;
  $('zone-alert').hidden = !zone;
  if (!zone || guide.announced.has(zone)) return;
  guide.announced.add(zone);
  beep();
  say('Zone de vigilance');
}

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

// Dessinées pour un virage à droite ; "mirror" les retourne pour la gauche
const TURN_PATHS = {
  straight: 'M12 21V4.500M6 10.500l6-6 6 6',
  slight: 'M8 21v-6.500c0-2 .7-3.200 2-4.500l6.500-6M10 4h6.500v6.500',
  turn: 'M6.500 21v-8a4 4 0 0 1 4-4H19M13.500 3.500 19 9l-5.500 5.500',
  sharp: 'M7 21V5l10 10M17 7.500V15H9.500',
  uturn: 'M18 21V10a5 5 0 0 0-10 0v8M3.500 13.500 8 18l4.500-4.500',
  roundabout: 'M12 22v-5.500M12 16.500a5 5 0 1 1 5-5M17 11.500h4.500M18.800 8.300l3.200 3.200-3.200 3.200',
  arrive: 'M12 21.500C10.800 18 5 15.500 5 9a7 7 0 0 1 14 0c0 6.500-5.800 9-7 12.500zM12 11.300a2.300 2.300 0 1 0 0-4.600 2.300 2.300 0 0 0 0 4.600z',
};

function setTurnIcon(svg, { icon, mirror }) {
  svg.style.display = icon ? '' : 'none';
  if (!icon) return;
  svg.firstElementChild.setAttribute('d', TURN_PATHS[icon]);
  svg.style.transform = mirror ? 'scaleX(-1)' : '';
}

/** Consigne du haut : distance, rue à prendre, puis manœuvre en toutes lettres. */
function renderTurn({ icon, mirror = false, distance, action, street, chained = null }) {
  setTurnIcon($('turn-icon'), { icon, mirror });
  $('turn-distance').textContent = distance;
  $('turn-street').textContent = street || action;
  $('turn-action').textContent = street ? action : '';
  $('next-turn').hidden = !chained;
  if (chained) setTurnIcon($('next-icon'), chained);
}

function renderRemaining(meters) {
  const seconds = guide.route.duration * (meters / guide.route.total);
  const minutes = Math.max(1, Math.round(seconds / 60));
  $('nav-eta').textContent = formatArrival(seconds);
  $('nav-time').textContent = minutes < 60 ? minutes : `${Math.floor(minutes / 60)}:${String(minutes % 60).padStart(2, '0')}`;
  $('nav-time-unit').textContent = minutes < 60 ? 'min' : 'h';
  [$('nav-distance').textContent, $('nav-distance-unit').textContent] = formatDistance(meters).split(/\s(?=k?m$)/);
}

/** Bouton contextuel : place suivante si l'on vise une place moto, sinon places à l'arrivée. */
function renderNavButton() {
  const { target, arrived } = guide;
  $('nav-target').textContent = arrived && target.spot
    ? 'Je peux te guider vers la place suivante.' : `Vers ${target.name}`;
  const nextLabel = isMissing(target) ? 'Aller à la place suivante' : 'C\'est plein, place suivante';
  $('btn-nav-parking').textContent = target.spot ? nextLabel : 'Places moto à l\'arrivée';
  $('btn-nav-parking').hidden = !target.spot && (target.kind === 'fuel' || !isInParis(target));
  renderVotes();
}

function setSound(on) {
  guide.sound = on;
  $('btn-sound').setAttribute('aria-pressed', String(on));
  if (!on && 'speechSynthesis' in window) speechSynthesis.cancel();
}

// ---------- Départ, changement de destination, fin ----------

/** Appelée au clic sur « Démarrer », avec l'itinéraire déjà calculé. */
function startGuide(target, route) {
  guide.active = true;
  guide.refused.clear();
  // Le son doit être débloqué pendant le clic, sinon les navigateurs mobiles le refusent
  try { guide.audio ??= new AudioContext(); guide.audio.resume(); } catch { /* pas de bip */ }
  say('C\'est parti');

  document.body.classList.add('guiding');
  $('banner').hidden = false;
  $('btn-compass').hidden = true;
  setFollowMe(false);
  drawMe();
  showDetails();
  startDriving();
  keepScreenOn();
  goTo(target, route);
  startTracking();
}

/** Vise un lieu. Sans itinéraire fourni, il est calculé depuis la position actuelle. */
function goTo(target, route = null) {
  Object.assign(guide, { target, route: null, arrived: false, turnAt: null });
  setTargetPin(target);
  $('zone-alert').hidden = true;
  $('btn-stop').textContent = 'Fin';
  renderNavButton();
  showView('nav');
  if (route) {
    useRoute(route);
    return;
  }
  drawRoute(null);
  renderTurn({ icon: null, distance: '', street: 'Calcul de l\'itinéraire…', action: '' });
  requestRoute();
}

/** La place est pleine : on part vers la plus proche d'elle, sauf celles déjà refusées. */
function goToNextSpot() {
  guide.refused.add(guide.target);
  const [next] = nearestSpots(lonLat(guide.target), 1, guide.refused);
  if (!next) return;
  say(`Place suivante, ${next.place.name}`);
  goTo(next.place);
}

function stopGuide() {
  guide.active = false;
  guide.requestId += 1;
  guide.wakeLock?.release().catch(() => {});
  guide.wakeLock = null;
  if ('speechSynthesis' in window) speechSynthesis.cancel();
  document.body.classList.remove('guiding');
  $('banner').hidden = true;
  $('zone-alert').hidden = true;
  stopDriving();
  closePlace();
  drawMe();
  showDetails();
}

/** Empêche l'écran de s'éteindre. Le verrou saute quand la page passe en arrière-plan. */
async function keepScreenOn() {
  try {
    guide.wakeLock = await navigator.wakeLock?.request('screen');
  } catch { /* refusé, par exemple en économie d'énergie */ }
}

$('btn-stop').addEventListener('click', stopGuide);
$('btn-sound').addEventListener('click', () => setSound(!guide.sound));
$('btn-nav-parking').addEventListener('click', () => {
  if (guide.target.spot) {
    goToNextSpot();
  } else {
    holdFollow(); // la carte reste sur les places proposées jusqu'au choix
    openNearby('parking', guide.target);
  }
});
$('btn-overview').addEventListener('click', () => {
  if (!guide.route) return;
  holdFollow();
  pauseFollow(); // reprise automatique après quelques secondes
  const { index } = locateOnRoute(guide.route, guide.progress);
  showAll([lonLat(state.position), ...guide.route.coords.slice(index)]);
});
document.addEventListener('visibilitychange', () => {
  if (guide.active && document.visibilityState === 'visible') keepScreenOn();
});
