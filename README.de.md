# Factorio Mod Studio

[English](README.md) · [Русский](README.ru.md) · **Deutsch** · [简体中文](README.zh-CN.md) · [Українська](README.uk.md) · [Polski](README.pl.md) · [Français](README.fr.md) · [Español](README.es.md)

**Eine lokale Werkstatt für Autorinnen und Autoren von [Factorio](https://factorio.com)-Mods.** Eine Mod anlegen, ihre Fehler finden,
bevor das Spiel es tut, sie übersetzen, ein sauberes Release packen und sie mit einem isolierten Mod-Satz testen: in einem eigenen
Programmfenster, auf der Kommandozeile oder im Browser. Alles läuft auf Ihrem Rechner, neben Ihrem gewohnten Code-Editor.

> **Frühe Version ([0.5.0](CHANGELOG.md#050)).** Die Logik ist durch Tests abgedeckt; `smoke` ist mit Factorio 1.1, 2.0 und 2.1 unter Linux (CI) geprüft, `run` mit 2.1
> unter Windows. macOS wurde noch nicht ausprobiert. Rückmeldungen und Fehlerberichte sind sehr willkommen.
> Die Desktop-App läuft unter Windows und Linux (ausprobiert mit Fedora 45 und KDE Plasma); für macOS ist sie gebaut, aber noch nicht ausprobiert.
> Inoffizielles Community-Projekt, nicht mit Wube Software verbunden. „Factorio“ ist eine Marke der Wube Software Ltd.
>
> Dies ist eine Übersetzung des einleitenden Teils. Die ausführliche Dokumentation gibt es [auf Englisch](README.md#documentation); bei Abweichungen gilt das englische README.

In **0.5** kannst du Änderungen an Version und Changelog vorab ansehen und das ZIP in einem eigenen Factorio-Profil testen. Vor dem Hochladen prüft Studio das Archiv erneut.

![Erfolgreicher Test des ZIP-Archivs von Copper Workshop in Factorio](docs/images/build.png)

<details>
<summary>Copper Workshop in Studio 0.5 ansehen</summary>

| Ofeneigenschaften | Rezeptkarten |
| --- | --- |
| ![Ofeneigenschaften](docs/images/blocks.png) | ![Rezeptkarten](docs/images/prototypes.png) |

| Lua-Editor | Grafiken und Symbole |
| --- | --- |
| ![Lua-Editor](docs/images/files.png) | ![Grafiken und Symbole](docs/images/resources.png) |

| Englisch und Russisch im Vergleich | Pfad- und Modulfehler |
| --- | --- |
| ![Englisch und Russisch im Vergleich](docs/images/localization.png) | ![Pfad- und Modulfehler](docs/images/problems.png) |

| Checkliste zur Veröffentlichung | Vorschau auf Version und Changelog |
| --- | --- |
| ![Checkliste zur Veröffentlichung](docs/images/overview.png) | ![Vorschau auf Version und Changelog](docs/images/prepare-release.png) |

</details>

## Was es kann

- **Inhalte, ohne sie von Grund auf zu schreiben.** 20 Bausteine (Rüstung, Gegner, Förderband-Stufen, Maschinen, Fahrzeuge…) als Kopien der Originale des Spiels: Farbe per Schieberegler, Werte im Eigenschaften-Panel, eigene Symbole, sicher umbenennen oder entfernen, und mit einem Klick auf einer Testkarte im Spiel ausprobieren.
- **Eine Mod in Sekunden.** Vorlagen (leer, Gegenstand + Rezept, Entität, Laufzeit-Skript) für Factorio 2.0 und 2.1 (alle außer der Entität auch für 1.1), die sofort jede Prüfung bestehen.
- **Fehler früh finden.** `info.json`, Changelog, Vorschaubild, kaputte `__mod__/`-Pfade und `require`s, fehlende oder fehlerhafte Übersetzungen: alles mit Datei und Zeile.
- **In jede Mod hineinsehen.** Das Studio, im eigenen Fenster oder im Browser, mit Dateibaum, einem Lua-Editor mit Live-Prüfungen, den Prototypen und Rezepten der Mod, ihren Grafiken und Sounds und den Dateien, die nichts verwendet.
- **Mods sicher hereinholen.** Einen Mod oder einen ganzen Mod-Ordner hinzufügen, etwa Factorios eigenen `mods`-Ordner: Alles wird geprüft, bevor etwas kopiert wird.
- **Bequem übersetzen.** Editor mit Original und Übersetzung nebeneinander, Fortschritt pro Sprache, Platzhalterprüfung und Vorschlägen aus Ihren früheren Übersetzungen.
- **Ein sauberes Release.** `NAME_VERSION.zip` mit der richtigen Ordnerstruktur, nur gebaut, wenn die Mod die Prüfung besteht.
- **Testen, ohne Ihr Spiel anzufassen.** Factorio oder einen Headless-Smoke-Test mit einem isolierten Mod-Satz pro Profil starten; Ihr normaler Mod-Ordner bleibt unberührt. Funktioniert in CI.
- **Logs schneller lesen.** Ein Factorio-Log auf seine Fehler und Warnungen verdichtet, Duplikate zusammengefasst, jeweils mit Datei, Zeile und Hinweis.

## Roadmap

Wo das Projekt steht und was als Nächstes kommt. Versionen sind Ziele, keine Termine; die Reihenfolge richtet sich nach Rückmeldungen,
also [eröffnen Sie ein Issue](https://github.com/4a11/factorio-mod-studio/issues), wenn Ihnen ein Punkt wichtig ist (oder hier fehlt).

**0.1.** Die Kommandozeile (`new`, `add`, `validate`, `pack`, `prepare` / `run`, `smoke`, `log`, `factorio`) und das Studio, im eigenen Fenster oder im Browser, in 8 Oberflächensprachen: die Tabs Übersicht, Dateien, Prototypen, Ressourcen, Lokalisierung, Probleme und Build; 20 Bausteine (Rüstung, Gegner, Förderband-Stufen, Maschinen, Fahrzeuge…) als umgefärbte Kopien der Originale, in Factorio 2.1 geprüft; ganze Mod-Ordner werden vor dem Hinzufügen geprüft.

**0.2: bereit für alle**
- [x] die Desktop-App überall: in den Release-Archiven für Windows, Linux und macOS, jeweils mit etwas zum Doppelklicken, und ein Programm zusammen mit der Kommandozeile (ein Doppelklick öffnet das Fenster); *unter Windows und Linux (Fedora 45, KDE Plasma) ausprobiert; für macOS gebaut, Rückmeldungen willkommen*
- [x] `run` und `smoke` mit Factorio 1.1, 2.0 und 2.1 geprüft, einschließlich Headless-Server; *`run` mit 2.1 unter Windows, `smoke` auf dem Linux-Headless-Server für 1.1, 2.0 und 2.1 in der CI; macOS noch nicht ausprobiert*
- [x] nach einem Start oder Smoke-Test auch `factorio-current.log` lesen und seine Fehler unter Probleme und Ausgabe zeigen
- [x] die Prototypen der Vorlagen (Entität, Laufzeit-Skript) im Spiel geladen, nicht nur nach der Dokumentation geschrieben; *alle vier laden in Factorio 2.1*
- [x] Installation in einer Zeile: das Werkzeug auf NuGet veröffentlicht (`dotnet tool install -g FactorioModStudio.Cli`), kein Klonen nötig; *veröffentlicht: 0.2.0*
- [x] Factorio-Versionen installiert das Studio selbst: `fmstudio factorio install 2.0` lädt den kostenlosen Headless-Server (Linux, WSL, CI), wo `smoke` ihn findet, auch aus dem Build-Tab; *der echte Download für 1.1, 2.0 und 2.1 in der CI mit Smoke-Tests geprüft*

**0.3: Inhalte sehen und bearbeiten**
- [x] der Prototypen-Tab aus den Daten des Spiels selbst (`--dump-data`): was der Mod wirklich anlegt und ändert, mit allen Werten, auch für Kopien per `table.deepcopy`; „Welcher Mod hat diesen Gegenstand geändert, und wie?“; *in 0.2.1 (Vorschau)*
- [x] ein Eigenschaften-Panel für Bausteine: Lebenspunkte, Tempo, Inventar, Schaden… als Felder „Original → Ihr Wert“, die zurück ins Lua des Bausteins geschrieben werden; *in 0.2.1 (Vorschau)*
- [x] schnell im Spiel ausprobieren: ein Knopf startet Factorio auf einer Testkarte, das Neue liegt schon im Inventar; *in 0.3.0*
- [x] Bausteine sicher umbenennen oder entfernen: Datei, require, Übersetzungsschlüssel, Symbole und alle Verweise ändern sich gemeinsam; *in 0.2.1 (Vorschau)*
- [x] die Farbe eines Bausteins per Schieberegler, mit Vorschau des umgefärbten Symbols vor dem Hinzufügen; *in 0.3.0, dazu eigene Symbole*
- [x] Übersetzungen neuer Bausteine: ihre Schlüssel kommen in alle Sprachen des Mods, im Lokalisierungs-Tab als unübersetzt markiert; *in 0.3.0*

**0.4: ein komfortabler Editor**
- [x] In `control.lua` ergänzt Strg+Leertaste API-Namen und Ereignisse. Hinweise zeigen Ereignisbeschreibungen und Parameter von `script.on_event`.
- [x] Abhängigkeitsstatus für das Standardprofil ist verfügbar (PR #2). Der vollständige Graph gehört zum Sammlungsplan.
- [x] Rückgängig machbare Korrekturen berichtigen die Schreibweise eindeutiger Ressourcenpfade und ergänzen fehlende Schlüssel der Standardsprache.
- [x] Symbole aus dem Basisspiel und aus Abhängigkeiten in der Rezeptansicht.


**0.5: Release-Ablauf**
- [x] Version erhöhen und Changelog-Eintrag in einem Schritt (`fmstudio bump patch|minor|major`)
- [x] Upload auf das Factorio-Mod-Portal (optional, mit Ihrem eigenen API-Schlüssel)
- [x] ein fertiger GitHub-Actions-Workflow (`fmstudio init --ci`): bei jedem Push prüfen, packen und smoke-testen
- [x] Build: Profil, zusätzliche Mods und einen Spielstand wählen; ein Verlauf der Läufe zum Vergleichen

**0.6: Grafik**
- [ ] ein Sprite-Editor im Studio: Icons und Sprites erstellen und bearbeiten, Animationen bauen (Frames, Spritesheet, Live-Vorschau), ohne das Studio zu verlassen

**0.7: Benutzeroberflächen für Mods**
- [ ] Einen eigenen Tab **Oberflächen** mit integriertem Editor auf Basis von [Factorio Menu Designer](https://github.com/echochamber/factorio-menu-designer) hinzufügen. Layouts im Format `.fui.lua` über **Dateien** öffnen.
- [ ] Layouts in der Vorschau prüfen, Eigenschaften bearbeiten und den erzeugten Lua-Code vor dem Export ansehen. Das Menü in Factorio testen.

**0.8: Blender**
- [ ] Einen Blender-Adapter hinzufügen, der Gegenstandssymbole und animierte Gebäudesprites aus Blender-Modellen rendert und in eine Mod importiert.

**0.9: Mod-Sammlungen und Abhängigkeiten**
- [ ] Ein Profil mit genauen Mod-Versionen speichern und in einem leeren Arbeitsverzeichnis wiederherstellen.
- [ ] Mod-Abhängigkeiten anzeigen. Für einen Gegenstand sehen, welche Rezepte ihn herstellen, welche Technologien diese freischalten und welche Rezepte ihn verbrauchen.

**1.0: Freigabekriterien**
- [ ] Auf einer frischen Installation anhand der Anleitung eine Maschine mit Rezept, Übersetzung und Grafik erstellen, in Factorio testen und das Release-ZIP bauen.
- [ ] Ein Projekt aus Studio 0.4 mit allen manuellen Lua-Änderungen öffnen und packen. Nach einem Importfehler oder Bearbeitungskonflikt ohne Datenverlust weiterarbeiten.
- [ ] Getestete Kombinationen aus Betriebssystem und Factorio-Version, das Ergebnis des Starttests unter macOS und die visuell bearbeitbaren Prototypen dokumentieren.

**Später**
- ein öffentliches Plugin-SDK und ein Marktplatz für Plugins
- ein Karteneditor: neue Planeten und Oberflächen, Biome (welche Kacheln, Dekorationen, Ressourcen und Gegner wo erscheinen, über Autoplace und Noise-Ausdrücke) und Einstellungen der Kartengenerierung, mit einer Vorschau des erzeugten Geländes
- Spielbalance über eine separate Patch-Mod mit einsehbarem Lua-Code anpassen.
- eine Editor-Erweiterung (VS Code) auf derselben API

## Warum

Lua bearbeiten, debuggen und Unit-Tests sind schon gut abgedeckt (zum Beispiel durch das *Factorio Modding Tool Kit* für VS Code und
*FactorioTest*). Mühsam bleibt der Kitt dazwischen: ein korrektes Release-Zip, ein reproduzierbarer Mod-Satz zum Starten, die Suche
nach dem einen echten Fehler in einer Wand aus Log-Ausgaben, Übersetzungen, die auseinanderlaufen. Factorio Mod Studio übernimmt diesen Kitt.

## Schnellstart

**Desktop-App:** das Archiv für Ihr System von [Releases](https://github.com/4a11/factorio-mod-studio/releases/latest) herunterladen und entpacken; .NET wird nicht gebraucht. Doppelklick auf `FactorioModStudio.exe` (Windows), `Factorio Mod Studio.app` (macOS) oder `Factorio Mod Studio.desktop` (Linux): Das Studio öffnet sich im eigenen Fenster, mit einem Ordner `mods` daneben für Ihre Mods. Was Linux und macOS vorher brauchen, steht in den Release-Hinweisen.

**Aus dem Quellcode** (braucht das [.NET 10 SDK](https://dotnet.microsoft.com/download)):

```sh
git clone https://github.com/4a11/factorio-mod-studio
cd factorio-mod-studio
dotnet run --project src/FactorioModStudio.Desktop -c Release   # Ihre Mods liegen in ./mods
```

**Als .NET-Werkzeug** (braucht das [.NET 10 SDK](https://dotnet.microsoft.com/download)):

```sh
# 1. Das Werkzeug `fmstudio` installieren (einmalig)
dotnet tool install --global FactorioModStudio.Cli

# 2. Eine Mod in einem beliebigen Ordner anlegen und das Studio öffnen
cd ~/factorio-dev
fmstudio new my-mod --template item-recipe   # eine startbereite Mod in ./mods/my-mod
fmstudio ui                                  # alle Mods in ./mods, im Browser
```

Ein typischer Ablauf: die Schaltflächen oben bei jeder Mod im Browser, oder dasselbe im Terminal aus dem Ordner der Mod:

```sh
cd mods/my-mod
fmstudio validate      # was nicht stimmt, mit Datei und Zeile
fmstudio pack          # dist/my-mod_0.1.0.zip
fmstudio smoke         # headless für 600 Ticks laden; schlägt bei jedem Fehler fehl
fmstudio run           # Factorio nur mit dieser Mod und ihren Abhängigkeiten starten
```

Factorio wird automatisch gefunden (die üblichen Installationsordner, `FACTORIO_PATH` oder in der Oberfläche hinzugefügte Installationen);
verwendet wird die Version, die zur `factorio_version` der Mod passt.

## Dokumentation

Die ausführliche Dokumentation (Befehle, Konfiguration, die Tabs des Studios, Prüfregeln, API) gibt es [auf Englisch](README.md#documentation).

## Lizenz

[MIT](LICENSE)
