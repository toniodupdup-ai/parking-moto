/*
 * Mode conduite : la caméra suit la moto, inclinée et tournée dans le sens de la marche.
 *
 * Le GPS ne donne qu'une position par seconde environ. Pour un mouvement fluide, on anime
 * la moto image par image entre deux positions, en la faisant glisser le long de l'itinéraire
 * et en anticipant légèrement selon la vitesse.
 */
'use strict';

// Au-delà de 55°, la vue porte jusqu'à l'horizon : 60 tuiles à charger au lieu de 6, et la carte saccade
const DRIVE_PITCH = 52;
const VEHICLE_MARGIN = 0.18;      // distance entre la moto et le panneau du bas, en part de la hauteur
const FREE_LOOK_MS = 10000;       // reprise du suivi après une exploration à la main
const TURN_DISTANCE_M = 120;      // on se rapproche à l'approche d'une manœuvre
const TURN_ZOOM = 17.6;
const ZOOM_BY_SPEED = [[15, 17.3], [50, 16.6], [90, 15.8], [130, 15]]; // [km/h, zoom]
const MAX_COASTING_MS = 2000;     // durée d'anticipation si le GPS se tait
const PROGRESS_EVERY_MS = 400;    // rythme auquel on grise la partie parcourue

const drive = {
  frame: 0,             // identifiant de l'animation, 0 si arrêtée
  marker: null,
  follow: true,
  held: false,          // un doigt est posé sur la carte
  resumeTimer: 0,
  shown: null,          // ce qui est affiché : { lon, lat, along, bearing, zoom }
  from: null,
  to: null,
  route: null,
  speed: 0,
  targetZoom: 17,
  top: 0,               // marge haute de la caméra (voir cameraTop)
  targetTop: 0,
  progressAt: 0,
  startedAt: 0,         // début de l'animation vers la dernière position
  duration: 1000,
  lastFrameAt: 0,
  blend: null,          // transition en cours entre la vue précédente et le suivi
  drawn: '',
};

// ---------- Calculs ----------

const mix = (a, b, t) => a + (b - a) * t;
/** Écart entre deux caps, par le plus court chemin (-180 à 180). */
const turnBetween = (a, b) => ((((b - a) % 360) + 540) % 360) - 180;
/** Part du chemin à faire pendant dt pour un amorti de constante tau. */
const damping = (dt, tau) => 1 - Math.exp(-dt / tau);

/** Cap de la route, mesuré sur quelques mètres pour arrondir les virages. */
function bearingOnRoute(route, along) {
  const start = Math.min(along, route.total - 15);
  return bearingBetween(pointOnRoute(route, start - 3), pointOnRoute(route, start + 12));
}

/** Marge haute qui place la moto dans le tiers bas de la carte, au-dessus du panneau. */
function cameraTop() {
  const height = map.getContainer().clientHeight;
  const covered = isWide() ? 0 : height - $('sheet').getBoundingClientRect().top;
  const vehicleY = height - covered - height * VEHICLE_MARGIN;
  return Math.max(0, 2 * vehicleY - height);
}

function zoomForSpeed(kmh) {
  const next = ZOOM_BY_SPEED.findIndex(([speed]) => speed >= kmh);
  if (next === 0) return ZOOM_BY_SPEED[0][1];
  if (next === -1) return ZOOM_BY_SPEED[ZOOM_BY_SPEED.length - 1][1];
  const [s1, z1] = ZOOM_BY_SPEED[next - 1];
  const [s2, z2] = ZOOM_BY_SPEED[next];
  return mix(z1, z2, (kmh - s1) / (s2 - s1));
}

// ---------- Nouvelle position ----------

/**
 * Appelée par guidage.js à chaque position GPS.
 * route et along sont renseignés quand la moto est sur l'itinéraire, sinon on suit le GPS brut.
 */
