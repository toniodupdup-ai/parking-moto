/*
 * Favoris Maison et Travail : un geste depuis l'accueil affiche le trajet.
 * Les deux adresses restent dans ce navigateur.
 */
'use strict';

const FAVORITES_KEY = 'gps-moto-favoris';
const FAVORITES = {
  home: { name: 'Maison', prompt: 'Adresse de la maison' },
  work: { name: 'Travail', prompt: 'Adresse du travail' },
};
const SEARCH_PROMPT = $('query').placeholder;

let favoriteToSet = null; // favori dont on est en train de chercher l'adresse

const getFavorites = () => store.get(FAVORITES_KEY) || {};

function renderFavorites() {
  const saved = getFavorites();
  for (const key of Object.keys(FAVORITES)) {
    $(`favorite-${key}`).querySelector('small').textContent = saved[key]?.address || 'Ajouter';
  }
}

function openFavorite(key) {
  const saved = getFavorites()[key];
  if (!saved) {
    askFavorite(key);
    return;
  }
  const { address, city, lon, lat } = saved;
  previewRoute({
    name: FAVORITES[key].name, detail: [address, city].filter(Boolean).join(', '), lon, lat, kind: 'address', favorite: key,
  });
}

/** Ouvre la recherche ; le prochain lieu choisi devient le favori (voir choosePlace). */
function askFavorite(key) {
  setFavoriteToSet(key);
  $('query').focus();
}

function setFavoriteToSet(key) {
  favoriteToSet = key;
  document.body.classList.toggle('choosing-favorite', key !== null);
  $('query').placeholder = key ? FAVORITES[key].prompt : SEARCH_PROMPT;
}

function saveFavorite(key, { name, detail, lon, lat }) {
  store.set(FAVORITES_KEY, { ...getFavorites(), [key]: { address: name, city: detail, lon, lat } });
  renderFavorites();
  toast(`${FAVORITES[key].name} : adresse enregistrée`);
}

function removeFavorite(key) {
  const { [key]: removed, ...others } = getFavorites();
  store.set(FAVORITES_KEY, others);
  renderFavorites();
  toast(`${FAVORITES[key].name} : adresse supprimée`);
}

for (const key of Object.keys(FAVORITES)) $(`favorite-${key}`).addEventListener('click', () => openFavorite(key));
$('btn-change-favorite').addEventListener('click', () => {
  const { favorite } = preview.target;
  closeRoute();
  askFavorite(favorite);
});
$('btn-remove-favorite').addEventListener('click', () => {
  const { favorite } = preview.target;
  closeRoute();
  removeFavorite(favorite);
});
renderFavorites();
