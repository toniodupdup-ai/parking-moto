/*
 * Photo d'une place moto, pour juger l'endroit avant d'y aller.
 *
 * Les photos viennent de Panoramax, la base libre de photos de rue. Celles commandées par la Ville
 * de Paris sont bien orientées et situées à 2 m près : elles passent d'abord. Sinon, on recadre
 * une photo à 360° d'un contributeur vers la place. À défaut, il reste le lien vers Street View.
 *
 * On ne cherche que pour la place affichée : le service est public et ralentit s'il est trop sollicité.
 */
'use strict';

const PHOTO_URL = 'https://api.panoramax.xyz/api/search';
const PHOTO_IDEAL_M = 13;   // recul qui montre la place et la rue autour
const PHOTO_APART_M = 5;    // écart minimal entre deux vues proposées
const PHOTO_MAX_VIEWS = 3;
const PHOTO_CROP_DEG = 100; // largeur montrée d'une photo à 360°
const PHOTO_RATIO = 1.9;    // largeur sur hauteur du cadre, comme les photos de la Ville (voir style.css)
const PHOTO_CAMERA_M = 2.3; // hauteur habituelle de l'appareil, sur le toit d'une voiture
const PHOTO_HORIZON = 46;   // hauteur de l'horizon dans le cadre, en %
const PHOTO_LICENCES = { 'etalab-2.0': 'Licence Ouverte', 'CC-BY-SA-4.0': 'CC BY-SA 4.0' };

const photo = { views: [], index: 0, id: 0 };
const knownViews = new Map(); // vues déjà trouvées, pour revenir à une place sans nouvelle requête

/** Convertit une réponse de Panoramax en vue, ou null si la place n'y est pas visible. */
function toView({ id, geometry, properties, providers, assets }, spot) {
  const from = geometry.coordinates;
  const field = properties['pers:interior_orientation']?.field_of_view;
  const azimuth = properties['view:azimuth'];
  const url = assets.sd?.href;
  if (!field || azimuth === undefined || !url?.startsWith('https://')) return null;
  // Angle entre le centre de la photo et la place, de -180 à 180, négatif à gauche
  const angle = turnBetween(azimuth, bearingBetween(from, lonLat(spot)));
  const isRound = field === 360;
  if (!isRound && Math.abs(angle) > field / 2 - 8) return null;
  const author = providers?.at(-1)?.name || 'auteur inconnu';
  const isOfficial = author.includes('Ville de Paris');
  const distance = metersBetween(from, lonLat(spot));
  const date = new Date(properties.datetime);
  const age = (Date.now() - date) / (365 * 86400000);
  return {
    id, url, from, angle, field, isRound, isOfficial, author, date, distance,
    license: PHOTO_LICENCES[properties.license] || properties.license || '',
    // Plus le score est bas, meilleure est la vue
    score: (isOfficial ? 0 : 60) + (isRound ? 30 : Math.abs(angle) / 3) + Math.abs(distance - PHOTO_IDEAL_M) + 2 * age,
  };
}

/** Cherche jusqu'à 3 vues de la place, prises d'endroits différents, la meilleure d'abord. */
async function findViews(spot) {
  const key = spotKey(spot);
  if (knownViews.has(key)) return knownViews.get(key);
  const { features } = await getJson(PHOTO_URL, {
    place_position: key, place_distance: '4-30', place_fov_tolerance: 40, limit: 30,
  });
  const views = [];
  const sorted = features.map((item) => toView(item, spot)).filter(Boolean).sort((a, b) => a.score - b.score);
  for (const view of sorted) {
    if (views.length === PHOTO_MAX_VIEWS) break;
    if (views.every(({ from }) => metersBetween(from, view.from) >= PHOTO_APART_M)) views.push(view);
  }
  knownViews.set(key, views);
  return views;
}

/** Complète l'aperçu du trajet si le lieu est une place moto. */
async function showPhoto(place) {
  photo.id += 1;
  const { id } = photo;
  $('spot-photo').hidden = !place.spot;
  $('spot-actions').hidden = !place.spot;
  if (!place.spot) return;
  photo.views = [];
  $('link-street-view').href = `https://www.google.com/maps/@?${new URLSearchParams({
    api: '1', map_action: 'pano', viewpoint: `${place.lat},${place.lon}`,
  })}`;
  renderNextSpot(place);
  renderPhotoMessage('Recherche d\'une photo…');
  try {
    const views = await findViews(place);
    if (id !== photo.id) return;
    photo.views = views;
    if (views.length) renderView(0);
    else renderPhotoMessage('Pas de photo libre de cette place. Essaie Street View.');
  } catch (error) {
    if (id !== photo.id) return;
    console.error(error);
    renderPhotoMessage('Photo indisponible pour le moment. Essaie Street View.');
  }
}

