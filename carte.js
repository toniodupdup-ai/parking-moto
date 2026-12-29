/*
 * Carte : fond, emplacements, zones de vigilance et itinéraire.
 *
 * Moteur MapLibre, qui sait pivoter et s'incliner (nécessaire au mode conduite).
 * Fond OpenFreeMap, construit avec les données OpenStreetMap.
 * Attention : MapLibre écrit les coordonnées [longitude, latitude].
 */
'use strict';

const darkMode = matchMedia('(prefers-color-scheme: dark)');
const styleUrl = () => `https://tiles.openfreemap.org/styles/${darkMode.matches ? 'fiord' : 'liberty'}`;

const cssColor = (name) => getComputedStyle(document.documentElement).getPropertyValue(name).trim();

const map = createMap();

function createMap() {
  try {
    return new maplibregl.Map({
      container: 'map',
      style: styleUrl(),
      center: PARIS_CENTER,
      zoom: 12,
      attributionControl: { compact: true },
      locale: {
        'Map.Title': 'Carte',
        'NavigationControl.ZoomIn': 'Zoomer',
        'NavigationControl.ZoomOut': 'Dézoomer',
        'NavigationControl.ResetBearing': 'Remettre le nord en haut',
        'AttributionControl.ToggleAttribution': 'Afficher les sources',
      },
    });
  } catch (error) {
    $('map').textContent = 'Ce navigateur ne peut pas afficher la carte (WebGL indisponible).';
    throw error;
  }
}

map.addControl(new maplibregl.NavigationControl({ visualizePitch: true }), 'top-right');

// Le fond sombre d'origine est peu contrasté : rues et noms éclaircis, pour les lire en roulant
const DARK_PAINT = {
  background: { 'background-color': '#1d2432' },
  water: { 'fill-color': '#16304d' },
  building: { 'fill-color': '#2a3346', 'fill-opacity': 0.7 },
  highway_path: { 'line-color': '#36425a' },
  highway_minor: { 'line-color': '#566480', 'line-opacity': 1 },
  highway_major_casing: { 'line-color': '#1d2432' },
  highway_major_inner: { 'line-color': '#7787a6' },
  highway_major_subtle: { 'line-color': '#566480' },
  highway_motorway_casing: { 'line-color': '#1d2432' },
  highway_motorway_inner: { 'line-color': '#8f9dba' },
  highway_name_other: { 'text-color': '#e6ebf5', 'text-halo-color': '#1d2432', 'text-halo-width': 1.5 },
};

// ---------- Calques de l'app ----------

const EMPTY = { type: 'FeatureCollection', features: [] };

// Contenu de chaque calque, gardé ici car un changement de style (clair/sombre) efface tout
const overlays = { zones: EMPTY, route: EMPTY, spots: EMPTY, selected: EMPTY, origin: EMPTY };

function setOverlay(name, features) {
  overlays[name] = { type: 'FeatureCollection', features };
  map.getSource(name)?.setData(overlays[name]);
}

const feature = (type, coordinates, properties = {}) => (
  { type: 'Feature', geometry: { type, coordinates }, properties }
);

/** Allège le fond : immeubles à plat (en 3D, ils cachent les rues) et sans commerces. */
function simplifyBackground() {
  for (const { id } of map.getStyle().layers) {
    if (id === 'building-3d' || id.startsWith('poi_r')) map.removeLayer(id);
  }
  if (map.getLayer('building')) map.setLayerZoomRange('building', 13, 24);
}

