# GPS moto

GPS dans le navigateur : recherche d'un lieu ou d'une adresse en France, itinéraire et guidage vocal.
Il propose aussi les stations-service les plus proches avec leurs prix, prévient s'il doit pleuvoir
en route et, à Paris, trouve les 5 places moto les plus proches de toi ou de ta destination.

App en ligne : https://toniodupdup-ai.github.io/parking-moto/

## Utilisation

- **Aller quelque part** : chercher un lieu, puis « Itinéraire » et « Démarrer ». On peut aussi toucher
  un lieu sur la carte, ou faire un appui long n'importe où.
- **Maison et Travail** : au premier appui, chercher l'adresse à enregistrer. Ensuite, un seul appui
  affiche le trajet ; « Changer l'adresse » et « Supprimer » sont sous l'itinéraire.
- **Faire le plein** : « Stations » affiche les 5 stations les plus proches qui vendent le carburant
  choisi, la moins chère en vert.
- **Pluie** : l'aperçu d'un trajet dit s'il doit pleuvoir en route et, si oui, vers quelle heure
  partir au sec dans les 2 heures.
- **Se garer** : « Places » affiche 5 places moto numérotées. En toucher une calcule
  le trajet. « Places moto à côté », sur la fiche d'un lieu, fait la même chose autour de ce lieu.
- **Voir la place avant d'y aller** : une photo de la rue s'affiche avec le trajet, quand il en existe
  une. « Autre vue » change d'angle, « Place suivante » passe à une autre des 5 places, et
  « Street View » ouvre Google Maps.
- **Pendant le trajet** : « Places moto à l'arrivée » permet de choisir une place sans s'arrêter de
  guider ; « C'est plein, place suivante » repart vers la place voisine.
- **Dire si une place existe** : à l'arrivée, « Cet emplacement existe ? ». « Non » le retire de tes
  propositions, « Oui » le marque comme confirmé. La question apparaît aussi sur l'aperçu d'une place
  à moins de 50 m. « Options » permet de rétablir les emplacements retirés.

## Lancer l'app en local

Depuis ce dossier :

    python -m http.server 8123 --bind 127.0.0.1

Puis ouvrir http://localhost:8123. Ouvrir `index.html` directement ne suffit pas :
la carte et la géolocalisation ont besoin d'une adresse `http://localhost` ou `https://`.

## Fichiers

- `index.html`, `style.css` : structure et mise en forme, thèmes clair et sombre
- `app.js` : état commun, panneau, position GPS, démarrage
- `fond.js` : dessin du fond de carte (couleurs dans `PALETTES`)
- `carte.js` : carte, calques de l'app, repères et gestes
- `recherche.js` : recherche, fiche d'un lieu, destinations récentes
- `favoris.js` : adresses Maison et Travail
- `proches.js` : les 5 plus proches (liste, pastilles, choix), commun aux places et aux stations
- `places.js` : places moto de Paris
- `stations.js` : stations-service et prix des carburants
- `photo.js` : photo d'une place moto et passage à la suivante
- `votes.js` : vote sur place, « Cet emplacement existe ? »
- `itineraire.js` : calcul et aperçu d'un itinéraire
- `pluie.js` : pluie prévue sur le trajet
- `conduite.js` : caméra qui suit la moto (réglages en haut du fichier)
- `guidage.js` : consignes, annonces vocales, alertes
- `sw.js` : garde les fichiers de l'app dans le navigateur, pour l'ouvrir plus vite
- `zones.json` : zones de vigilance, produit par `outils/construire_zones.py`

À chaque publication, augmenter **tous** les `?v=` dans `index.html` : sinon les navigateurs gardent
l'ancienne version, sans limite de durée.

## Performances

Trois réglages comptent beaucoup ; les changer peut faire saccader la carte :

- `OVERLAY_MAX_ZOOM` (`carte.js`) : sans cette limite, chaque calque de l'app est découpé en un millier
  de tuiles quand la vue est inclinée ;
