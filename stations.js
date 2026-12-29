/*
 * Stations-service les plus proches, avec le prix du carburant choisi.
 *
 * Prix déclarés par les stations à l'État (DGCCRF), publiés en continu en Licence Ouverte.
 * On demande les 100 stations autour d'un point arrondi à 1 km, puis on trie ici : le service
 * ne reçoit pas la position exacte, et changer de carburant ne refait pas de requête.
 */
'use strict';

const STATIONS_URL = 'https://data.economie.gouv.fr/api/explore/v2.1/catalog/datasets/'
  + 'prix-des-carburants-en-france-flux-instantane-v2/records';
const STATIONS_RADIUS_KM = 40;
const STATIONS_REUSE_MS = 10 * 60000;
const PRICE_MAX_AGE_DAYS = 30; // au-delà, la station est sans doute fermée ou ne déclare plus
const FUEL_KEY = 'gps-moto-carburant';

// Préfixe des champs dans les données, et nom affiché
const FUELS = { e10: 'SP95-E10', sp95: 'SP95', sp98: 'SP98', e85: 'E85' };

let fuel = FUELS[store.get(FUEL_KEY)] ? store.get(FUEL_KEY) : 'e10';
let lastStations = { key: '', at: 0, promise: null };

/** Stations autour d'un point. La dernière réponse est gardée 10 minutes. */
function fetchStations([lon, lat]) {
  const key = `${lon.toFixed(2)} ${lat.toFixed(2)}`;
  if (key !== lastStations.key || Date.now() - lastStations.at > STATIONS_REUSE_MS) {
    const point = `geom'POINT(${key})'`;
    const promise = getJson(STATIONS_URL, {
      where: `within_distance(geom, ${point}, ${STATIONS_RADIUS_KM}km)`,
      order_by: `distance(geom, ${point})`,
      select: ['adresse', 'cp', 'ville', 'pop', 'geom', 'horaires_automate_24_24',
        ...Object.keys(FUELS).flatMap((name) => [`${name}_prix`, `${name}_maj`])].join(),
      limit: 100,
    }).then(({ results: rows }) => rows);
    lastStations = { key, at: Date.now(), promise };
    promise.catch(() => { if (lastStations.promise === promise) lastStations.key = ''; }); // échec : à refaire
  }
  return lastStations.promise;
}

/** Âge d'un prix en jours, d'après sa date de déclaration. */
function priceAge(date) {
  const day = new Date(date.slice(0, 10));
  const today = new Date(new Date().toLocaleDateString('sv-SE')); // format AAAA-MM-JJ
  return Math.max(0, Math.round((today - day) / 86400000));
}

/** Les adresses sont saisies à la main : « 14 AVENUE FOCH », « RD806 »… */
const formatStation = (address) => formatStreet('', address)
  .replace(/(^|\s)(r?[dn]|a) ?\d+\b/gi, (road) => road.toUpperCase());

/** Convertit une ligne en choix, ou null si le carburant voulu n'y est pas. */
function toStation(row, from) {
  const price = row[`${fuel}_prix`];
  const updated = row[`${fuel}_maj`];
  if (!price || !updated || !row.geom) return null;
  const age = priceAge(updated);
  if (age > PRICE_MAX_AGE_DAYS) return null;
  const { lon, lat } = row.geom;
  return {
    price, age,
    onMotorway: row.pop === 'A',
    alwaysOpen: row.horaires_automate_24_24 === 'Oui',
    distance: metersBetween(from, [lon, lat]),
    place: {
      lon, lat, kind: 'fuel', name: formatStation(row.adresse || 'Station-service'),
      detail: `${FUELS[fuel]} à ${formatPrice(price)} · ${row.cp} ${row.ville}`,
    },
  };
}

const formatPrice = (price) => `${price.toLocaleString('fr-FR', { minimumFractionDigits: 3 })} €`;

NEARBY.fuel = {
  title: 'Stations les plus proches',
  note: 'Prix au litre déclarés par les stations. Distances à vol d\'oiseau. Horaires non garantis.',
  empty: 'Aucune station ne déclare ce carburant à moins de 40 km. Essaie un autre carburant.',
  failed: 'Prix des carburants indisponibles. Vérifie ta connexion, puis réessaie.',
  loading: () => 'Recherche des stations…',
  async find(point) {
    const rows = await fetchStations(point);
    return rows.map((row) => toStation(row, point)).filter(Boolean).sort((a, b) => a.distance - b.distance);
  },
  row({ price, age, distance, onMotorway, alwaysOpen }, choices) {
    const best = price === Math.min(...choices.map((choice) => choice.price));
    return {
      best,
      aside: formatPrice(price),
      detail: [
        formatDistance(distance),
        best && choices.length > 1 ? 'le moins cher' : '',
        onMotorway ? 'sur autoroute' : '',
        alwaysOpen ? 'automate 24 h/24' : '',
        age > 1 ? `prix d'il y a ${age} jours` : '',
      ].filter(Boolean).join(' · '),
    };
  },
};

function renderFuelTypes() {
  $('fuel-types').replaceChildren(...Object.entries(FUELS).map(([name, label]) => {
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'chip';
    button.textContent = label;
    button.setAttribute('aria-pressed', String(name === fuel));
    button.addEventListener('click', () => {
      fuel = name;
      store.set(FUEL_KEY, fuel);
      renderFuelTypes();
      loadNearby();
    });
    return button;
  }));
}

renderFuelTypes();
