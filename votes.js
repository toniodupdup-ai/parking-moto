/*
 * Vote « Cet emplacement existe ? », une fois sur place.
 *
 * Les relevés de la Ville datent parfois de plusieurs années : une place peut avoir disparu.
 * Un « Non » retire la place des propositions, un « Oui » la marque comme confirmée.
 * Les votes restent dans ce navigateur : ils ne sont pas partagés avec les autres utilisateurs.
 */
'use strict';

const VOTES_KEY = 'gps-moto-votes';
const VOTE_MAX_M = 50; // distance maximale pour voter hors guidage, le GPS étant imprécis en ville

// { "lon,lat": { exists: true ou false, at: date du vote } }
let votes = store.get(VOTES_KEY) || {};

const isConfirmed = (place) => votes[spotKey(place)]?.exists === true;
const isMissing = (place) => votes[spotKey(place)]?.exists === false;
const isOnSite = (place) => Boolean(state.position)
  && Date.now() - state.position.at < FRESH_POSITION_MS
  && metersBetween(lonLat(state.position), lonLat(place)) <= VOTE_MAX_M;

/** Enregistre un vote, ou l'efface si exists = null. */
function saveVote(place, exists) {
  const { [spotKey(place)]: previous, ...others } = votes;
  votes = exists === null ? others : { ...others, [spotKey(place)]: { exists, at: Date.now() } };
  store.set(VOTES_KEY, votes);
  if (guide.active) {
    renderNavButton(); // met aussi les votes à jour
  } else {
    renderVotes();
    renderNextSpot(place);
  }
}

/** Remplit un bloc de vote : la question, ou la réponse déjà donnée. Vide si place est null. */
function renderVote(box, place) {
  box.hidden = !place;
  // Rien à redessiner : remplacer un bouton pendant un appui ferait perdre l'appui
  const content = place ? `${spotKey(place)} ${votes[spotKey(place)]?.exists}` : '';
  if (box.dataset.content === content) return;
  box.dataset.content = content;
  if (!place) return;
  const button = (label, className, exists) => {
    const element = document.createElement('button');
    element.type = 'button';
    element.className = className;
    element.textContent = label;
    element.addEventListener('click', () => saveVote(place, exists));
    return element;
  };
  const text = document.createElement('p');
  if (isConfirmed(place) || isMissing(place)) {
    text.textContent = isConfirmed(place)
      ? 'Merci, emplacement confirmé.' : 'C\'est noté : cet emplacement ne te sera plus proposé.';
    box.replaceChildren(text, button('Annuler', 'link', null));
  } else {
    text.textContent = 'Cet emplacement existe ?';
    box.replaceChildren(text, button('Oui', 'btn', true), button('Non', 'btn', false));
  }
}

/** Met à jour les deux endroits où l'on peut voter, et le rappel dans les options. */
function renderVotes() {
  const { target, arrived, active } = guide;
  renderVote($('nav-vote'), active && arrived && target.spot ? target : null);
  renderVote($('route-vote'), !active && preview.target?.spot && isOnSite(preview.target) ? preview.target : null);

  const missing = Object.values(votes).filter(({ exists }) => !exists).length;
  $('missing-spots').hidden = !missing;
  $('missing-count').textContent = missing > 1
    ? `${missing} emplacements signalés absents ne te sont plus proposés.`
    : 'Un emplacement signalé absent ne t\'est plus proposé.';
}

$('btn-restore-spots').addEventListener('click', () => {
  votes = Object.fromEntries(Object.entries(votes).filter(([, { exists }]) => exists));
  store.set(VOTES_KEY, votes);
  renderVotes();
  toast('Tous les emplacements sont à nouveau proposés');
});