- `DRIVE_PITCH` (`conduite.js`) : au-delà de 55°, la vue porte jusqu'à l'horizon et demande dix fois
  plus de fond de carte ;
- `showDetails` (`carte.js`) : afficher ou masquer un calque du fond recharge toutes ses tuiles.

## Limites

- Itinéraires voiture de l'IGN, en France métropolitaine, sans trafic en direct.
- L'écran doit rester allumé : un navigateur ne guide pas en arrière-plan.
- Une connexion est nécessaire pour la carte, la recherche et les calculs d'itinéraire.
- La Ville de Paris recense les places, mais ne dit pas si elles sont libres.
- Environ 7 places sur 10 ont une photo libre, et 1 sur 2 une photo bien cadrée de la Ville (mesuré sur
  un échantillon de places en décembre 2026). Elle montre la rue le jour de la prise de vue, pas les places libres.
- Les votes sur l'existence d'une place restent dans le navigateur : les autres utilisateurs ne les voient pas.
- Les prix sont déclarés par les stations : leur âge est affiché à partir de 2 jours, et ceux de plus
  de 30 jours sont écartés. Les données ne donnent pas l'enseigne.
- La pluie est une prévision par quart d'heure, en 3 à 12 points du trajet : une averse très locale peut
  lui échapper. Open-Meteo est gratuit pour un usage non commercial.

## Zones de vigilance

Secteurs de 500 m où redoubler d'attention, tous affichés de la même façon :

- les 50 secteurs les plus accidentogènes pour les deux-roues motorisés, sur les trois dernières
  années publiées ([Paris Data](https://opendata.paris.fr/explore/dataset/accidentologie0/), ODbL) ;
- des secteurs autour des contrôles automatiques fixes
  ([ministère de l'Intérieur](https://www.data.gouv.fr/datasets/liste-des-radars-fixes-en-france/), Licence Ouverte).

L'app ne donne pas l'emplacement des contrôles : le centre de ces secteurs est décalé au hasard.
C'est volontaire (Code de la route, article R413-15). Pour mettre à jour les zones :

    python outils/construire_zones.py

## Données et vie privée

| Service | Usage | Ce qu'il reçoit |
|---|---|---|
| [OpenFreeMap](https://openfreemap.org) (OpenStreetMap), affiché avec MapLibre GL JS 5.24.2 | fond de carte | la zone affichée, et le premier kilomètre du trajet prévu |
| [Photon](https://photon.komoot.io) (OpenStreetMap) | recherche de lieux | le texte saisi et le centre de la carte, arrondi à 1 km |
| Géoplateforme de l'IGN | adresses, itinéraires | le texte saisi, les points touchés, le départ et l'arrivée (dès que l'on approche du bouton « Itinéraire ») |
| [Paris Data](https://opendata.paris.fr/explore/dataset/stationnement-voie-publique-emplacements/) (ODbL) | places moto | rien : la liste entière est téléchargée à l'ouverture, puis gardée 24 h |
| [Panoramax](https://panoramax.fr/) (licence indiquée sous chaque photo) | photo d'une place moto | l'emplacement de la place affichée, pas ta position |
| [Prix des carburants](https://data.economie.gouv.fr/explore/dataset/prix-des-carburants-en-france-flux-instantane-v2/) (DGCCRF, Licence Ouverte) | stations-service | la position ou le lieu, arrondi à 1 km, quand on ouvre « Stations » |
| [Open-Meteo](https://open-meteo.com/) (CC BY 4.0) | pluie sur le trajet | 3 à 12 points du trajet, arrondis à 1 km, à chaque itinéraire affiché |

Les destinations récentes et les adresses Maison et Travail restent dans le navigateur. Elles ne sont
envoyées qu'à l'IGN, comme n'importe quelle destination, quand on demande l'itinéraire. « Effacer »
supprime les premières, « Supprimer » les secondes.