/** Ajoute nos calques au fond de carte. Appelée après chaque chargement de style. */
function addOverlays() {
  simplifyBackground();
  const { layers } = map.getStyle();
  const labels = layers.filter((layer) => layer.layout?.['text-field']);
  for (const layer of labels) {
    // Le style affiche les noms anglais quand ils existent : on préfère le français
    if (JSON.stringify(layer.layout['text-field']).includes('name:latin')) {
      map.setLayoutProperty(layer.id, 'text-field', ['coalesce', ['get', 'name:fr'], ['get', 'name']]);
    }
  }
  // Noms de rues plus gros quand on est près, pour les lire en roulant
  for (const layer of labels.filter((l) => l['source-layer'] === 'transportation_name')) {
    map.setLayoutProperty(layer.id, 'text-size', ['interpolate', ['linear'], ['zoom'], 13, 12, 17, 17]);
    if (darkMode.matches || !layer.id.startsWith('highway-name')) continue;
    map.setPaintProperty(layer.id, 'text-color', '#333');
    map.setPaintProperty(layer.id, 'text-halo-color', '#fff');
    map.setPaintProperty(layer.id, 'text-halo-width', 1.5);
  }

  const belowLabels = labels[0]?.id;
  if (darkMode.matches) {
    for (const [id, paint] of Object.entries(DARK_PAINT)) {
      if (!map.getLayer(id)) continue; // le style est fourni par OpenFreeMap et peut évoluer
      for (const [name, value] of Object.entries(paint)) map.setPaintProperty(id, name, value);
    }
  }

  for (const [name, data] of Object.entries(overlays)) map.addSource(name, { type: 'geojson', data });

  const zone = cssColor('--zone');
  const ground = cssColor('--ground');
  map.addLayer({
    id: 'zones-fill', source: 'zones', type: 'fill',
    paint: { 'fill-color': zone, 'fill-opacity': 0.16 },
  }, belowLabels);
  map.addLayer({
    id: 'zones-line', source: 'zones', type: 'line',
    paint: { 'line-color': zone, 'line-width': 1.5 },
  }, belowLabels);

  const lineLayout = { 'line-cap': 'round', 'line-join': 'round' };
  const lineWidth = (thin, thick) => ['interpolate', ['linear'], ['zoom'], 12, thin, 18, thick];
  map.addLayer({
    id: 'route-casing', source: 'route', type: 'line', layout: lineLayout,
    paint: { 'line-color': ground, 'line-width': lineWidth(8, 24) },
  }, belowLabels);
  map.addLayer({
    id: 'route', source: 'route', type: 'line', layout: lineLayout,
    paint: { 'line-color': cssColor('--route'), 'line-width': lineWidth(5, 16) },
  }, belowLabels);

  // "r" vaut plus pour un emplacement qui a plus de places ; réduit quand on dézoome
  map.addLayer({
    id: 'spots', source: 'spots', type: 'circle',
    paint: {
      'circle-radius': ['interpolate', ['linear'], ['zoom'], 10, ['*', 0.3, ['get', 'r']], 15, ['get', 'r']],
      'circle-color': cssColor('--spot'), 'circle-opacity': 0.85,
      'circle-stroke-color': ground, 'circle-stroke-width': 1,
    },
  });
  map.addLayer({
    id: 'selected', source: 'selected', type: 'circle',
    paint: {
      'circle-radius': ['max', 10, ['+', 3, ['get', 'r']]],
      'circle-color': cssColor('--spot-selected'),
      'circle-stroke-color': ground, 'circle-stroke-width': 3,
    },
  });
  map.addLayer({
    id: 'origin', source: 'origin', type: 'circle',
    paint: {
      'circle-radius': 8, 'circle-color': cssColor('--me'),
      'circle-stroke-color': '#fff', 'circle-stroke-width': 3,
    },
  });
}

map.on('style.load', addOverlays);
darkMode.addEventListener('change', () => map.setStyle(styleUrl(), { diff: false }));

// ---------- Dessin ----------

const spotFeature = (spot, index) => feature('Point', [spot.lon, spot.lat], {
  i: index, r: Math.min(14, 4 + Math.sqrt(spot.places) * 1.4),
});

const drawSpots = () => setOverlay('spots', state.spots.map(spotFeature));
const drawSelected = () => setOverlay('selected', state.selected ? [spotFeature(state.selected, -1)] : []);
const drawOrigin = () => setOverlay('origin', [feature('Point', [state.origin.lon, state.origin.lat])]);
const drawRoute = (coords) => setOverlay('route', coords ? [feature('LineString', coords)] : []);

function drawZones() {
  const visible = state.zones && state.zonesVisible;
  setOverlay('zones', visible ? state.zones.centers.map(([lat, lon]) => (
    feature('Polygon', [circleAround(lon, lat, state.zones.radius)])
  )) : []);
}

/** Contour d'un cercle de rayon donné en mètres. */
function circleAround(lon, lat, radius) {
  const points = [];
  for (let i = 0; i <= 48; i += 1) {
    const angle = (i / 48) * 2 * Math.PI;
    points.push([
      lon + (radius * Math.cos(angle)) / (M_PER_DEG * Math.cos((lat * Math.PI) / 180)),
      lat + (radius * Math.sin(angle)) / M_PER_DEG,
    ]);
  }
  return points;
}

// ---------- Déplacements et clics ----------

function showPoint(lon, lat, zoom) {
  map.easeTo({ center: [lon, lat], zoom, duration: 600 });
}

/** Recentre la carte seulement si le point n'est pas visible. */
function revealPoint(lon, lat) {
  if (!map.getBounds().contains([lon, lat])) showPoint(lon, lat, map.getZoom());
}

map.on('click', ({ point, lngLat }) => {
  if (guide.active) return;
  if (state.picking) {
    searchAround(lngLat.lat, lngLat.lng);
    return;
  }
  if (!map.getLayer('spots')) return;
  // Tolérance de 8 px autour du doigt ; on garde l'emplacement le plus proche
  const box = [[point.x - 8, point.y - 8], [point.x + 8, point.y + 8]];
  const [nearest] = map.queryRenderedFeatures(box, { layers: ['spots'] })
    .map(({ properties }) => state.spots[properties.i])
    .sort((a, b) => metersBetween([lngLat.lng, lngLat.lat], [a.lon, a.lat])
      - metersBetween([lngLat.lng, lngLat.lat], [b.lon, b.lat]));
  if (nearest) chooseSpot(nearest);
});
map.on('mouseenter', 'spots', () => { map.getCanvas().style.cursor = 'pointer'; });
map.on('mouseleave', 'spots', () => { map.getCanvas().style.cursor = ''; });
