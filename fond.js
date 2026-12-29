/*
 * Fond de carte : couleurs, routes, noms et pictogrammes, en clair et en sombre.
 *
 * Les tuiles viennent d'OpenFreeMap (données OpenStreetMap, schéma OpenMapTiles).
 * Tout le dessin est défini ici : pour changer une couleur, voir PALETTES.
 */
'use strict';

const PALETTES = {
  light: {
    land: '#f6f3ec', urban: '#f1eee7', park: '#cfeabf', wood: '#c3e2b3', pitch: '#bfe3b0', farm: '#eef1dc', sand: '#f5e9c6',
    water: '#a4d8f2', waterText: '#3f86ad', campus: '#efe8da', hospital: '#f8e4e1', plaza: '#fbf9f4',
    building: '#e8e3d9', buildingEdge: '#dad4c8', building3d: '#ece8e0',
    road: '#ffffff', roadEdge: '#d9d4c9', main: '#ffeeb0', mainEdge: '#e6cd84',
    highway: '#fbcf6b', highwayEdge: '#dfa63f', path: '#e2dbcd', rail: '#c9c3b8',
    text: '#4b4b50', textSoft: '#85858c', halo: '#ffffff', oneway: '#a9a498',
    border: '#b9b2a5', skyTop: '#a9d5f5', skyLow: '#eef4f7', poiMix: 0.25,
  },
  dark: {
    land: '#23252b', urban: '#26282f', park: '#233a2f', wood: '#20352b', pitch: '#28443a', farm: '#262c2b', sand: '#38352b',
    water: '#17324a', waterText: '#6fa9cf', campus: '#2c2d33', hospital: '#38292d', plaza: '#2b2d34',
    building: '#2f323a', buildingEdge: '#383c45', building3d: '#363b46',
    road: '#5a5f6d', roadEdge: '#1d1f24', main: '#737a8b', mainEdge: '#1d1f24',
    highway: '#8a7443', highwayEdge: '#1d1f24', path: '#393c45', rail: '#41454f',
    text: '#e4e6eb', textSoft: '#9a9da6', halo: '#1b1d22', oneway: '#8b909c',
    border: '#5b5f69', skyTop: '#0f1a2b', skyLow: '#23252b', poiMix: -0.35,
  },
};

