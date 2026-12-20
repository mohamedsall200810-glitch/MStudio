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
npm run videos           # génère tout (≈ 2 min) ; ex. : node video/render.mjs promo   pour une seule vidéo
```

Prérequis : `ffmpeg` et Playwright avec Chromium (`npm i -D playwright && npx playwright install chromium`).
Pour prévisualiser une image précise sans rendre toute la vidéo : `node video/render.mjs promo --frames=2.5,9`
(résultat dans `tools/video/.tmp/frames`). Les textes et le déroulé se règlent dans `tools/video/scenes.js`.

Après avoir remplacé un fichier de `assets/`, augmentez le `?v=` dans `index.html` (ex. `showreel.mp4?v=2`) pour que les visiteurs reçoivent la nouvelle version.
Les vidéos n'ont pas de son : ajoutez une musique tendance dans TikTok, Instagram ou CapCut avant de les publier.

## Modifier le style

```bash
cd tools && npm install && npm run css        # recompile assets/css/styles.css (npm run css:watch en continu)
```

## Tests

```bash
node --test tools/test/*.test.mjs     # tests unitaires (prix, promos, messages WhatsApp, liens vidéo…)
node tools/test/e2e.mjs               # parcours complets dans un vrai navigateur (réseau simulé : rien n'est écrit sur Firestore)
```

## À changer si le domaine ou le numéro change

* `index.html` : bloc `window.MSTUDIO` (WhatsApp, `siteUrl`), liens `wa.me` en dur, balises `canonical`, `og:*`, `twitter:*` et JSON-LD.
* `robots.txt` et `sitemap.xml` (adresse du site).
* Relancer `npm run videos` (le numéro et l'adresse sont affichés à la fin des vidéos).

## Sécurité

Les clés Firebase du site sont des identifiants **publics** (normal pour une application web) : la protection vient des règles Firestore.
Vérifiez dans la console Firebase que seules les personnes connectées en tant qu'administrateur peuvent **écrire** dans `products` et `promotions`.
