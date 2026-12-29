# Parking moto Paris

Trouve un stationnement moto à Paris, près de toi ou d'une adresse, et te guide jusqu'à lui.

App en ligne : https://toniodupdup-ai.github.io/parking-moto/

## Lancer l'app en local

Depuis ce dossier :

    python -m http.server 8123 --bind 127.0.0.1

Puis ouvrir http://localhost:8123. Ouvrir `index.html` directement ne suffit pas :
la carte et la géolocalisation ont besoin d'une adresse `http://localhost` ou `https://`.

## Fichiers

- `index.html` : structure de la page
- `style.css` : mise en forme, thèmes clair et sombre
- `app.js` : données, carte, géolocalisation, recherche d'adresse, zones de vigilance
- `guidage.js` : itinéraire, consignes vocales, alertes, « C'est plein »
- `zones.json` : zones de vigilance, produit par `outils/construire_zones.py`

## Guidage

Itinéraires de l'IGN, profil voiture, sans trafic en direct. L'écran doit rester allumé :
un navigateur ne guide pas en arrière-plan.

## Zones de vigilance

Secteurs de 500 m où redoubler d'attention, tous affichés de la même façon :

- les 50 secteurs les plus accidentogènes pour les deux-roues motorisés, sur les trois dernières
  années publiées ([Paris Data](https://opendata.paris.fr/explore/dataset/accidentologie0/), ODbL) ;
- des secteurs autour des contrôles automatiques fixes
  ([ministère de l'Intérieur](https://www.data.gouv.fr/datasets/liste-des-radars-fixes-en-france/), Licence Ouverte).

L'app ne donne pas l'emplacement des contrôles : le centre de ces secteurs est décalé au hasard.
C'est volontaire (Code de la route, article R413-15). Pour mettre à jour les zones :

    python outils/construire_zones.py

## Données

- Emplacements : [Paris Data](https://opendata.paris.fr/explore/dataset/stationnement-voie-publique-emplacements/),
  licence ODbL. Téléchargés une fois, puis gardés 24 h dans le navigateur.
- Fond de carte : OpenStreetMap, affiché avec Leaflet 1.9.4.
- Adresses et itinéraires : Géoplateforme de l'IGN.

Les distances sont calculées dans le navigateur et la position n'est jamais envoyée à Paris Data.
L'IGN reçoit les adresses saisies et, pendant un guidage, la position de départ et la destination.
Les tuiles demandées à OpenStreetMap révèlent la zone affichée.