// Familles de lieux : couleur, tracé (dans un carré de 24), classes OpenMapTiles
const PLACE_KINDS = {
  food: { color: '#f08a24', path: 'M8 4v16M5.5 4v4.5a2.5 2.5 0 0 0 5 0V4M16.5 20V4c-2.4 1-3 4-3 7.5h3', classes: ['restaurant', 'fast_food'] },
  cafe: { color: '#d9822b', path: 'M5 9h11v5a4.5 4.5 0 0 1-4.5 4.5h-2A4.5 4.5 0 0 1 5 14zM16 10.5h1.4a2.1 2.1 0 0 1 0 4.2H16M8.5 3.5V6M12.5 3.5V6', classes: ['cafe', 'bar', 'beer', 'bakery', 'ice_cream'] },
  shop: { color: '#e0a100', path: 'M6 8.5h12l1 11H5zM9 8.5V7a3 3 0 0 1 6 0v1.5', classes: ['shop', 'grocery', 'clothing_store', 'alcohol_shop'] },
  health: { color: '#ee4b4b', path: 'M12 5v14M5 12h14', classes: ['hospital', 'pharmacy', 'doctors', 'dentist'] },
  culture: { color: '#c659b5', path: 'M4 9l8-5 8 5zM6.5 10.5v6M12 10.5v6M17.5 10.5v6M4.5 19.5h15', classes: ['museum', 'art_gallery', 'attraction', 'castle', 'monument', 'theatre', 'cinema', 'library', 'music', 'zoo'] },
  park: { color: '#39a653', path: 'M12 20.5V14M12 3.5L17.5 14h-11z', classes: ['park', 'garden', 'playground'] },
  lodging: { color: '#8a63d2', path: 'M4 6v13M4 15.5h16V19M20 15.5V13a3 3 0 0 0-3-3h-6.5v5.5M7.2 12.3h.01', classes: ['lodging', 'campsite'] },
  train: { color: '#2f7de1', path: 'M7.5 4.5h9A1.5 1.5 0 0 1 18 6v8a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2V6a1.5 1.5 0 0 1 1.5-1.5zM6 11h12M9 16l-2 4M15 16l2 4', classes: ['railway', 'airport', 'ferry_terminal'] },
  fuel: { color: '#4a6fd0', path: 'M6 20V6a1.5 1.5 0 0 1 1.5-1.5h5A1.5 1.5 0 0 1 14 6v14M4.5 20h11M6 11h8M14 12h1.4a1.5 1.5 0 0 1 1.5 1.5V16a1.3 1.3 0 0 0 2.6 0V9.5L17 7', classes: ['fuel', 'charging_station'] },
  school: { color: '#a2794f', path: 'M3 9.5l9-4 9 4-9 4zM7 11.6V16c3 2 7 2 10 0v-4.4', classes: ['school', 'college', 'kindergarten'] },
  service: { color: '#7d8596', path: 'M4 9l8-5 8 5zM6.5 10.5v6M12 10.5v6M17.5 10.5v6M4.5 19.5h15', classes: ['bank', 'post', 'town_hall', 'police', 'stadium'] },
  // Sans classe : utilisées seulement dans les listes de recherche
  address: { color: '#8e8e93', path: 'M12 21s-6.5-6.4-6.5-11.2a6.5 6.5 0 0 1 13 0C18.500 14.600 12 21 12 21zM12 12.200a2.300 2.300 0 1 0 0-4.600 2.300 2.300 0 0 0 0 4.600z', classes: [] },
  city: { color: '#5b8def', path: 'M4 20V9.500h6V20M10 20V4.500h10V20M3 20h18M13.500 8.500h3M13.500 12h3M13.500 15.500h3', classes: [] },
  parking: { color: '#0a7aff', path: 'M9 20V4.500h4.200a4.700 4.700 0 0 1 0 9.400H9', classes: [] },
};

// Largeur des routes en pixels aux zooms 6, 10, 14, 18
const ROAD_WIDTHS = {
  motorway: [1, 2.6, 7, 30], trunk: [0.8, 2.2, 6.5, 28], primary: [0.4, 1.6, 6, 27],
  secondary: [0, 1, 5, 24], tertiary: [0, 0.6, 4, 21], minor: [0, 0, 2.6, 17],
  service: [0, 0, 1, 9], track: [0, 0, 0.8, 6],
};
const ROAD_CLASSES = Object.keys(ROAD_WIDTHS);

// ---------- Style ----------

const MAP_FONT = ['Noto Sans Regular'];
const MAP_FONT_BOLD = ['Noto Sans Bold'];
const FRENCH_NAME = ['coalesce', ['get', 'name:fr'], ['get', 'name']];

/** Valeur selon la classe de route. */
const byRoad = (pick) => [
  'match', ['get', 'class'], ...ROAD_CLASSES.flatMap((name) => [name, pick(name)]), pick('minor'),
];

/** Largeur d'une route, plus un bord éventuel. Les bretelles sont plus fines. */
function roadWidth(edge = 0) {
  const at = (i) => ['+', edge * [0.6, 1, 1.6, 2.4][i],
    ['*', ['case', ['==', ['get', 'ramp'], 1], 0.6, 1], byRoad((name) => ROAD_WIDTHS[name][i])]];
  return ['interpolate', ['exponential', 1.5], ['zoom'], 6, at(0), 10, at(1), 14, at(2), 18, at(3)];
}