function renderPhotoMessage(message) {
  $('photo-frame').classList.remove('ready');
  $('photo-message').textContent = message;
  $('photo-pin').hidden = true;
  $('btn-next-view').hidden = true;
  $('photo-caption').hidden = true;
}

/** Affiche une vue, une fois l'image téléchargée. */
async function renderView(index) {
  const { id, views } = photo;
  const view = views[index];
  photo.index = index;
  const image = new Image();
  image.src = view.url;
  try {
    await image.decode();
  } catch {
    if (id === photo.id) renderPhotoMessage('Photo indisponible pour le moment. Essaie Street View.');
    return;
  }
  if (id !== photo.id || index !== photo.index) return;

  const frame = $('photo-frame').style;
  frame.backgroundImage = `url(${JSON.stringify(view.url)})`;
  if (view.isRound) {
    // L'image fait tout le tour : on l'agrandit, puis on centre la place (elle se répète sur les bords)
    const zoom = 360 / PHOTO_CROP_DEG;
    const center = 0.5 + view.angle / 360;
    frame.backgroundSize = `${zoom * 100}% auto`;
    frame.backgroundPosition = `${((zoom * center - 0.5) / (zoom - 1)) * 100}% 56%`;
  } else {
    frame.backgroundSize = 'cover';
    frame.backgroundPosition = 'center';
  }
  $('photo-frame').classList.add('ready');
  $('photo-message').textContent = '';
  renderPhotoPin(view);
  $('btn-next-view').hidden = views.length < 2;
  $('btn-next-view').textContent = `Autre vue ${index + 1}/${views.length}`;
  $('photo-caption').hidden = false;
  $('photo-date').textContent = `Photo de ${view.date.toLocaleDateString('fr-FR', { month: 'long', year: 'numeric' })}`;
  $('link-photo').textContent = [view.author, view.license].filter(Boolean).join(', ');
  $('link-photo').href = `https://api.panoramax.xyz/#${new URLSearchParams({ focus: 'pic', pic: view.id })}`;
}

/**
 * Repère « P » au-dessus de l'endroit où se trouve la place dans l'image. Réservé aux photos de la
 * Ville : celles des contributeurs sont situées à 5 m près, le repère tromperait.
 */
function renderPhotoPin({ isOfficial, isRound, angle, field, distance }) {
  const isPrecise = isOfficial && !isRound;
  $('photo-pin').hidden = !isPrecise;
  $('photo-pin-note').hidden = !isPrecise;
  if (!isPrecise) return;
  const radians = (degrees) => (degrees * Math.PI) / 180;
  const half = Math.tan(radians(field / 2));
  const x = Math.tan(radians(angle)) / half;  // de -1 à 1
  const y = PHOTO_CAMERA_M / distance / half; // sous l'horizon, dans la même unité
  $('photo-pin').style.left = `${50 + 50 * x}%`;
  $('photo-pin').style.top = `${PHOTO_HORIZON + 50 * y * PHOTO_RATIO}%`;
}

// ---------- Place suivante ----------

/** La place à proposer après celle-ci, dans la liste d'où l'on vient. Jamais une place votée absente. */
function spotAfter(spot) {
  const choices = preview.from === 'nearby' && nearby.kind === 'parking' ? nearby.choices : [];
  const places = choices.map(({ place }) => place);
  const rank = places.indexOf(spot);
  if (rank < 0) return null;
  return [...places.slice(rank + 1), ...places.slice(0, rank)].find((place) => !isMissing(place)) || null;
}

function renderNextSpot(spot) {
  $('btn-next-spot').hidden = !spotAfter(spot);
  const existing = nearby.choices.filter(({ place }) => !isMissing(place));
  const rank = existing.findIndex(({ place }) => place === spot);
  $('btn-next-spot').textContent = `Place suivante${rank < 0 ? '' : ` (${rank + 1}/${existing.length})`}`;
}

$('btn-next-spot').addEventListener('click', () => {
  const next = spotAfter(preview.target);
  if (next) previewRoute(next);
});
$('btn-next-view').addEventListener('click', () => renderView((photo.index + 1) % photo.views.length));
