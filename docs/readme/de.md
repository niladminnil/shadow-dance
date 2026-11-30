# Schattentanz (Shadow Dance)

[简体中文](../../README.md) · [English](en.md) · [日本語](ja.md) · [Русский](ru.md) · **Deutsch**

Schattentanz ist ein kostenloser Open-Source-Editor für 2D-Skelettanimation und eine Alternative für Arbeitsabläufe mit Spine. Du kannst bestehende Projekte übernehmen, Texturen direkt im Editor bearbeiten und wiederkehrende Aufgaben über die Kommandozeile, eine API für den Betrieb ohne Benutzeroberfläche oder MCP automatisieren.

[Portable Windows-Version (x64) herunterladen](https://github.com/niladminnil/shadow-dance/releases/download/v0.3.15/Shadow-Dance-v0.3.15-Windows-x64.zip) · [Versionshinweise zu v0.3.15](https://github.com/niladminnil/shadow-dance/releases/tag/v0.3.15#deutsch)

![Vorschau der Animation des Papierkuriers im Editor mit sichtbaren Knochen, Slots und Zeitleiste](../ui.png)

## Von der Grafik zur Animation

- **Rigging und Schlüsselbilder.** Bearbeite Knochen, Slots, Skins, Meshes, Gewichte, inverse Kinematik (IK) und Schlüsselbilder. Die Zeitleiste zeigt Sekunden oder Frames an. Die Wiedergabegeschwindigkeit lässt sich unabhängig davon einstellen.
- **Direkt auf Bildsegmenten malen.** Fixiere das gewünschte Bildsegment und male darauf mit druckempfindlichen Pinseln, Radierer, Pipette und Farbpalette. Du kannst gesampelte Photoshop-Pinselspitzen (`.abr`) und Farbfelder (`.aco`) importieren und die Ansicht des Bildsegments zum Zeichnen drehen.
- **Vorschau und Export.** Exportiere transparente PNGs, PNG-Sequenzen, GIFs, Sprite-Sheets oder PSD-Dateien mit Ebenen und Daten für den Skin-Austausch. Aus demselben Projekt kannst du auch Spine- und SCML-Dateien oder Animationspakete für Don't Starve Together erzeugen.
- **Mit Vorlagen einsteigen.** Unter **Datei** findest du den **Papierkurier** mit Leerlauf-, Geh- und Winkanimationen und die **Gezeitenlaterne** mit Schwebe-, Schwimm- und Leuchtanimationen. Bei beiden Vorlagen kannst du Knochen, Texturatlanten, Animationen und die Quelldateien für ihre Erzeugung bearbeiten. [Lizenz der Vorlagen](../../samples/LICENSE.md)

## Import und Konvertierung

Schattentanz konvertiert sowohl Animationspakete für Don't Starve Together als auch Spriter-SCML-Projekte in das gängige Spine-Format (JSON, `.atlas` und Texturen) und jeweils wieder zurück. Aus einer importierten Spriter-`.scml`-Datei und den zugehörigen Texturen kannst du direkt ein Animations-ZIP für Don't Starve Together erstellen.

| Format | Unterstützte Funktionen |
| --- | --- |
| Spine | Import von JSON-Dateien für Spine 3.8 und 4.x sowie unterstützten `.skel`-Dateien mit Atlas und Texturen. Export von JSON für Spine 3.8.75 oder 4.2.0 mit Atlas und Texturen. |
| Spriter / DragonBones | Import von Spriter-SCML und DragonBones-JSON. Beim Export als Spriter-SCML lassen sich Meshes in Sprites umwandeln. |
| Don't Starve Together | Importiere Animations-ZIPs oder unverschlüsselte DYN-Dateien direkt oder füge `anim.bin`, `build.bin` und `.tex` schrittweise hinzu. Du kannst vorhandene Animationen und Grafiken bearbeiten, zwischen verfügbaren Builds wechseln und ein Spielanimations-ZIP mit `anim.bin`, `build.bin` und `atlas-*.tex` erstellen. |
| Vektor- und Rastergrafiken | Ziehe SVG-Vektorgrafiken, PNG-, JPEG-, WebP- oder GIF-Bilder und PSD-Dateien mit Ebenen ins Fenster. Der AI- und PDF-Import unterstützt bestimmte Vektorinhalte. Kompatible CDR-Dateien lassen sich als Ganzes oder in einzelne Objekte aufgeteilt importieren. |
| Flash / Animate | Liest Bitmap-Instanzen und Schlüsselbilder aus FLA und XFL. Aus bestimmten SWF-Dateien lassen sich eingebettete Bitmaps extrahieren. |

Das native Projektformat `.ossa.json` kann Animationen und Texturen gemeinsam speichern. Welche Details bei der Umwandlung erhalten bleiben, hängt von der Formatversion und den konvertierbaren Objekttypen ab. [Formate und Koordinatenkonventionen (Chinesisch)](../FORMATS.md)

## Portable Windows-Version

1. Lade `Shadow-Dance-v0.3.15-Windows-x64.zip` herunter und entpacke das vollständige Archiv.
2. Öffne `Shadow Dance.exe` per Doppelklick. Lass die drei WebView2-DLLs im selben Ordner. Die portable Version läuft unter Windows 10 und 11 (x64). Das Desktopfenster benötigt die Microsoft Edge WebView2 Runtime.
3. Ziehe Dateien ins Fenster oder öffne eine Vorlage über **Datei**. Die Sprache stellst du oben über das Globussymbol 🌐 ein. Die Desktopversion speichert deine Auswahl.

Das Paket enthält auch `animcli.exe`. Für das Rendern ohne Benutzeroberfläche wird ein lokal installiertes Microsoft Edge verwendet.

## Oberflächensprachen

| Sprache | Name |
| --- | --- |
| 简体中文 | 影舞 |
| English | Shadow Dance |
| 日本語 | 影の舞 |
| Русский | Танец теней |
| Deutsch | Schattentanz |

Die Kommandozeilenhilfe gibt es in denselben Sprachen. Für Deutsch rufst du `animcli.exe --help --lang de` auf.

## MCP und API für den Betrieb ohne Benutzeroberfläche

Per Skript kannst du Projekte öffnen und prüfen, Knochen und Schlüsselbilder bearbeiten, Befehle im Stapel ausführen und PNGs rendern. Der lokale Dienst stellt eine per Token geschützte HTTP/JSON-API unter `/v1` bereit. Über die Standardein- und -ausgabe (stdio) bietet MCP Werkzeuge wie `ossa_open_project`, `ossa_render` und `ossa_batch` an.

Trage im MCP-Client unter `command` den Pfad zur entpackten `animcli.exe` ein und übergib nur `mcp` als Argument. Bei Bedarf kannst du Projektordner außerhalb des Arbeitsbereichs freigeben. [MCP-Konfiguration und API-Beispiele (Chinesisch)](../MCP.md)

So renderst du ein Einzelbild aus dem Leerlauf des Papierkuriers. Führe die Befehle im Hauptordner des Quellcodes aus.

```powershell
New-Item -ItemType Directory -Force exports | Out-Null
node cli/animcli.mjs server start --app . --allow-write exports
node cli/animcli.mjs project open samples/paper-robot/paper-robot.json
node cli/animcli.mjs render frame --anim idle --time 0.4 --out exports/paper-robot-idle.png
node cli/animcli.mjs server stop
```

## Aus dem Quellcode starten oder bauen

Führe mit Node.js 22 oder neuer im Hauptordner des Repositorys `node serve.mjs . 8730` aus. Öffne dann den [lokalen Editor](http://127.0.0.1:8730/) in einem Browser mit WebGL2-Unterstützung.

Für den Build der portablen Windows-Version benötigst du Node.js für x64 mit der zugehörigen Lizenzdatei, den C#-Compiler aus .NET Framework und das WebView2 SDK. Die Build-Ausgabe liegt standardmäßig in `dist/`. [Build-Optionen (Chinesisch)](../../pack/README.txt)

```powershell
powershell -ExecutionPolicy Bypass -File pack/fetch-webview2.ps1
powershell -ExecutionPolicy Bypass -File pack/build.ps1
powershell -ExecutionPolicy Bypass -File pack/build-cli.ps1
```

## Lizenzen

Der Quellcode von Schattentanz steht unter [GPL-3.0-only](../../LICENSE). Die eigens erstellten Animationsvorlagen stehen unter [CC0 1.0](../../samples/LICENSE.md). Das Windows-Paket enthält die Lizenztexte und Hinweise zu Node.js und WebView2.