function mapStyle(dark) {
  const c = PALETTES[dark ? 'dark' : 'light'];
  const layer = (id, type, sourceLayer, rest) => ({ id, type, source: 'fond', 'source-layer': sourceLayer, ...rest });
  const fill = (id, sourceLayer, classes, color, extra = {}) => layer(id, 'fill', sourceLayer, {
    ...(classes ? { filter: ['in', ['get', 'class'], ['literal', classes]] } : {}),
    paint: { 'fill-color': color, 'fill-antialias': false },
    ...extra,
  });
  const lineShape = { 'line-cap': 'round', 'line-join': 'round', 'line-sort-key': byRoad((name) => -ROAD_CLASSES.indexOf(name)) };
  const roadFill = byRoad((name) => ({ motorway: c.highway, trunk: c.highway, primary: c.main, secondary: c.main }[name] || c.road));
  const roadEdge = byRoad((name) => ({ motorway: c.highwayEdge, trunk: c.highwayEdge, primary: c.mainEdge, secondary: c.mainEdge }[name] || c.roadEdge));

  /** Une couche de bord et une couche de chaussée, pour les tunnels, le sol ou les ponts. */
  const roads = (suffix, condition, opacity) => ['bord', 'route'].map((part) => layer(`${part}-${suffix}`, 'line', 'transportation', {
    filter: ['all', ['in', ['get', 'class'], ['literal', ROAD_CLASSES]], condition],
    minzoom: 5,
    layout: part === 'bord' && suffix !== 'sol' ? { ...lineShape, 'line-cap': 'butt' } : lineShape,
    paint: {
      'line-color': part === 'bord' ? roadEdge : roadFill,
      'line-width': roadWidth(part === 'bord' ? 1 : 0),
      'line-opacity': opacity,
    },
  }));

  const label = (id, sourceLayer, rest) => layer(id, 'symbol', sourceLayer, {
    ...rest,
    layout: { 'text-field': FRENCH_NAME, 'text-font': MAP_FONT, ...rest.layout },
    paint: { 'text-color': c.text, 'text-halo-color': c.halo, 'text-halo-width': 1.4, ...rest.paint },
  });
  const places = (id, classes, sizes, rest = {}) => label(id, 'place', {
    filter: ['in', ['get', 'class'], ['literal', classes]],
    ...rest,
    layout: {
      'text-font': MAP_FONT_BOLD, 'text-max-width': 8, 'symbol-sort-key': ['coalesce', ['get', 'rank'], 99],
      'text-size': ['interpolate', ['linear'], ['zoom'], ...sizes], ...rest.layout,
    },
  });

  const kinds = Object.entries(PLACE_KINDS).filter(([, kind]) => kind.classes.length);
  const byKind = (pick, fallback) => ['match', ['get', 'class'], ...kinds.flatMap(([name, kind]) => [kind.classes, pick(name, kind)]), fallback];
  const isStation = ['==', ['get', 'class'], 'railway'];
  const poiUpTo = (rank) => ['all', ['!', isStation], ['has', 'name'], ['<=', ['get', 'rank'], rank],
    ['in', ['get', 'class'], ['literal', kinds.flatMap(([, kind]) => kind.classes)]]];
  const poiLook = {
    layout: {
      'icon-size': ['interpolate', ['linear'], ['zoom'], 14, 0.8, 18, 1],
      'text-font': MAP_FONT_BOLD, 'text-size': 11.5, 'text-max-width': 8, 'text-line-height': 1.1,
      'text-anchor': 'top', 'text-offset': [0, 1.05], 'text-optional': true, 'icon-padding': 4,
      'symbol-sort-key': ['get', 'rank'],
    },
  };

  return {
    version: 8,
    glyphs: 'https://tiles.openfreemap.org/fonts/{fontstack}/{range}.pbf',
    sources: { fond: { type: 'vector', url: 'https://tiles.openfreemap.org/planet' } },
    sky: {
      'sky-color': c.skyTop, 'horizon-color': c.skyLow, 'fog-color': c.skyLow,
      'sky-horizon-blend': 0.6, 'horizon-fog-blend': 0.6, 'fog-ground-blend': 0.75,
    },
    layers: [
      { id: 'terre', type: 'background', paint: { 'background-color': c.land } },
      fill('ville', 'landuse', ['residential', 'suburb', 'neighbourhood', 'commercial', 'retail', 'industrial'], c.urban),
      fill('bois', 'landcover', ['wood'], c.wood),
      fill('champs', 'landcover', ['farmland'], c.farm),
      fill('herbe', 'landcover', ['grass', 'wetland'], c.park, { minzoom: 9 }),
      fill('sable', 'landcover', ['sand'], c.sand),
      fill('ecoles', 'landuse', ['school', 'university', 'college', 'kindergarten', 'library'], c.campus),
      fill('hopitaux', 'landuse', ['hospital'], c.hospital),
      fill('cimetieres', 'landuse', ['cemetery', 'zoo', 'theme_park'], c.park),
      { ...fill('parcs', 'park', null, c.park), minzoom: 11 },
      fill('terrains', 'landuse', ['pitch', 'stadium', 'playground', 'track'], c.pitch, { minzoom: 13 }),
      { ...fill('eau', 'water', null, c.water), filter: ['!=', ['get', 'brunnel'], 'tunnel'] },
      layer('rivieres', 'line', 'waterway', {
        filter: ['!=', ['get', 'brunnel'], 'tunnel'],
        paint: { 'line-color': c.water, 'line-width': ['interpolate', ['exponential', 1.4], ['zoom'], 8, 0.6, 18, 9] },
      }),
      layer('pistes', 'line', 'aeroway', {
        minzoom: 11, filter: ['in', ['get', 'class'], ['literal', ['runway', 'taxiway']]],
        paint: { 'line-color': c.roadEdge, 'line-width': ['interpolate', ['exponential', 1.5], ['zoom'], 11, ['match', ['get', 'class'], 'runway', 3, 0.6], 17, ['match', ['get', 'class'], 'runway', 60, 16]] },
      }),
      layer('parvis', 'fill', 'transportation', {
        minzoom: 13, filter: ['in', ['geometry-type'], ['literal', ['Polygon', 'MultiPolygon']]],
        paint: { 'fill-color': c.plaza },
      }),
      ...roads('tunnel', ['==', ['get', 'brunnel'], 'tunnel'], 0.4),
      layer('batiments', 'fill', 'building', {
        minzoom: 13.5,
        paint: { 'fill-color': c.building, 'fill-outline-color': c.buildingEdge, 'fill-opacity': ['interpolate', ['linear'], ['zoom'], 13.5, 0, 14.5, 1] },
      }),
      layer('chemins', 'line', 'transportation', {
        minzoom: 15, filter: ['all', ['==', ['get', 'class'], 'path'], ['!', ['in', ['geometry-type'], ['literal', ['Polygon', 'MultiPolygon']]]]],
        layout: { 'line-cap': 'round', 'line-join': 'round' },
        paint: { 'line-color': c.path, 'line-width': ['interpolate', ['exponential', 1.5], ['zoom'], 15, 0.8, 18, 4] },
      }),
      ...roads('sol', ['!', ['in', ['get', 'brunnel'], ['literal', ['tunnel', 'bridge']]]], 1),
      layer('rails', 'line', 'transportation', {
        minzoom: 11, filter: ['all', ['in', ['get', 'class'], ['literal', ['rail', 'transit']]], ['!=', ['get', 'brunnel'], 'tunnel']],
        paint: { 'line-color': c.rail, 'line-width': ['interpolate', ['exponential', 1.4], ['zoom'], 11, 0.5, 18, 3] },
      }),
      ...roads('pont', ['==', ['get', 'brunnel'], 'bridge'], 1),
      layer('frontieres', 'line', 'boundary', {
        filter: ['all', ['==', ['get', 'admin_level'], 2], ['!=', ['get', 'maritime'], 1]],
        paint: { 'line-color': c.border, 'line-width': 1.2 },
      }),
      // Volumes abaissés des deux tiers : du relief, sans cacher les rues
      layer('batiments-3d', 'fill-extrusion', 'building', {
        minzoom: 15, filter: ['!=', ['get', 'hide_3d'], true],
        paint: {
          'fill-extrusion-color': c.building3d,
          'fill-extrusion-height': ['interpolate', ['linear'], ['zoom'], 15, 0, 16, ['*', 0.33, ['coalesce', ['get', 'render_height'], 8]]],
          'fill-extrusion-base': ['*', 0.33, ['coalesce', ['get', 'render_min_height'], 0]],
          'fill-extrusion-opacity': dark ? 0.55 : 0.7,
        },
      }),
      layer('sens-uniques', 'symbol', 'transportation', {
        minzoom: 16, filter: ['all', ['in', ['get', 'oneway'], ['literal', [1, -1]]], ['in', ['get', 'class'], ['literal', ROAD_CLASSES.slice(0, 7)]]],
        layout: {
          'symbol-placement': 'line', 'symbol-spacing': 130, 'icon-image': dark ? 'sens-sombre' : 'sens-clair',
          'icon-rotate': ['case', ['==', ['get', 'oneway'], -1], 180, 0], 'icon-rotation-alignment': 'map', 'icon-padding': 2,
        },
      }),
      ...[['noms-eau', 'water_name', 'point'], ['noms-rivieres', 'waterway', 'line']].map(([id, source, placement]) => label(id, source, {
        filter: placement === 'point' ? ['==', ['geometry-type'], 'Point'] : ['==', ['get', 'class'], 'river'],
        minzoom: placement === 'point' ? 3 : 11,
        layout: { 'text-font': ['Noto Sans Italic'], 'text-size': 13, 'symbol-placement': placement, 'symbol-spacing': 400, 'text-letter-spacing': 0.08 },
        paint: { 'text-color': c.waterText, 'text-halo-width': 0 },
      })),
      label('noms-rues', 'transportation_name', {
        minzoom: 13, filter: ['!', ['in', ['get', 'class'], ['literal', ['path', 'rail', 'transit', 'service', 'track']]]],
        layout: {
          'symbol-placement': 'line', 'symbol-spacing': 320, 'text-padding': 4,
          // Le texte suit la rue mais reste face à l'écran : lisible même carte inclinée
          'text-rotation-alignment': 'map', 'text-pitch-alignment': 'viewport',
          'text-size': ['interpolate', ['linear'], ['zoom'], 13, 10.5, 16, 14, 18, 17],
          'symbol-sort-key': byRoad((name) => ROAD_CLASSES.indexOf(name)),
        },
        paint: { 'text-halo-width': 1.8 },
      }),
      layer('numeros-routes', 'symbol', 'transportation_name', {
        minzoom: 8, filter: ['all', ['has', 'ref'], ['<=', ['get', 'ref_length'], 6], ['in', ['get', 'class'], ['literal', ['motorway', 'trunk', 'primary']]]],
        layout: {
          'symbol-placement': 'line', 'symbol-spacing': 420, 'text-field': ['get', 'ref'], 'text-font': MAP_FONT_BOLD, 'text-size': 10.5,
          'text-rotation-alignment': 'viewport', 'icon-rotation-alignment': 'viewport', 'icon-text-fit': 'both', 'icon-text-fit-padding': [2, 5, 2, 5],
          'icon-image': ['match', ['slice', ['get', 'ref'], 0, 1], 'A', 'cartouche-a', 'N', 'cartouche-n', 'cartouche-d'],
        },
        paint: { 'text-color': ['match', ['slice', ['get', 'ref'], 0, 1], ['A', 'N'], '#ffffff', '#3b3000'] },
      }),
      ...[['lieux', ['step', ['zoom'], poiUpTo(4), 15.5, poiUpTo(12), 16.5, poiUpTo(30), 17.5, poiUpTo(200)], 14],
        ['gares', isStation, 12.5]].map(([id, filter, minzoom]) => label(id, 'poi', {
        minzoom, filter,
        layout: {
          ...poiLook.layout,
          'icon-image': id === 'gares'
            ? ['match', ['get', 'subclass'], 'subway', 'poi-metro', 'poi-train']
            : ['concat', 'poi-', byKind((name) => name, 'service')],
        },
        paint: { 'text-color': id === 'gares' ? shade('#2f7de1', c.poiMix) : byKind((_, kind) => shade(kind.color, c.poiMix), c.text) },
      })),
      places('quartiers', ['suburb', 'quarter', 'neighbourhood'], [11, 10, 15, 13], {
        minzoom: 11, maxzoom: 16,
        layout: { 'text-transform': 'uppercase', 'text-letter-spacing': 0.1 }, paint: { 'text-color': c.textSoft },
      }),
      places('villages', ['village', 'hamlet'], [10, 11, 15, 15], { minzoom: 10 }),
      places('villes', ['city', 'town'], [5, 11, 9, 14, 13, 21], { minzoom: 4, maxzoom: 14 }),
      places('pays', ['country'], [2, 11, 6, 17], { maxzoom: 7 }),
    ],
  };
}

