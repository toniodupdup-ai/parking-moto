"""
Construit zones.json : les zones de vigilance affichées par l'app.

Usage, depuis le dossier parking-moto :
    python outils/construire_zones.py

Deux sources publiques sont mélangées, sans que le fichier produit dise laquelle :
  1. les secteurs où les deux-roues motorisés ont le plus d'accidents (Paris Data) ;
  2. des secteurs larges autour des contrôles automatiques fixes (ministère de l'Intérieur).

Pour les seconds, le centre de la zone est décalé au hasard : l'app signale un secteur
où lever le pied, jamais l'emplacement d'un appareil. C'est volontaire, car les
dispositifs qui informent de cet emplacement sont interdits (Code de la route, R413-15).
Le script n'enregistre pas la liste des appareils.
"""
import csv
import gzip
import io
import json
import math
import random
import urllib.parse
import urllib.request
from collections import defaultdict
from datetime import date
from pathlib import Path

PARIS_DATA = "https://opendata.paris.fr/api/explore/v2.1/catalog/datasets"
CONTROLES_CSV = (
    "https://static.data.gouv.fr/resources/liste-des-radars-fixes-en-france/"
    "20251230-134204/jeu-de-donnees-liste-des-radars-fixes-en-france-12-2025.csv"
)
SORTIE = Path(__file__).resolve().parent.parent / "zones.json"

RAYON_ZONE_M = 250          # zone de 500 m de large
DECALAGE_M = (70, 180)      # reste inférieur au rayon : le secteur contient toujours le contrôle
FUSION_M = 150              # deux contrôles plus proches ne font qu'une zone (double sens)
MARGE_PARIS_M = 150         # pour inclure le périphérique, en limite de commune

ANNEES_ACCIDENTS = 3        # on garde les dernières années disponibles
RAYON_ACCIDENTS_M = 150     # rayon de comptage autour d'un accident
NB_ZONES_ACCIDENTS = 50
ECART_ZONES_M = 400         # écart minimal entre deux zones d'accidents
POIDS_GRAVE = 3             # un tué ou un blessé hospitalisé compte triple

M_PAR_DEG_LAT = 111_320
M_PAR_DEG_LON = M_PAR_DEG_LAT * math.cos(math.radians(48.8566))


def telecharger(url, params=None):
    if params:
        url += "?" + urllib.parse.urlencode(params)
    # Sans compression, static.data.gouv.fr laisse la connexion en attente
    requete = urllib.request.Request(url, headers={
        "User-Agent": "Mozilla/5.0", "Accept-Encoding": "gzip",
    })
    with urllib.request.urlopen(requete, timeout=20) as reponse:
        contenu = reponse.read()
        compresse = reponse.headers.get("Content-Encoding") == "gzip"
    return gzip.decompress(contenu) if compresse else contenu


def vers_metres(lat, lon):
    """Projection plane, suffisante à l'échelle de Paris."""
    return lon * M_PAR_DEG_LON, lat * M_PAR_DEG_LAT


def vers_degres(x, y):
    return y / M_PAR_DEG_LAT, x / M_PAR_DEG_LON


def nombre(texte):
    return float(str(texte).replace(",", ".").replace("+", ""))


# ---------- Limites de Paris ----------

def charger_paris():
    """Contours des 20 arrondissements, en mètres."""
    lignes = json.loads(telecharger(f"{PARIS_DATA}/arrondissements/exports/json", {"select": "geom"}))
    contours = []
    for ligne in lignes:
        forme = ligne["geom"]["geometry"]
        polygones = forme["coordinates"] if forme["type"] == "MultiPolygon" else [forme["coordinates"]]
        contours += [[vers_metres(lat, lon) for lon, lat in polygone[0]] for polygone in polygones]
    return contours


def dans_polygone(x, y, contour):
    dedans = False
    for (x1, y1), (x2, y2) in zip(contour, contour[1:] + contour[:1]):
        if (y1 > y) != (y2 > y) and x < (x2 - x1) * (y - y1) / (y2 - y1) + x1:
            dedans = not dedans
    return dedans


def pres_de_paris(x, y, contours):
    """Vrai si le point, ou un point à MARGE_PARIS_M autour de lui, est dans Paris."""
    essais = [(x, y)] + [
        (x + MARGE_PARIS_M * math.cos(a), y + MARGE_PARIS_M * math.sin(a))
        for a in (i * math.pi / 4 for i in range(8))
    ]
    return any(dans_polygone(ex, ey, c) for ex, ey in essais for c in contours)


# ---------- Secteurs autour des contrôles fixes ----------

