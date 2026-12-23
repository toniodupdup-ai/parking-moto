# Parking moto Paris

Affiche les stationnements moto les plus proches de ta position, à Paris.

App en ligne : https://toniodupdup-ai.github.io/parking-moto/

## Lancer l'app en local

Depuis ce dossier :

    python -m http.server 8123 --bind 127.0.0.1

Puis ouvrir http://localhost:8123. Ouvrir `index.html` directement ne suffit pas :
la carte et la géolocalisation ont besoin d'une adresse `http://localhost` ou `https://`.

## Fichiers

- `index.html` : structure de la page
- `style.css` : mise en forme, thèmes clair et sombre
- `app.js` : données, carte, géolocalisation

## Données

- Emplacements : [Paris Data](https://opendata.paris.fr/explore/dataset/stationnement-voie-publique-emplacements/),
  licence ODbL. Téléchargés une fois, puis gardés 24 h dans le navigateur.
- Fond de carte : OpenStreetMap, affiché avec Leaflet 1.9.4.

Les distances sont calculées dans le navigateur. La position n'est pas envoyée à Paris Data,
mais les tuiles demandées à OpenStreetMap révèlent la zone affichée.
