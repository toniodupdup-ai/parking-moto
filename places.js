/*
 * Places moto : les 5 plus proches d'un point, à Paris.
 *
 * On télécharge une fois tous les emplacements (environ 6 300) après l'affichage de la carte, puis
 * les distances sont calculées dans le navigateur : la position n'est pas envoyée à Paris Data.
 */
'use strict';

const DATASET_URL = 'https://opendata.paris.fr/api/explore/v2.1/catalog/datasets/'
  + 'stationnement-voie-publique-emplacements/exports/json';

// Régimes ouverts aux motos. "2RM" vise les bornes de recharge Bélib' 2RM.
const DATASET_FILTER = 'regpar like "Motos payant" or regpar like "2RM" '
  + 'or (regpri="2 ROUES" and regpar="Mixte")';
const DATASET_FIELDS = 'regpar,plarel,numvoie,compnumvoie,typevoie,nomvoie,arrond,datereleve,geo_point_2d';

const SPOTS_KEY = 'parking-moto-v2';
const OLD_SPOTS_KEY = 'parking-moto-v1'; // cache de l'ancienne version, supprimé au premier usage
const SPOTS_MAX_AGE_MS = 24 * 60 * 60 * 1000;
const NEAREST_COUNT = 5;
const OUTSIDE_PARIS_M = 2000; // au-delà, on considère le point hors de Paris

const STREET_TYPES = {
  R: 'Rue', AV: 'Avenue', BD: 'Boulevard', PL: 'Place', QU: 'Quai', VLA: 'Villa', PAS: 'Passage',
  ALL: 'Allée', SQ: 'Square', RTE: 'Route', CRS: 'Cours', IMP: 'Impasse', CITE: 'Cité',
  VOI: 'Voie',
};
const SMALL_WORDS = new Set(['de', 'du', 'des', 'la', 'le', 'les', 'et', 'au', 'aux', 'à', 'en', 'sur']);

// Recherche en cours : { around, start, choices: [{ place, distance }] }.
// around = null : autour de moi, et start = la position utilisée.
const parking = { around: null, start: null, choices: [] };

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

const formatPlaces = (n) => (n ? `${n} place${n > 1 ? 's' : ''}` : 'Nombre inconnu');

function formatRegime(regime) {
  if (/rotatif/i.test(regime)) return 'payant rotatif';
  if (/payant mixte/i.test(regime)) return 'payant mixte';
  if (/2RM/.test(regime)) return 'recharge électrique';
  return 'vélos et motos';
}

function formatDistrict(district, lon) {
  if (district >= 1 && district <= 20) return district === 1 ? 'Paris 1er' : `Paris ${district}e`;
  return lon < 2.35 ? 'Bois de Boulogne' : 'Bois de Vincennes';
}

/** Convertit une ligne de Paris Data en lieu (voir app.js). */
function toSpot(row) {
  const { lon, lat } = row.geo_point_2d;
  // Champ libre : tantôt "BIS", tantôt "angle rue X", tantôt "Travaux du ... au ..."
  const extra = (row.compnumvoie || '').replace(/\*+/g, '').trim();
  const isSuffix = /^(bis|ter|quater)$/i.test(extra);
  const number = row.numvoie ? `${row.numvoie}${isSuffix ? ` ${extra.toLowerCase()}` : ''} ` : '';
  const year = Number((row.datereleve || '').slice(0, 4));
  return {
    lon, lat,
    kind: 'parking',
    name: number + formatStreet(row.typevoie, row.nomvoie),
    detail: formatDistrict(row.arrond, lon),
    spot: {
      places: row.plarel || 0,
      regime: formatRegime(row.regpar),
      note: [
        !isSuffix && /\p{L}{3}/u.test(extra) ? `Indication de la Ville : ${extra}.` : '',
        year > 2000 ? `Relevé sur place en ${year}.` : '',
      ].filter(Boolean).join(' '),
    },
  };
}

async function downloadSpots() {
  const params = new URLSearchParams({ where: DATASET_FILTER, select: DATASET_FIELDS });
  const response = await fetch(`${DATASET_URL}?${params}`);
  if (!response.ok) throw new Error(`Paris Data a répondu ${response.status}`);
  const spots = (await response.json()).filter((row) => row.geo_point_2d).map(toSpot);
  if (!spots.length) throw new Error('Paris Data n\'a renvoyé aucun emplacement');
  store.set(SPOTS_KEY, { savedAt: Date.now(), spots });
  state.spots = spots;
}

let spotsLoading = null;

