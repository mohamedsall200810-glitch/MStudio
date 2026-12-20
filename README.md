# M-Studio — site de vente de modèles (PowerPoint, Excel, Word, pages de garde)

Site statique (HTML + CSS compilé + JavaScript), hébergé sur Vercel. Le catalogue vient de Firestore (projet `m-studio-d4562`),
les commandes partent sur WhatsApp. **Aucune étape de build n'est nécessaire pour publier** : Vercel sert directement les fichiers.

## Contenu du dépôt

| Chemin | Rôle |
| --- | --- |
| `index.html` | La page (SEO, textes, configuration en tête de fichier : numéro WhatsApp, domaine, Firebase) |
| `assets/js/app.js` | Interface : catalogue, fiches, panier, galerie vidéo, vidéo d'en-tête |
| `assets/js/lib.js` | Fonctions pures (prix, promos, messages WhatsApp, liens vidéo…) — testées |
| `assets/js/admin.js` | Espace admin (chargé seulement à l'ouverture de `/#admin`) |
| `assets/css/styles.css` | CSS compilé (Tailwind) — **ne pas modifier à la main** |
| `assets/video/` | Vidéos (`*.mp4`) et affiches (`*-poster.jpg`) |
| `vercel.json` | Optimisation des images, cache, en-têtes de sécurité |
| `tools/` | Outils de développement (non publiés sur Vercel) : CSS, vidéos, tests |

## Ajouter une vidéo à un modèle (sans toucher au code)

1. Ouvrez `https://votre-site/#admin` et connectez-vous.
2. Modifiez le modèle et collez le lien de la vidéo dans le champ **Vidéo** : YouTube (y compris Shorts), Google Drive (lien de partage « Tous les utilisateurs disposant du lien »), Vimeo, TikTok, Facebook ou fichier `.mp4`.
3. Enregistrez : la fiche du modèle affiche un lecteur et la carte reçoit le badge ▶.

## Régénérer les vidéos de présentation

Les vidéos (`showreel`, `promo`, `powerpoint`, `excel`, `word`, `pages-de-garde`), l'image de partage (`assets/img/og-image.jpg`) et l'icône
sont fabriquées à partir des **vraies captures** du catalogue : les prix et titres y sont affichés, il faut donc les régénérer quand ils changent.

```bash
cd tools
npm install
npm run videos:data      # lit le catalogue (lecture seule) et télécharge les captures
npm run videos           # génère tout (≈ 5 min) ; ex. : node video/render.mjs promo   pour une seule vidéo
```

Prérequis : `ffmpeg` et Playwright avec Chromium (`npm i -D playwright && npx playwright install chromium`).
La voix off demande en plus ≈ 70 Mo de téléchargement la toute première fois (voir « Voix off » plus bas).
Pour prévisualiser une image précise sans rendre toute la vidéo : `node video/render.mjs promo --frames=2.5,9`
(résultat dans `tools/video/.tmp/frames`). Les textes et le déroulé se règlent dans `tools/video/scenes.js`.

Après avoir remplacé un fichier de `assets/`, augmentez le `?v=` dans `index.html` (ex. `showreel.mp4?v=4`) pour que les visiteurs reçoivent la nouvelle version.

### Bande-son (musique + effets, libres de droits)

Chaque vidéo a **sa musique et ses effets sonores**, fabriqués par le code (`tools/video/audio.mjs`) : aucun morceau de tiers, donc **aucun droit d'auteur
à payer** — vous pouvez les publier partout (TikTok, Instagram, WhatsApp, YouTube…). La piste est en AAC stéréo (≈ −15 LUFS, comme les réseaux sociaux).
Les effets (« pop », « whoosh », « ding », carillons…) tombent exactement quand les éléments apparaissent à l'écran : ce sont les repères `cue(...)` de `tools/video/scenes.js`,
et les durées des scènes sont calées sur les temps de la musique (100 battements par minute, constante `BPM`).

```bash
node video/render.mjs promo --audio-only   # ne synthétise que le son → tools/video/.tmp/audio/promo.wav (≈ 2 s)
node video/render.mjs promo --remux        # refait le son ET remplace la piste de assets/video/promo.mp4, sans refaire les images
node video/render.mjs promo --no-audio     # vidéo muette
```

Le tempo, les accords et les niveaux se règlent en tête de `audio.mjs` (`MIX`, `LEVEL`, `CHORDS`). Une musique tendance vous tente plus ? Importez la vidéo dans
CapCut ou TikTok et remplacez la piste : l'image reste la même.
Sur le site, la vidéo d'accueil démarre **sans son** (règle des navigateurs : pas de son sans clic) ; le bouton ▶ « Avec le son » l'ouvre en grand avec la musique et la voix.

### Voix off (en français, fabriquée sur place)

Une voix de femme **lit le texte à voix haute** : l'accroche, le nom et le prix de chaque modèle (« … à cent vingt ou-gui-ya »), puis le numéro WhatsApp.
Elle est fabriquée **sur l'ordinateur** par le moteur Piper (voix française « siwis ») lancé avec `sherpa-onnx-node` : pas de compte, pas de clé d'API, pas d'abonnement.
Pendant qu'elle parle, la musique baisse toute seule (« ducking » de 8 dB) et chaque phrase tombe au moment voulu. Le texte et les temps se règlent dans `tools/video/scenes.js` :

```js
say(0.3, 'Votre CV à moderniser ?', { max: 2.4 });                          // seconde de départ, texte, options
say(t0 + 0.3, `Commandez sur WhatsApp : ${phoneWords(phone)}.`, { max: 5.2, take: 2 });
```

* **Première fois** : `npm install` (dans `tools/`) installe `sherpa-onnx-node` en version **1.13.8 exactement** (les versions 2.x ont retiré la phonétisation française : la voix
  ne démarre plus — ne mettez pas à jour sans tester). Au premier rendu, la voix (≈ 67 Mo, somme SHA-256 vérifiée) est téléchargée dans `tools/video/cache/tts/` ;
  ensuite tout marche hors ligne. Sans voix : `node video/render.mjs promo --no-voice` (musique et effets seulement).
* **Durée** : `max` est la durée maximale de la phrase en secondes. La voix s'accélère au besoin jusqu'à ×1,25 ; au-delà, le rendu affiche un ⚠ (raccourcissez le texte ou allongez la scène).
  Deux phrases qui se chevauchent provoquent une erreur claire.
* **Prononciation** : `tools/video/voice.mjs` réécrit les mots que la voix lit mal (« ouguiyas » → « ou-gui-ya », « WhatsApp » → « Ouatsap ») et refuse « PowerPoint »
  (illisible : tournez la phrase autrement). Les nombres sont écrits en toutes lettres par `tools/video/words.js` (prix, numéro de téléphone). **Écoutez toujours le résultat avant de publier.**
* **Une phrase mal dite ?** Le moteur est un peu aléatoire : la même phrase ne sort pas pareil d'un ordinateur à l'autre (les phrases déjà faites sont gardées dans `tools/video/cache/voice/`).
  Ajoutez `take: 2` (puis `3`…) pour tirer une autre version, ou supprimez ce dossier pour tout retirer.
* **Licence** : la voix « siwis » est publiée en **CC BY 4.0**, il faut donc la citer : c'est fait en pied de page du site. Texte à reprendre si vous publiez les vidéos ailleurs :
  « Voix off : voix « siwis » (SIWIS, Université d'Édimbourg, licence CC BY 4.0) via Piper et sherpa-onnx. » (`VOICE_CREDIT` dans `voice.mjs`).
  Vous préférez votre propre voix ? Enregistrez-vous et remplacez la piste dans CapCut : l'image reste la même.

## Modifier le style

```bash
cd tools && npm install && npm run css        # recompile assets/css/styles.css (npm run css:watch en continu)
```

## Tests

```bash
node --test tools/test/*.test.mjs     # tests unitaires (prix, promos, messages WhatsApp, liens vidéo, synthèse sonore, voix off…)
node tools/test/e2e.mjs               # parcours complets dans un vrai navigateur (réseau simulé : rien n'est écrit sur Firestore)
```

## À changer si le domaine ou le numéro change

* `index.html` : bloc `window.MSTUDIO` (WhatsApp, `siteUrl`), liens `wa.me` en dur, balises `canonical`, `og:*`, `twitter:*` et JSON-LD.
* `robots.txt` et `sitemap.xml` (adresse du site).
* Relancer `npm run videos` (le numéro et l'adresse sont affichés à la fin des vidéos).

## Sécurité

Les clés Firebase du site sont des identifiants **publics** (normal pour une application web) : la protection vient des règles Firestore.
Vérifiez dans la console Firebase que seules les personnes connectées en tant qu'administrateur peuvent **écrire** dans `products` et `promotions`.
