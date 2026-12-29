/*
 * Pluie sur le trajet, affichée avec l'aperçu de l'itinéraire.
 *
 * Open-Meteo donne la pluie prévue par quart d'heure. On l'interroge en quelques points du
 * trajet, à l'heure où l'on y passera, puis on cherche un départ au sec dans les 2 heures.
 */
'use strict';

const RAIN_URL = 'https://api.open-meteo.com/v1/forecast';
const QUARTER_S = 900;
const MAX_DELAY_QUARTERS = 8;
const RAIN_MIN_MM = 0.1; // en un quart d'heure ; en dessous, on considère qu'il fait sec
// Seuils usuels, 3 et 8 mm par heure, ramenés au quart d'heure
const RAIN_LEVELS = [[2, 'Forte pluie'], [0.75, 'Pluie modérée'], [0, 'Pluie faible']];

/** Prévisions le long du trajet : [{ after, times, amounts }], after = secondes après le départ. */
async function fetchRain(route) {
  const count = Math.min(12, Math.max(3, Math.ceil(route.duration / QUARTER_S) + 1));
  const stops = Array.from({ length: count }, (_, i) => {
    const part = i / (count - 1);
    return { after: part * route.duration, point: pointOnRoute(route, part * route.total) };
  });
  const axis = (i) => stops.map(({ point }) => point[i].toFixed(2)).join(); // environ 1 km
  const forecasts = await getJson(RAIN_URL, {
    latitude: axis(1), longitude: axis(0), minutely_15: 'precipitation', timeformat: 'unixtime',
    forecast_minutely_15: Math.ceil(route.duration / QUARTER_S) + MAX_DELAY_QUARTERS + 2,
  });
  return stops.map(({ after }, i) => ({
    after, times: forecasts[i].minutely_15.time, amounts: forecasts[i].minutely_15.precipitation,
  }));
}

/** Pluie rencontrée en partant dans delay secondes : [{ after, amount }], ou null si une prévision manque. */
function rainWhenLeaving(stops, delay) {
  const forecast = stops.map(({ after, times, amounts }) => {
    const moment = Date.now() / 1000 + delay + after;
    const slot = times.findIndex((time) => time >= moment); // une valeur couvre le quart d'heure qui la précède
    return { after, amount: amounts[slot] ?? null };
  });
  if (forecast.some(({ amount }) => amount === null)) return null;
  return forecast.filter(({ amount }) => amount >= RAIN_MIN_MM);
}

/** Phrase à afficher, et vrai s'il pleut. */
function describeRain(stops) {
  const wet = rainWhenLeaving(stops, 0);
  if (!wet) throw new Error('Prévision de pluie incomplète');
  if (!wet.length) return { isWet: false, text: 'Pas de pluie prévue sur le trajet' };
  const strongest = Math.max(...wet.map(({ amount }) => amount));
  const [, level] = RAIN_LEVELS.find(([min]) => strongest >= min);
  const when = wet[0].after === 0 ? 'dès le départ' : `vers ${formatArrival(wet[0].after)}`;
  let advice = 'Pas d\'accalmie prévue dans les 2 heures.';
  for (let quarter = 1; quarter <= MAX_DELAY_QUARTERS; quarter += 1) {
    if (rainWhenLeaving(stops, quarter * QUARTER_S)?.length === 0) {
      advice = `Au sec en partant vers ${formatArrival(quarter * QUARTER_S)}.`;
      break;
    }
  }
  return { isWet: true, text: `${level} prévue ${when}. ${advice}` };
}

function renderRain(text, isWet = false) {
  $('route-rain-text').textContent = text;
  $('route-rain').classList.toggle('wet', isWet);
}

/** Complète l'aperçu. L'itinéraire reste utilisable si la météo ne répond pas. */
async function showRain(route) {
  renderRain('Pluie : vérification…');
  try {
    const { text, isWet } = describeRain(await fetchRain(route));
    if (preview.route === route) renderRain(text, isWet);
  } catch (error) {
    console.error(error);
    if (preview.route === route) renderRain('Prévision de pluie indisponible');
  }
}
