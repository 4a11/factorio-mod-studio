# Factorio Mod Studio

[English](README.md) · [Русский](README.ru.md) · [Deutsch](README.de.md) · [简体中文](README.zh-CN.md) · [Українська](README.uk.md) · [Polski](README.pl.md) · **Français** · [Español](README.es.md)

**Un atelier local pour les auteurs de mods [Factorio](https://factorio.com).** Créez un mod, trouvez ses erreurs avant le jeu,
traduisez-le, empaquetez une version propre et testez-le avec un ensemble de mods isolé : dans sa propre fenêtre, en ligne de commande
ou dans votre navigateur. Tout tourne sur votre machine, à côté de votre éditeur de code habituel.

> **Version précoce ([0.5.0](CHANGELOG.md#050)).** La logique est couverte par des tests ; `smoke` est vérifié avec Factorio 1.1, 2.0 et 2.1 sous Linux (CI), et `run` avec 2.1
> sous Windows. macOS n'a pas encore été essayé. Vos retours et rapports de bugs sont les bienvenus.
> L'application de bureau fonctionne sous Windows et Linux (essayée sur Fedora 45 avec KDE Plasma) ; pour macOS, elle est compilée mais pas encore essayée.
> Projet communautaire non officiel, sans lien avec Wube Software. « Factorio » est une marque de Wube Software Ltd.
>
> Ceci est une traduction de la partie d'introduction. La documentation complète est [en anglais](README.md#documentation) ; en cas de divergence, le README anglais fait foi.

Dans la version **0.5**, vérifiez la version et le journal des modifications, puis testez le ZIP dans un profil Factorio isolé. Studio vérifie à nouveau l’archive avant son envoi.

![Test réussi du ZIP de Copper Workshop dans Factorio](docs/images/build.png)

<details>
<summary>Découvrir Copper Workshop dans Studio 0.5</summary>

| Propriétés du four | Fiches des recettes |
| --- | --- |
| ![Propriétés du four](docs/images/blocks.png) | ![Fiches des recettes](docs/images/prototypes.png) |

| Éditeur Lua | Graphismes et icônes |
| --- | --- |
| ![Éditeur Lua](docs/images/files.png) | ![Graphismes et icônes](docs/images/resources.png) |

| Traduction de l’anglais vers le russe | Erreurs de chemins et de modules |
| --- | --- |
| ![Traduction de l’anglais vers le russe](docs/images/localization.png) | ![Erreurs de chemins et de modules](docs/images/problems.png) |

| Contrôles avant publication | Aperçu de la version et des modifications |
| --- | --- |
| ![Contrôles avant publication](docs/images/overview.png) | ![Aperçu de la version et des modifications](docs/images/prepare-release.png) |

</details>

## Ce qu'il fait

- **Du contenu sans partir de zéro.** 20 blocs (armure, ennemis, niveaux de convoyeurs, machines, véhicules…) copiés de ceux du jeu : la couleur au curseur, les valeurs dans un panneau de propriétés, vos propres icônes, renommer ou supprimer sans risque, et un essai en jeu sur une carte de test en un clic.
- **Un mod en quelques secondes.** Des modèles (vide, objet + recette, entité, script d'exécution) pour Factorio 2.0 et 2.1 (tous sauf l'entité aussi pour 1.1), qui passent toutes les vérifications d'emblée.
- **Les erreurs avant le jeu.** `info.json`, changelog, miniature, chemins `__mod__/` et `require` cassés, traductions manquantes ou incorrectes : tout avec le fichier et la ligne.
- **Voir l'intérieur de n'importe quel mod.** Le studio, dans sa propre fenêtre ou dans le navigateur, avec l'arborescence des fichiers, un éditeur Lua avec vérifications en direct, les prototypes et recettes du mod, ses graphismes et sons, et les fichiers que rien n'utilise.
- **Ajouter des mods sans surprise.** Ajoutez un mod ou tout un dossier de mods, comme le dossier `mods` de Factorio : tout est vérifié avant la moindre copie.
- **Traduire confortablement.** Éditeur original et traduction côte à côte, avec la progression par langue, la vérification des espaces réservés et des suggestions tirées de vos traductions précédentes.
- **Une version propre.** `NAME_VERSION.zip` avec la bonne structure de dossiers, construit seulement si le mod passe la vérification.
- **Tester sans toucher à votre jeu.** Lancez Factorio ou un test de fumée sans interface avec un ensemble de mods isolé par profil ; votre dossier de mods habituel n'est jamais modifié. Fonctionne en CI.
- **Lire les logs plus vite.** Un log de Factorio réduit à ses erreurs et avertissements, doublons fusionnés, chacun avec le fichier, la ligne et une piste.

## Feuille de route

Où en est le projet et ce qui vient ensuite. Les versions sont des objectifs, pas des dates ; l'ordre suit les retours, alors
[ouvrez une issue](https://github.com/4a11/factorio-mod-studio/issues) si un point compte pour vous (ou s'il manque ici).

**0.1.** La ligne de commande (`new`, `add`, `validate`, `pack`, `prepare` / `run`, `smoke`, `log`, `factorio`) et le studio, dans sa propre fenêtre ou dans le navigateur, en 8 langues d'interface : onglets Aperçu, Fichiers, Prototypes, Ressources, Localisation, Problèmes et Compilation ; 20 blocs (armure, ennemis, niveaux de convoyeurs, machines, véhicules…) en copies recolorées des originaux, vérifiés dans Factorio 2.1 ; des dossiers entiers de mods ajoutés après vérification.

**0.2 : prêt pour tout le monde**
- [x] l'application de bureau partout : dans les archives de version pour Windows, Linux et macOS, chacune avec de quoi double-cliquer, et un seul programme avec la ligne de commande (un double-clic ouvre la fenêtre) ; *essayée sous Windows et Linux (Fedora 45, KDE Plasma) ; compilée pour macOS, vos retours sont les bienvenus*
- [x] `run` et `smoke` vérifiés avec Factorio 1.1, 2.0 et 2.1, y compris le serveur sans interface ; *`run` avec 2.1 sous Windows, `smoke` sur le serveur sans interface Linux pour 1.1, 2.0 et 2.1 en CI ; macOS pas encore essayé*
- [x] après un lancement ou un test de fumée, lire aussi `factorio-current.log` et afficher ses erreurs dans Problèmes et Sortie
- [x] les prototypes générés par les modèles (entité, script d'exécution) chargés dans le jeu, pas seulement écrits d'après la documentation; *les quatre se chargent dans Factorio 2.1*
- [x] installation en une ligne : l'outil publié sur NuGet (`dotnet tool install -g FactorioModStudio.Cli`), sans clonage; *publié : 0.2.0*
- [x] des versions de Factorio installées par le studio : `fmstudio factorio install 2.0` télécharge le serveur sans interface gratuit (Linux, WSL, CI), où `smoke` le trouve, aussi depuis l'onglet Compilation ; *le vrai téléchargement de 1.1, 2.0 et 2.1 vérifié par des tests de fumée en CI*

**0.3 : voir et modifier le contenu**
- [x] l'onglet Prototypes d'après les données du jeu lui-même (`--dump-data`) : ce que le mod crée et modifie vraiment, avec toutes les valeurs, y compris les copies faites avec `table.deepcopy` ; « quel mod a modifié cet objet, et en quoi ? »; *dans 0.2.1 (préversion)*
- [x] un panneau de propriétés pour les blocs : vie, vitesse, inventaire, dégâts… en champs « original → votre valeur », réécrits dans le Lua du bloc; *dans 0.2.1 (préversion)*
- [x] un essai rapide en jeu : un bouton lance Factorio sur une carte de test avec les nouveautés déjà dans l'inventaire ; *dans 0.3.0*
- [x] renommer ou retirer un bloc en toute sécurité : le fichier, le require, les clés de traduction, les icônes et toutes les références changent ensemble; *dans 0.2.1 (préversion)*
- [x] la couleur d'un bloc choisie avec un curseur, avec l'aperçu de l'icône recolorée avant l'ajout ; *dans 0.3.0, ainsi que des icônes personnelles*
- [x] traductions des nouveaux blocs : leurs clés ajoutées à toutes les langues du mod, marquées non traduites dans l'onglet Localisation ; *dans 0.3.0*

**0.4 : un éditeur confortable**
- [x] Dans `control.lua`, Ctrl+Espace complète les noms de l’API et des événements. Les infobulles décrivent les événements et les paramètres de `script.on_event`.
- [x] L’état des dépendances du profil par défaut est disponible (PR #2). Le graphe complet relève du plan des collections.
- [x] Les corrections ajustent la casse des chemins sans ambiguïté et ajoutent les clés manquantes de la langue par défaut. Elles peuvent être annulées.
- [x] Icônes du jeu de base et des dépendances dans la vue des recettes.


**0.5 : processus de publication**
- [x] montée de version et entrée de changelog en une étape (`fmstudio bump patch|minor|major`)
- [x] envoi sur le portail de mods Factorio (facultatif, avec votre propre clé d'API)
- [x] un workflow GitHub Actions prêt à l'emploi (`fmstudio init --ci`) : vérifier, empaqueter et tester à chaque push
- [x] Compilation : choisir le profil, des mods supplémentaires et une sauvegarde ; un historique des lancements à comparer

**0.6 : graphismes**
- [ ] un éditeur de sprites dans le studio : créer et modifier des icônes et des sprites, et monter des animations (images, feuille de sprites, aperçu en direct) sans quitter le studio

**0.7 : interfaces des mods**
- [ ] Ajouter un onglet **Interfaces** avec un éditeur intégré basé sur [Factorio Menu Designer](https://github.com/echochamber/factorio-menu-designer). Ouvrir les maquettes `.fui.lua` depuis **Fichiers**.
- [ ] Prévisualiser et valider les maquettes, modifier les propriétés et examiner le code Lua généré avant l’export. Tester le menu dans Factorio.

**0.8 : Blender**
- [ ] Ajouter un adaptateur Blender pour générer des icônes d’objets et des sprites animés de bâtiments à partir de modèles Blender, puis les importer dans un mod.

**0.9 : Collections de mods et dépendances**
- [ ] Enregistrer un profil avec les versions exactes des mods et le restaurer dans un espace de travail vierge.
- [ ] Afficher les dépendances des mods. Pour un objet, retrouver les recettes qui le produisent, les technologies qui les débloquent et les recettes qui le consomment.

**1.0 : Critères de sortie**
- [ ] Sur une installation neuve, suivre le guide pour créer une machine avec sa recette, sa traduction et ses graphismes, la tester dans Factorio et générer le ZIP de distribution.
- [ ] Ouvrir et empaqueter un projet de Studio 0.4 en conservant les modifications manuelles du Lua. Reprendre sans perte après un échec d’importation ou un conflit avec un éditeur externe.
- [ ] Documenter les combinaisons de systèmes et de versions de Factorio testées, le résultat du test de lancement sur macOS et les prototypes modifiables visuellement.

**Plus tard**
- un SDK public et un catalogue de modules complémentaires
- un éditeur de cartes : nouvelles planètes et surfaces, biomes (quelles tuiles, décorations, ressources et ennemis apparaissent et où, via autoplace et expressions de bruit) et paramètres de génération de carte, avec un aperçu du terrain généré
- Ajuster l’équilibrage avec un mod correctif distinct dont le code Lua est consultable.
- une extension d'éditeur (VS Code) sur la même API

## Pourquoi

L'édition de Lua, le débogage et les tests unitaires sont déjà bien couverts (par exemple par *Factorio Modding Tool Kit* pour VS Code et
*FactorioTest*). Ce qui reste fastidieux, c'est le liant autour : un zip de version correct, un ensemble de mods reproductible à lancer,
la seule vraie erreur noyée dans un mur de log, des traductions qui divergent. Factorio Mod Studio s'occupe de ce liant.

## Démarrage rapide

**Application de bureau :** téléchargez l'archive pour votre système depuis [Releases](https://github.com/4a11/factorio-mod-studio/releases/latest) et décompressez-la ; .NET n'est pas nécessaire. Double-cliquez sur `FactorioModStudio.exe` (Windows), `Factorio Mod Studio.app` (macOS) ou `Factorio Mod Studio.desktop` (Linux) : le studio s'ouvre dans sa propre fenêtre, avec un dossier `mods` à côté pour vos mods. Les notes de version indiquent ce dont Linux et macOS ont besoin d'abord.

**Depuis les sources** (nécessite le [SDK .NET 10](https://dotnet.microsoft.com/download)) :

```sh
git clone https://github.com/4a11/factorio-mod-studio
cd factorio-mod-studio
dotnet run --project src/FactorioModStudio.Desktop -c Release   # vos mods vont dans ./mods
```

**Comme outil .NET** (nécessite le [SDK .NET 10](https://dotnet.microsoft.com/download)) :

```sh
# 1. Installer l'outil `fmstudio` (une fois)
dotnet tool install --global FactorioModStudio.Cli

# 2. Créer un mod dans le dossier de votre choix et ouvrir le studio
cd ~/factorio-dev
fmstudio new my-mod --template item-recipe   # un mod prêt à lancer dans ./mods/my-mod
fmstudio ui                                  # tous les mods de ./mods, dans votre navigateur
```

Un cycle typique : les boutons en haut de chaque mod dans le navigateur, ou la même chose dans le terminal depuis le dossier du mod :

```sh
cd mods/my-mod
fmstudio validate      # ce qui ne va pas, avec fichier et ligne
fmstudio pack          # dist/my-mod_0.1.0.zip
fmstudio smoke         # charger sans interface pendant 600 ticks ; échoue à la moindre erreur
fmstudio run           # lancer Factorio avec ce mod et ses dépendances seulement
```

Factorio est trouvé automatiquement (les dossiers d'installation habituels, `FACTORIO_PATH` ou les installations ajoutées dans
l'interface) ; la version qui correspond au `factorio_version` du mod est utilisée.

## Documentation

La documentation complète (commandes, configuration, onglets du studio, règles de vérification, API) est [en anglais](README.md#documentation).

## Licence

[MIT](LICENSE)
