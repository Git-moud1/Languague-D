# MUSÉE 2046 · moteur de contenu en D

**Le projet.** MUSÉE 2046 est une page web : un zoom sans fin à travers 29 photographies d'un musée (2 d'arrivée, puis 27 dans 8 salles de 2006 à 2046), une invention par photo de salle. La page (`index.html`, `app.js`, `zoom-engine.js`) ne fait qu'afficher. **Tout le contenu appartient au programme D `musee`** : il lit `content/museum.json` (source unique), vérifie chaque règle du musée, puis génère `site/data.js` (lu par la page), une page texte par salle (`site/salles/salle-01..08.html` et `index.html`, lisibles sans JavaScript) et `site/sitemap.xml`.

**Lancer** (testé avec dmd 2.114 et dub 1.43) :

```bash
dub run -- check    # valide le contenu et les 87 images ; code de sortie 1 au moindre problème
dub run -- build    # check, puis génère site/
dub test            # tests unitaires des 6 modules
python3 -m http.server 8047   # puis http://localhost:8047
```

**Pourquoi D.** Un contenu invalide (année hors salle, image manquante, texte vide) ne doit jamais être publié. D donne un binaire natif rapide, un typage strict, des contrats et des tests intégrés au langage : la validation s'écrit près des données, sans dépendance (Phobos seulement).

### 1. Respect du sujet et des fonctionnalités
Les 29 photos, les 9 chapitres (l'arrivée + 8 salles) et tous les textes français viennent de `content/museum.json`. `check` applique toutes les règles demandées (`source/validate.d`) : 29 photos numérotées 1–29 sans trou ni doublon, 9 chapitres contigus couvrant 1–29, années dans 2006–2046, dans la salle et jamais décroissantes (`picture 17: year 2019 is before previous year 2021`), invention et explication pour les photos 3–29 et aucune pour 1–2, couleurs `#rrggbb`, 3 tailles d'image (512, 1024, 2048). Ces nombres sont des constantes de `model.d`, vérifiées à la compilation. `build` produit tous les fichiers ; la page affiche exactement les mêmes textes qu'avant et propose un lien « Version texte des salles ».

### 2. Qualité, lisibilité, organisation
Un module par responsabilité, chacun commenté en tête. Noms explicites, fonctions courtes. Les messages d'erreur indiquent l'endroit exact (`test.json.pictures[16].invention.year: expected an integer, found a string ("2007")`). La sortie est déterministe : une photo par ligne dans `data.js`.

### 3. Utilisation pertinente de D
- **`unittest`** dans chacun des 6 modules (`dub test`).
- **Contrats `in`/`out`** : `roomYears`, `imageFile`, `roomHtml`, `contentProblems`, constructeur de `ValidationException`.
- **`enum` + `static assert`** (`model.d`) : `static assert(roomCount * yearsPerRoom == lastYear - firstYear)`, soit 8 × 5 = 40 ans vérifiés à la compilation.
- **Ranges, `std.algorithm`, UFCS** : `iota(1, pictureCount + 1).filter!(n => !numbers.canFind(n))`, `numbers.dup.sort.uniq`, `text[1 .. $].byCodeUnit.all!isHexDigit`.
- **`@safe`** partout (seule l'écriture console de `main` est `@trusted`) ; **`const`/`immutable`**, `Nullable`, `final switch` sur l'énumération `Badge`, templates (`pair!int`, `format!"..."` vérifié à la compilation).
- **`enforce!ContentException`** et exceptions dédiées avec `basicExceptionCtors`.

### 4. Architecture et modularité
Chaîne à sens unique : `loader` (JSON → structures, forme et types) → `validate` (règles du musée) → `generate` (fichiers du site) ; `model` porte les types et les constantes, `errors` les exceptions, `app` ne fait que lire la ligne de commande. `validate` reçoit la vérification de fichiers en paramètre (`FileExists`) : les tests la remplacent sans toucher au disque. La page JS ne connaît que `window.MUSEE_DATA`.

### 5. Robustesse et gestion des erreurs
Fichier absent, JSON mal formé, mauvais type, champ manquant : `ContentException` avec un message clair. Règles du musée : `ValidationException` liste **tous** les problèmes d'un coup. `app.d` attrape chaque erreur, affiche `error: ...` et renvoie le code 1, jamais de trace de pile. Tous les textes sont échappés à la sortie : HTML (`escapeHtml`), chaînes JavaScript (`jsString`, `<` écrit `\u003c`), XML. Si `data.js` manque, la page l'indique au lieu de rester bloquée.
