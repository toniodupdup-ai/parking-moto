/*
 * Les 5 plus proches : liste numérotée et pastilles sur la carte, puis trajet vers le choix.
 *
 * Commun aux places moto (places.js) et aux stations-service (stations.js). Chaque famille
 * s'inscrit dans NEARBY avec :
 *   title, note, empty, failed   textes du panneau
 *   loading()                    message d'attente
 *   find(point)                  tous les choix [{ place, distance }], du plus proche au plus loin
 *   row(choice, choices)         { detail, aside, best } : contenu d'une ligne de la liste
 */
'use strict';

const NEAREST_COUNT = 5;
const NEARBY = {};

// Recherche en cours. around = null : autour de moi, et start = la position utilisée.
const nearby = { kind: 'parking', around: null, start: null, choices: [], id: 0 };

/** Propose les 5 plus proches d'un lieu, ou de la position si around est null. */
function openNearby(kind, around = null) {
  Object.assign(nearby, { kind, around, choices: [] });
  if (!guide.active) {
    resetMap();
    setFollowMe(false);
    if (around) {
      state.place = around; // pour revenir à sa fiche en fermant
      setTargetPin(around);
    }
  }
  $('nearby-title').textContent = NEARBY[kind].title;
  $('nearby-around').textContent = around ? `Autour de : ${around.name}` : 'Autour de toi';
  $('nearby-note').textContent = NEARBY[kind].note;
  $('fuel-types').hidden = kind !== 'fuel';
  showView('nearby');
  loadNearby();
}

async function loadNearby() {
  nearby.id += 1;
  const { id, around } = nearby;
  const family = NEARBY[nearby.kind];
  const isCurrent = () => id === nearby.id && document.body.dataset.view === 'nearby';
  nearby.start = null;
  $('nearby-list').replaceChildren();
  $('nearby-note').hidden = true;
  setNearbyStatus(family.loading());
  try {
    const start = lonLat(around || await ensurePosition());
    const choices = (await family.find(start)).slice(0, NEAREST_COUNT);
    if (!isCurrent()) return;
    Object.assign(nearby, { start, choices });
    showChoices();
  } catch (error) {
    if (!isCurrent()) return;
    console.error(error);
    setNearbyStatus(/Localisation|Position|navigateur/.test(error.message) ? error.message : family.failed);
  }
}

/** Appelée à chaque position : si l'on est en fait ailleurs, on refait la liste. */
function checkNearbyStart(position) {
  if (document.body.dataset.view !== 'nearby' || nearby.around || !nearby.start) return;
  if (metersBetween(nearby.start, lonLat(position)) > START_MOVED_M) loadNearby();
}

function setNearbyStatus(message) {
  $('nearby-status').textContent = message;
  $('nearby-status').hidden = !message;
}

function showChoices() {
  const { choices, start } = nearby;
  const family = NEARBY[nearby.kind];
  if (!guide.active) drawMe();
  setSpotPins(choices, chooseNearby);
  setNearbyStatus(choices.length ? '' : family.empty);
  $('nearby-note').hidden = !choices.length;
  $('nearby-list').replaceChildren(...choices.map((choice, index) => {
    const badge = document.createElement('span');
    badge.className = 'badge badge-number';
    badge.textContent = index + 1;
    return renderRow({
      badge, title: choice.place.name, ...family.row(choice, choices), onClick: () => chooseNearby(choice.place),
    });
  }));
  if (!choices.length) return;
  // Le panneau vient de grandir : on cadre une fois sa nouvelle taille connue
  requestAnimationFrame(() => showAll([start, ...choices.map(({ place }) => lonLat(place))]));
}

/** Choix dans la liste ou sur la carte : aperçu du trajet, ou nouveau cap si l'on roule déjà. */
function chooseNearby(place) {
  setSpotPins([]);
  if (guide.active) {
    goTo(place);
    resumeFollow();
  } else {
    previewRoute(place);
  }
}

function closeNearby() {
  nearby.id += 1; // ignore une recherche encore en cours
  setSpotPins([]);
  if (guide.active) {
    showView('nav');
    resumeFollow();
  } else if (nearby.around) {
    openPlace(nearby.around);
  } else {
    closePlace();
  }
}

$('btn-nearest').addEventListener('click', () => openNearby('parking'));
$('btn-stations').addEventListener('click', () => openNearby('fuel'));