/** Fonce une couleur (part positive) ou l'éclaircit (part négative). */
function shade(hex, part) {
  const target = part > 0 ? 0 : 255;
  const mixed = [1, 3, 5].map((i) => {
    const value = parseInt(hex.slice(i, i + 2), 16);
    return Math.round(value + (target - value) * Math.abs(part)).toString(16).padStart(2, '0');
  });
  return `#${mixed.join('')}`;
}

// ---------- Pictogrammes, dessinés à la demande ----------

const ICON_RATIO = 3; // netteté sur les écrans de téléphone

function paintIcon(width, height, paint) {
  const canvas = document.createElement('canvas');
  canvas.width = width * ICON_RATIO;
  canvas.height = height * ICON_RATIO;
  const ctx = canvas.getContext('2d');
  ctx.scale(ICON_RATIO, ICON_RATIO);
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  paint(ctx);
  return ctx.getImageData(0, 0, canvas.width, canvas.height);
}

/** Pastille ronde de couleur avec un tracé blanc. */
function paintBadge({ color, path }, letter) {
  return paintIcon(24, 24, (ctx) => {
    ctx.fillStyle = '#fff';
    ctx.beginPath(); ctx.arc(12, 12, 11, 0, 7); ctx.fill();
    ctx.fillStyle = color;
    ctx.beginPath(); ctx.arc(12, 12, 9.8, 0, 7); ctx.fill();
    if (letter) {
      ctx.fillStyle = '#fff';
      ctx.font = '700 12px system-ui, sans-serif';
      ctx.textAlign = 'center';
      ctx.fillText(letter, 12, 16.3);
      return;
    }
    ctx.translate(5.4, 5.4);
    ctx.scale(0.55, 0.55);
    ctx.strokeStyle = '#fff';
    ctx.lineWidth = 2.3;
    ctx.stroke(new Path2D(path));
  });
}