function driveTo({ route = null, along = null, turnDistance = Infinity }) {
  const { lon, lat, heading, speed } = state.position;
  const now = performance.now();
  const interval = Math.min(2000, Math.max(250, now - drive.startedAt));

  if (!drive.shown) {
    drive.shown = {
      lon, lat, along, zoom: TURN_ZOOM,
      bearing: route ? bearingOnRoute(route, along) : (heading ?? map.getBearing()),
    };
    drive.top = cameraTop();
    createVehicle();
    startBlend(1200);
  }
  const { shown } = drive;
  if (route !== drive.route || shown.along === null) shown.along = along;

  let target = null;
  if (route) {
    // On vise où la moto sera à la prochaine position, sans reculer pour un écart de GPS
    target = along + (speed * interval) / 1000;
    if (shown.along > target && shown.along - target < 15) target = shown.along;
  }
  Object.assign(drive, {
    route, speed, startedAt: now, duration: interval,
    from: { lon: shown.lon, lat: shown.lat, along: shown.along },
    to: { lon, lat, along: target, bearing: speed > 1.5 ? heading : null },
    targetZoom: turnDistance < TURN_DISTANCE_M ? TURN_ZOOM : zoomForSpeed(speed * 3.6),
    targetTop: cameraTop(),
  });
  $('speed-value').textContent = Math.round(speed * 3.6);
  $('speed').hidden = false;
}

// ---------- Animation ----------

function driveFrame(now) {
  drive.frame = requestAnimationFrame(driveFrame);
  const dt = Math.min(100, now - drive.lastFrameAt);
  drive.lastFrameAt = now;
  if (!drive.to) return;

  const { shown, from, to, route } = drive;
  const elapsed = now - drive.startedAt;
  const t = Math.min(1, Math.max(0, elapsed / drive.duration));
  let bearing = to.bearing ?? shown.bearing;
  if (route) {
    // Si la position suivante tarde, la moto continue un peu sur sa lancée
    const coasting = Math.min(MAX_COASTING_MS, Math.max(0, elapsed - drive.duration)) / 1000;
    shown.along = Math.min(route.total, mix(from.along, to.along, t) + drive.speed * coasting);
    [shown.lon, shown.lat] = pointOnRoute(route, shown.along);
    bearing = bearingOnRoute(route, shown.along);
    if (now - drive.progressAt > PROGRESS_EVERY_MS) {
      drive.progressAt = now;
      setRouteProgress(route, shown.along);
    }
  } else {
    shown.lon = mix(from.lon, to.lon, t);
    shown.lat = mix(from.lat, to.lat, t);
  }
  shown.bearing += turnBetween(shown.bearing, bearing) * damping(dt, 300);
  shown.zoom += (drive.targetZoom - shown.zoom) * damping(dt, 1200);
  drive.top += (drive.targetTop - drive.top) * damping(dt, 300);

  // À l'arrêt, rien ne change : on ne redessine pas, pour économiser la batterie
  const signature = [
    shown.lon.toFixed(6), shown.lat.toFixed(6), shown.bearing.toFixed(1), shown.zoom.toFixed(3),
    drive.top.toFixed(0),
    drive.follow && !drive.held,
  ].join();
  if (signature === drive.drawn && !drive.blend) return;
  drive.drawn = signature;

  drive.marker.setLngLat([shown.lon, shown.lat]).setRotation(shown.bearing);
  if (drive.follow && !drive.held) moveCamera(now);
}

function moveCamera(now) {
  const { shown, blend } = drive;
  const camera = {
    center: [shown.lon, shown.lat], zoom: shown.zoom, bearing: shown.bearing, pitch: DRIVE_PITCH,
    top: drive.top,
  };
  if (blend) {
    const t = Math.min(1, (now - blend.startedAt) / blend.duration);
    const k = t * t * (3 - 2 * t); // départ et arrivée en douceur
    camera.center = camera.center.map((value, i) => mix(blend.center[i], value, k));
    camera.bearing = blend.bearing + turnBetween(blend.bearing, camera.bearing) * k;
    for (const key of ['zoom', 'pitch', 'top']) camera[key] = mix(blend[key], camera[key], k);
    if (t === 1) drive.blend = null;
  }
  const { top, ...options } = camera;
  map.jumpTo({ ...options, padding: { top, bottom: 0, left: 0, right: 0 } });
}