/** Charge les places une seule fois, même si on les demande pendant le chargement. */
function loadSpots() {
  spotsLoading ??= readSpots().catch((error) => {
    spotsLoading = null; // on pourra réessayer
    throw error;
  });
  return spotsLoading;
}

/** Lit les places gardées dans le navigateur, sinon les télécharge. Elles y restent un jour. */
async function readSpots() {
  try { localStorage.removeItem(OLD_SPOTS_KEY); } catch { /* stockage désactivé */ }
  const cache = store.get(SPOTS_KEY);
  if (!cache?.spots?.length) {
    await downloadSpots();
    return;
  }
  state.spots = cache.spots;
  if (Date.now() - cache.savedAt > SPOTS_MAX_AGE_MS) downloadSpots().catch(console.error);
}

/** Les places les plus proches d'un point [lon, lat], sauf celles à écarter. */
function nearestSpots(point, count, except = new Set()) {
  return state.spots
    .filter((place) => !except.has(place))
    .map((place) => ({ place, distance: metersBetween(point, lonLat(place)) }))
    .sort((a, b) => a.distance - b.distance)
    .slice(0, count);
}

// ---------- Choix parmi les 5 plus proches ----------

/** Propose les places autour d'un lieu, ou autour de la position si around est null. */
async function openParking(around = null) {
  Object.assign(parking, { around, start: null, choices: [] });
  if (!guide.active) {
    resetMap();
    setFollowMe(false);
    if (around) {
      state.place = around; // pour revenir à sa fiche en fermant
      setTargetPin(around);
    }
  }
  $('parking-around').textContent = around ? `Autour de : ${around.name}` : 'Autour de toi';
  $('parking-list').replaceChildren();
  $('parking-note').hidden = true;
  setParkingStatus(state.spots.length || store.get(SPOTS_KEY)
    ? 'Recherche des places…' : 'Premier chargement des places de Paris, une quinzaine de secondes au plus…');
  showView('parking');

  try {
    const [center] = await Promise.all([around || ensurePosition(), loadSpots()]);
    if (parking.around !== around || document.body.dataset.view !== 'parking') return;
    parking.start = lonLat(center);
    showChoices(nearestSpots(parking.start, NEAREST_COUNT), center);
  } catch (error) {
    console.error(error);
    setParkingStatus(/Localisation|Position|navigateur/.test(error.message)
      ? `${error.message} Tu peux aussi chercher un lieu, puis toucher « Places moto à côté ».`
      : 'Impossible de charger les places. Vérifie ta connexion, puis réessaie.');
  }
}

/** Appelée à chaque position : si l'on est en fait ailleurs, on refait la liste. */
function checkParkingStart(position) {
  if (document.body.dataset.view !== 'parking' || parking.around || !parking.start) return;
  if (metersBetween(parking.start, lonLat(position)) <= START_MOVED_M) return;
  parking.start = lonLat(position);
  showChoices(nearestSpots(parking.start, NEAREST_COUNT), position);
}

function setParkingStatus(message) {
  $('parking-status').textContent = message;
  $('parking-status').hidden = !message;
}

function showChoices(choices, center) {
  if (choices[0].distance > OUTSIDE_PARIS_M) {
    setParkingStatus('Aucune place connue par ici : les données couvrent seulement Paris.');
    return;
  }
  parking.choices = choices;
  setParkingStatus('');
  $('parking-note').hidden = false;
  if (!guide.active) drawMe();
  $('parking-list').replaceChildren(...choices.map(({ place, distance }, index) => {
    const badge = document.createElement('span');
    badge.className = 'badge badge-number';
    badge.textContent = index + 1;
    return renderRow({
      badge, title: place.name, detail: `${formatPlaces(place.spot.places)}, ${place.spot.regime}`,
      aside: formatDistance(distance), onClick: () => chooseSpot(place),
    });
  }));
  setSpotPins(choices, chooseSpot);
  // Le panneau vient de grandir : on cadre une fois sa nouvelle taille connue
  requestAnimationFrame(() => showAll([lonLat(center), ...choices.map(({ place }) => lonLat(place))]));
}

/** Place choisie dans la liste ou sur la carte : aperçu du trajet, ou nouveau cap si l'on roule déjà. */
function chooseSpot(place) {
  setSpotPins([]);
  if (guide.active) {
    goTo(place);
    resumeFollow();
  } else {
    previewRoute(place);
  }
}

function closeParking() {
  setSpotPins([]);
  if (guide.active) {
    showView('nav');
    resumeFollow();
  } else if (parking.around) {
    openPlace(parking.around);
  } else {
    closePlace();
  }
}

$('btn-nearest').addEventListener('click', () => openParking(null));