function paintArrow(color, size) {
  return paintIcon(size, size, (ctx) => {
    ctx.scale(size / 24, size / 24);
    ctx.strokeStyle = color;
    ctx.lineWidth = 2.6;
    ctx.stroke(new Path2D('M4 12h15M13 6l6 6-6 6'));
  });
}

/** Cartouche étirable pour les numéros de routes (A6, N20, D7). */
function addShield(target, id, color) {
  const image = paintIcon(20, 16, (ctx) => {
    ctx.fillStyle = color;
    ctx.beginPath(); ctx.roundRect(0.5, 0.5, 19, 15, 4); ctx.fill();
  });
  const at = (...values) => values.map((value) => value * ICON_RATIO);
  target.addImage(id, image, {
    pixelRatio: ICON_RATIO, stretchX: [at(6, 14)], stretchY: [at(6, 10)], content: at(2, 2, 18, 14),
  });
}

/** MapLibre demande chaque image la première fois qu'il en a besoin. */
function provideIcon(target, id) {
  if (target.hasImage(id)) return;
  const add = (image) => target.addImage(id, image, { pixelRatio: ICON_RATIO });
  const shields = { 'cartouche-a': '#2d6fd2', 'cartouche-n': '#d2413a', 'cartouche-d': '#f7d254' };
  if (shields[id]) addShield(target, id, shields[id]);
  else if (id === 'poi-metro') add(paintBadge({ color: '#2f7de1' }, 'M'));
  else if (id.startsWith('poi-')) add(paintBadge(PLACE_KINDS[id.slice(4)] || PLACE_KINDS.service));
  else if (id === 'sens-clair') add(paintArrow(PALETTES.light.oneway, 13));
  else if (id === 'sens-sombre') add(paintArrow(PALETTES.dark.oneway, 13));
  else if (id === 'pointe') {
    add(paintIcon(26, 26, (ctx) => {
      ctx.fillStyle = '#fff';
      ctx.fill(new Path2D('M13 3l10 18H3z'));
    }));
  }
}
