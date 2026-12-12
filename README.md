# One Word in Song

Jeu d'ambiance en équipes. Un joueur tire une carte : un mot (« papier »). Son équipe doit citer des
chansons françaises dont les paroles contiennent ce mot (« Je l'aime à mourir » de Francis Cabrel :
« elle a fait de ma vie des cocottes en papier »).

## Règles

- Le joueur qui tire voit le mot et des chansons proposées, avec l'extrait des paroles qui contient le mot.
  Les autres (ses coéquipiers et les autres équipes) ne voient que le mot et le temps (1 minute par défaut).
- Ses coéquipiers chantent ou citent des chansons. Une chanson proposée trouvée : il la touche pour la cocher.
- Barème : la première chanson proposée trouvée vaut **2 points**, puis chaque chanson de plus **1 point**,
  qu'elle soit proposée ou non. Bouton **+1 hors liste** pour une bonne chanson absente des propositions
  (−1 pour annuler).
- **Terminer** arrête la carte, sinon elle s'arrête à la fin du temps. Toutes les chansons proposées
  s'affichent alors, celles trouvées cochées. On glisse la carte vers la gauche pour la suivante.
- Après le nombre de cartes réglé (2 par défaut), on passe à l'équipe suivante. La partie se termine
  quand le paquet est vide.

## Le jeu

- Accueil : **Classique** (un seul téléphone, tenu par celui qui tire), **Multijoueur Wi-Fi** et **Réglages**.
- Réglages : sons et vibrations, partie par défaut (cartes par tour, temps, taille du paquet, niveaux),
  les cartes (galerie avec recherche par mot, chanson ou artiste) et les notes.
- Multijoueur Wi-Fi (un téléphone par joueur, même réseau) : l'hôte crée la partie, les autres la
  rejoignent et choisissent leur équipe (2 joueurs minimum par équipe). Celui qui tire voit les chansons
  et valide ; tous les autres voient le mot, le temps et les points en cours. Celui qui tire change à
  chaque tour. Les cartes de la partie sont envoyées par l'hôte : tout le monde joue avec son catalogue.
- Niveau d'une carte : facile si au moins 8 chansons contiennent le mot, moyen à partir de 5, difficile en dessous.
- Les cartes déjà jouées ne reviennent qu'après toutes les autres, même d'une partie à l'autre.

## Le catalogue et les corrections

Les cartes sont construites automatiquement à partir de `src/cards/songs.json` : pour chaque chanson,
une liste de mots des paroles avec un court extrait (8 mots au plus). Chaque mot présent dans au moins
3 chansons devient une carte.

**Les paroles ont été écrites de mémoire : certaines sont sûrement inexactes.** Pour les corriger :

- 🏳 à côté d'une chanson (fin de carte, galerie) : extrait faux ou mot absent de la chanson ;
- ♫ : une chanson trouvée par les joueurs qui manque dans les propositions ;
- 👍 / 👎 : bonne carte, ou carte à retirer (avec une raison).

Réglages > Cartes : **Envoyer le rapport** (partage du téléphone) ou **Copier**, à renvoyer pour
corriger le catalogue.

## Installer l'APK de test sur Android

1. Sur le téléphone, ouvrir la page **Releases** du dépôt et la version **APK de test**.
2. Télécharger le fichier `one-word-in-song-<numéro>.apk` et l'ouvrir.
3. Autoriser l'installation d'applications de sources inconnues si Android le demande.

Chaque merge sur `main` reconstruit cet APK ; les nouvelles versions s'installent par-dessus l'ancienne.

## Développer

```bash
npm ci
npm run dev        # version web sur http://localhost:5173
npm test           # tests (dont la vérification du catalogue)
npm run build      # build web dans dist/
npm run android:sync && (cd android && ./gradlew assembleDebug)   # APK (JDK 17 + SDK Android)
```

## Structure

| Dossier | Contenu |
|---|---|
| `src/cards/songs.json` | le catalogue de chansons (titre, artiste, année, mots et extraits) |
| `src/cards/index.ts` | construction des cartes (mot → chansons) |
| `src/game/engine.ts` | règles et score |
| `src/net/` | multijoueur Wi-Fi (l'hôte fait foi) |
| `assets/` | sources de l'icône et de l'écran de démarrage (`node scripts/make-icons.cjs`, puis `npx @capacitor/assets generate --android`) |
| `android/` | projet Android généré par Capacitor |
