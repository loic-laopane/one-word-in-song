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
  On peut aussi la glisser à gauche pendant la recherche : elle se termine et on passe à la suivante.
- Dernière carte du tour : ses chansons restent affichées 5 secondes, puis la table se vide et le bilan
  arrive (tout de suite si on glisse la carte à gauche).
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
- **Sans l'app** : le salon de l'hôte affiche un QR code et une adresse (`http://IP:port/`). Un joueur sur le
  même Wi-Fi l'ouvre dans son navigateur : le téléphone hôte lui sert le jeu et une WebSocket sur le port
  de la partie (`PeerServer.java`). Il rejoint et joue comme les autres ; il ne peut pas créer de partie.
- Multijoueur Wi-Fi **chacun pour soi** (2 à 8 joueurs) : à son tour, un joueur tire une carte et dit le
  mot ; tous les autres cherchent. Pour chaque chanson trouvée (proposée ou hors liste), il choisit le
  joueur qui l'a trouvée. Même barème, au profit de ce joueur ; si personne ne trouve, 1 point pour celui
  qui a tiré. Puis c'est au joueur suivant de tirer.
- **Buzzer** (multijoueur Wi-Fi, activé par défaut) : ceux qui cherchent ont le mot et un buzzer. Le
  premier qui buzze arrête le chrono de la carte (les autres buzzers se désactivent) et a quelques
  secondes (réglable, 10 s par défaut) pour chanter sa réponse. Celui qui tire touche la chanson donnée
  (ou « Hors liste ») : les points vont à ce joueur ; ou il refuse. Tout le monde voit le verdict
  (bonne ou mauvaise réponse), puis un compte à rebours (3 s par défaut, réglable) relance le chrono
  sur tous les écrans en même temps : tout seul (« compte à rebours automatique »), ou quand celui qui
  tire appuie sur « Relancer le chrono ». Celui qui s'est
  trompé attend 10 s avant de rebuzzer, sauf si un autre buzze entre-temps.
- **Plateau (écran commun, facultatif)** : une TV ou une tablette sur le même Wi-Fi ouvre l'adresse du
  plateau affichée dans le salon de l'hôte (`http://IP:port/?board`, avec QR code). Ce n'est pas un
  joueur : il montre un tapis de jeu avec les joueurs assis autour (coéquipiers côte à côte), la carte qui
  arrive en tournant depuis la place de celui qui tire, le chrono, le buzz, le verdict, les scores, puis
  la carte qui se retourne et part sur la défausse de son équipe, posée hors du tapis dans le coin de
  l'écran de son côté (une défausse commune en chacun pour soi). Les chansons restent sur le téléphone de celui qui tire pendant la recherche ; le plateau ne les
  montre qu'à la fin de la carte. Sans lui, on joue comme avant.
- **Tester le plateau sans TV** : `npm run dev`, puis, dans le même navigateur, un onglet hôte
  (`http://localhost:5173/`, Multijoueur Wi-Fi › Créer), des onglets joueurs (Rejoindre, avec le code)
  et un onglet `http://localhost:5173/?board` : il rejoint tout seul la partie annoncée. Chaque onglet a
  sa propre identité. Avec l'APK : ouvrir l'adresse du plateau dans le navigateur d'un ordinateur sur le
  même Wi-Fi (F11 pour le plein écran) ; les outils de développement (mode appareil) simulent une TV
  1920×1080 ou une tablette.
- Tous les téléphones doivent avoir la même version de l'app pour jouer ensemble (sinon, on ne peut
  pas rejoindre la partie).
- Fin de partie : l'hôte (ou le téléphone en Classique) voit les mots qui ont eu des chansons hors liste
  et peut les noter pour les ajouter au jeu (elles vont dans le rapport de notes).
- Niveau d'une carte : facile si au moins 8 chansons contiennent le mot, moyen à partir de 5, difficile en dessous.
- Les cartes déjà jouées ne reviennent qu'après toutes les autres, même d'une partie à l'autre.

## Le catalogue et les corrections

Le catalogue (`src/cards/songs.json`) est construit à partir des **vraies paroles** publiées sur
[LRCLIB](https://lrclib.net) :

1. `scripts/catalogue/list-*.txt` : les chansons (année|artiste|titre), des années 60 à aujourd'hui.
2. `python3 scripts/catalogue/fetch.py` : récupère les paroles (cache local `scripts/catalogue/.cache/`,
   jamais versionné). Une chanson introuvable sur LRCLIB est écartée ; une chanson qui n'est pas en
   français aussi.
3. `python3 scripts/catalogue/build.py` : cherche dans les paroles les mots du vocabulaire
   (`vocab.txt` : noms communs, adjectifs, verbes à l'infinitif et adverbes). Seules comptent les
   formes qui se prononcent comme le mot de la carte : singulier ou pluriel pour les noms et adjectifs
   (le féminin seulement s'il s'entend pareil : « dorée », « cruelle »), l'infinitif seul pour les
   verbes (« essaie » ne compte pas pour « essayer »). Il garde pour chacun un extrait de 8 mots au plus, tel quel. Les mots du
   titre sont exclus. Le vocabulaire évite les mots d'une syllabe et les plus banals (« fort », « vie »,
   « amour ») et vise des mots de plusieurs syllabes ; un mot n'y entre que s'il est dans au plus 45
   chansons, et ne devient une carte que s'il est dans au moins 3.

L'app ne contient que ces courts extraits, jamais les paroles complètes. Un mot devient une carte s'il
est dans au moins 3 chansons ; une carte propose au plus 12 chansons, prises dans toutes les décennies.

Dans le jeu (fin de carte, galerie) :

- 🏳 à côté d'une chanson : extrait faux ou hors sujet ;
- ♫ : une chanson trouvée par les joueurs qui manque dans les propositions ;
- 👍 / 👎 : bonne carte, ou carte à retirer (avec une raison).

Réglages > Cartes : **Envoyer le rapport** (partage du téléphone) ou **Copier**.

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
| `assets/` | logo de l'app (`logo.png`) et visuel de l'écran de démarrage (`splash.png`) : `python3 scripts/make-icons.py` génère les icônes Android, `python3 scripts/make-splash.py` l'écran de démarrage (app web et versions natives) |
| `android/` | projet Android généré par Capacitor |