/** Passe en douceur de la vue actuelle au suivi. Trop loin, on y va directement. */
function startBlend(duration) {
  const { lng, lat } = map.getCenter();
  const { shown } = drive;
  if (!shown || metersBetween([lng, lat], [shown.lon, shown.lat]) > 3000) {
    drive.blend = null;
    return;
  }
  drive.blend = {
    startedAt: performance.now(), duration, center: [lng, lat],
    zoom: map.getZoom(), bearing: map.getBearing(), pitch: map.getPitch(), top: map.getPadding().top,
  };
}

function createVehicle() {
  const element = document.createElement('div');
  element.className = 'vehicle';
  element.innerHTML = '<svg viewBox="0 0 48 48" aria-hidden="true"><circle cx="24" cy="24" r="21"/><path d="M24 9.500 35.500 35 24 29.500 12.500 35Z"/></svg>';
  drive.marker = new maplibregl.Marker({ element, rotationAlignment: 'map', pitchAlignment: 'viewport' })
    .setLngLat([drive.shown.lon, drive.shown.lat])
    .addTo(map);
}

// ---------- Début, fin, exploration à la main ----------

function startDriving() {
  Object.assign(drive, { shown: null, to: null, route: null, blend: null, held: false, drawn: '' });
  setFollow(true);
  // Replie les sources de la carte (bouton « i »), qui gêneraient la lecture en roulant
  const sources = document.querySelector('.maplibregl-ctrl-attrib');
  sources?.classList.remove('maplibregl-compact-show');
  sources?.removeAttribute('open');
  drive.lastFrameAt = performance.now();
  drive.frame ||= requestAnimationFrame(driveFrame);
}

/** Remet la carte à plat, nord en haut, sur la position actuelle. */
function stopDriving() {
  cancelAnimationFrame(drive.frame);
  clearTimeout(drive.resumeTimer);
  drive.marker?.remove();
  Object.assign(drive, { frame: 0, marker: null, shown: null, to: null });
  $('speed').hidden = true;
  $('btn-recenter').hidden = true;
  map.easeTo({
    ...(state.position ? { center: lonLat(state.position) } : {}),
    zoom: 15, pitch: 0, bearing: 0, duration: 800, padding: { top: 0, bottom: 0, left: 0, right: 0 },
  });
}

function setFollow(follow) {
  drive.follow = follow;
  $('btn-recenter').hidden = follow;
  clearTimeout(drive.resumeTimer);
}

function resumeFollow() {
  setFollow(true);
  startBlend(900);
}

/** Arrête de suivre et rend toute la carte disponible, sans reprise automatique. */
function holdFollow() {
  setFollow(false);
  map.setPadding({ top: 0, bottom: 0, left: 0, right: 0 });
}

/** L'utilisateur explore la carte : on arrête de suivre, puis on reprend après un délai. */
function pauseFollow() {
  if (!guide.active) return;
  setFollow(false); // sans toucher à la marge : cela interromprait le geste
  if (document.body.dataset.view === 'parking') return; // on attend le choix d'une place
  drive.resumeTimer = setTimeout(resumeFollow, FREE_LOOK_MS);
}

// La caméra bouge à chaque image, ce qui annulerait un geste à peine commencé :
// on la fige dès que le doigt se pose, avant même de savoir si c'est un glissement.
map.getCanvasContainer().addEventListener('pointerdown', () => {
  if (guide.active) drive.held = true;
}, { capture: true });
for (const type of ['pointerup', 'pointercancel']) {
  window.addEventListener(type, () => {
    if (!drive.held) return;
    drive.held = false;
    if (drive.follow) startBlend(300);
    else pauseFollow(); // relance le délai à la fin du geste
  });
}
map.getCanvasContainer().addEventListener('wheel', pauseFollow, { capture: true, passive: true });
for (const type of ['dragstart', 'zoomstart', 'rotatestart', 'pitchstart']) {
  map.on(type, (event) => { if (event.originalEvent) pauseFollow(); });
}
$('btn-recenter').addEventListener('click', resumeFollow);