def zones_controles(contours):
    texte = telecharger(CONTROLES_CSV).decode("utf-8-sig", errors="replace")
    separateur = ";" if texte.split("\n")[0].count(";") > 2 else ","
    points = []
    for ligne in csv.DictReader(io.StringIO(texte), delimiter=separateur):
        ligne = {(cle or "").strip(): valeur for cle, valeur in ligne.items()}
        try:
            x, y = vers_metres(nombre(ligne["Latitude"]), nombre(ligne["Longitude"]))
        except ValueError:
            continue  # ligne sans coordonnées exploitables
        if pres_de_paris(x, y, contours):
            points.append((x, y))

    groupes = []
    for point in points:
        if all(math.dist(point, autre) > FUSION_M for autre in groupes):
            groupes.append(point)

    hasard = random.SystemRandom()  # sans graine : le décalage ne peut pas être recalculé
    zones = []
    for x, y in groupes:
        angle, distance = hasard.uniform(0, 2 * math.pi), hasard.uniform(*DECALAGE_M)
        zones.append((x + distance * math.cos(angle), y + distance * math.sin(angle)))
    return zones


# ---------- Secteurs accidentogènes pour les deux-roues motorisés ----------

def charger_accidents():
    """Un point par accident, avec son poids. Ni âge ni sexe : on ne les demande pas."""
    lignes = json.loads(telecharger(f"{PARIS_DATA}/accidentologie0/exports/json", {
        "where": 'victime_type="2 Roues Motorisées"',
        "select": "annee,gravite,id_accident,longitude,latitude",
    }))
    annees = sorted({ligne["annee"][:4] for ligne in lignes if ligne["annee"]})[-ANNEES_ACCIDENTS:]
    accidents = {}
    for ligne in lignes:
        if not ligne["annee"] or ligne["annee"][:4] not in annees:
            continue
        if not ligne["longitude"] or not ligne["latitude"]:
            continue
        gravite = (ligne["gravite"] or "").lower()
        poids = POIDS_GRAVE if "tu" in gravite or "hospital" in gravite else 1
        point = vers_metres(nombre(ligne["latitude"]), nombre(ligne["longitude"]))
        # Plusieurs victimes pour un même accident : on garde la plus grave
        ancien = accidents.get(ligne["id_accident"], (point, 0))
        accidents[ligne["id_accident"]] = (point, max(poids, ancien[1]))
    return annees, list(accidents.values())


def zones_accidents(accidents):
    # Grille de cases de RAYON_ACCIDENTS_M : les voisins sont dans les 9 cases autour
    grille = defaultdict(list)
    for (x, y), poids in accidents:
        grille[int(x // RAYON_ACCIDENTS_M), int(y // RAYON_ACCIDENTS_M)].append((x, y, poids))

    candidats = []
    for (x, y), _ in accidents:
        cx, cy = int(x // RAYON_ACCIDENTS_M), int(y // RAYON_ACCIDENTS_M)
        voisins = [
            v for i in (-1, 0, 1) for j in (-1, 0, 1) for v in grille.get((cx + i, cy + j), ())
            if math.dist((x, y), v[:2]) <= RAYON_ACCIDENTS_M
        ]
        candidats.append((sum(v[2] for v in voisins), x, y))

    zones = []
    for score, x, y in sorted(candidats, reverse=True):
        if all(math.dist((x, y), (zx, zy)) >= ECART_ZONES_M for _, zx, zy in zones):
            zones.append((score, x, y))
        if len(zones) == NB_ZONES_ACCIDENTS:
            break
    print(f"  score des zones d'accidents : de {zones[0][0]} à {zones[-1][0]}")
    return [(x, y) for _, x, y in zones]


def main():
    contours = charger_paris()
    controles = zones_controles(contours)
    annees, accidents = charger_accidents()
    print(f"{len(accidents)} accidents de deux-roues motorisés ({annees[0]}-{annees[-1]})")
    secteurs = zones_accidents(accidents)
    print(f"{len(secteurs)} zones d'accidents, {len(controles)} zones autour de contrôles")

    zones = controles + secteurs
    random.SystemRandom().shuffle(zones)  # l'ordre ne doit pas trahir l'origine
    SORTIE.write_text(json.dumps({
        "genere_le": date.today().isoformat(),
        "rayon_m": RAYON_ZONE_M,
        "zones": [[round(v, 4) for v in vers_degres(x, y)] for x, y in zones],
    }), encoding="utf-8")
    print(f"{SORTIE.name} : {len(zones)} zones")


if __name__ == "__main__":
    main()
