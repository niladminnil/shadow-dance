# Schattentanz (Shadow Dance)

[简体中文](../../README.md) · [English](en.md) · [日本語](ja.md) · [Русский](ru.md) · **Deutsch**

Schattentanz ist ein kostenloser Open-Source-Editor für 2D-Skelettanimation und eine Alternative für Arbeitsabläufe mit Spine. Du kannst bestehende Projekte übernehmen, Texturen direkt im Editor bearbeiten und wiederkehrende Aufgaben über die Kommandozeile, eine API für den Betrieb ohne Benutzeroberfläche oder MCP automatisieren.

[Windows x64 (portabel)](https://github.com/niladminnil/shadow-dance/releases/download/v0.8.4/Shadow-Dance-v0.8.4-Windows-x64.zip) · [Bearbeitbare Beispiele](https://github.com/niladminnil/shadow-dance/releases/download/v0.8.4/Shadow-Dance-v0.8.4-Examples.zip) · [Prüfsummen](https://github.com/niladminnil/shadow-dance/releases/download/v0.8.4/SHA256SUMS.txt) · [Versionshinweise](https://github.com/niladminnil/shadow-dance/releases/tag/v0.8.4) · [Anleitung auf Chinesisch](../rd/RELEASE-084.md)

## Portable Windows-Version

1. Lade `Shadow-Dance-v0.8.4-Windows-x64.zip` herunter und entpacke das vollständige Archiv.
2. Öffne `Shadow Dance.exe` per Doppelklick. Lass die drei WebView2-DLLs im selben Ordner. Die portable Version läuft unter Windows 10 und 11 (x64). Das Desktopfenster benötigt die Microsoft Edge WebView2 Runtime.
3. Ziehe Dateien ins Fenster oder öffne eine Vorlage über **Datei**. Die Sprache stellst du oben über das Globussymbol 🌐 ein. Die Desktopversion speichert deine Auswahl.

Das Paket enthält auch `animcli.exe`. Für das Rendern ohne Benutzeroberfläche wird ein lokal installiertes Microsoft Edge verwendet.

## Eigene Partikel in v0.8.4 zeichnen

1. Öffne unter **Datei** das Beispiel **Sternenbote · Partikel und Spuren**. Wähle `walk`, drücke **Alt+4** und wähle einen Emitter aus.
2. Ziehe eine Bilddatei in **Partikelbilder** oder klicke auf **Neu zeichnen**. Male einen kleinen weißen Stern auf transparentem Grund und klicke auf **Textur speichern**. Bei einem Projektbild kannst du **Kopie bearbeiten** wählen.
3. Wähle **Partikeltextur** oder **Spurtextur**. Bei Partikeln kannst du die **Originalfarben** beibehalten. Klicke auf **Übernehmen**. Prüfe die Vorschau, klicke auf **Emitter speichern** und speichere das Projekt mit **Strg+S**.

![Partikelbilder aus der eigenen Sammlung und dem Projekt](../images/particle-art-084.png)

Der [Bildimport](../rd/PARTICLE-FORMATS-084.md) unterstützt PNG, JPEG, WebP, GIF, BMP, AVIF, ICO, TGA, statisches SVG und das eingebettete Gesamtbild kompatibler 8-Bit-PSD-Dateien. Bei Animationen wird das erste Bild verwendet. Pro Seite sind maximal 2048 Pixel möglich, pro Datei 32 MiB und bei SVG 2 MiB.

Deine Sammlung bleibt auf diesem Gerät. Du kannst Bilder als PNG exportieren, eigene Zeichnungen löschen und mitgelieferte Vorlagen ausblenden. Gespeicherte Projekte behalten ihre Kopien. Einer Vorlage musst du nach dem Löschen eventuell ein neues Bild zuweisen.

![Ein Partikel auf transparenten Ebenen zeichnen](../images/particle-paint-084.png)

Unter **Design** bietet **Atelier** eine senkrechte Werkzeugleiste und gestapelte Bedienfelder. **Aurora** kombiniert schwebende Werkzeuge mit sanften Farbübergängen. Die Auswahl gilt auch für die Malwerkzeuge, die Partikelbearbeitung und die Komposition. Das klassische dunkle Design bleibt verfügbar.

Mit **Alt+1** bis **Alt+5** wechselst du zwischen Rig, Animation, Malen, Effekte und Komposition. Mit **Strg+K** findest du Befehle und Knochen. Ziehe die Titelleiste eines Bedienfelds, um es abzudocken. Ein Doppelklick dockt es wieder an. Die Vorschau lässt sich in einem eigenen Fenster öffnen.

![Atelier mit senkrechter Werkzeugleiste und gestapelten Bedienfeldern](../images/atelier-084.png)

In der Knochendarstellung stehen Ring und Raute sowie Rundkegel zur Wahl. Vorhandene Skins behalten ihre Form. [Python](../rd/PYTHON-084.md) · [Zipzi](../rd/ZIPZI-084.md)

![Ring & kite / Round cone](../images/bones-084.png)

## Von der Grafik zur Animation

Öffne im Menü „Datei“ das Beispiel **Sternenbote · Partikel und Spuren**. Ziehe den Abspielkopf in `walk` auf etwa 0,48 Sekunden. An den Füßen sprühen Funken und auf der Antenne leuchtet ein Stern. Wechsle zu `wave`, um Blütenblätter zu sehen.

- Die Knochen laufen von einer runden Basis zur Spitze hin schmal zu. Ein dunkler Punkt markiert den Drehpunkt, der ausgewählte Knochen erscheint in Gold. Unter **Knochendarstellung** kannst du Dicke und Deckkraft ändern. Mit Strg+Klick wechselst du zwischen überlappenden Knochen.
- In der **Posenbibliothek** speicherst du die Pose des ganzen Skeletts, eines Zweigs oder eines einzelnen Knochens. Spiegle die Pose oder mische sie mit einer anderen Animation, bevor du die Schlüsselbilder setzt.
- Binde einen Emitter an einen Knochen oder platziere ihn im Weltkoordinatensystem. Für Funken bei jedem Schritt setzt du die kontinuierliche Emissionsrate auf null und löst einen Partikelschub mit dem Ereignis `step` aus.
- **Bindung und Malen.** Prüfe automatisch ermittelte Knochenachsen, Konturen und Mesh-Gewichte einer mehrschichtigen PSD-Datei. Kombiniere Skins und bearbeite den aktiven Ausschnitt mit Ebenen, Masken und Alphasperre direkt an der Figur.
- **Bewegung.** Übertrage Animationen auf andere Figuren und reduziere die Zahl der Schlüsselbilder. Probiere unter **Bewegungsfolge** den Befehl `nod, wave, pause 0.5s, bow` aus. Die erzeugten Schlüsselbilder sind bearbeitbar. Der Befehlssatz umfasst ausgewählte englische und chinesische Ausdrücke. Videotracking und die Phonemanalyse englischer Sprachaufnahmen erfordern zusätzliche lokale Werkzeuge. Phonemzeiten lassen sich auch importieren.
- **Effekte.** Ziehe Ursprung, Richtung und Streuwinkel des Emitters auf der Zeichenfläche. Animiere Emissionsrate und Spurbreite. Steuere die Partikel mit Lebenszeitkurven, Farbverläufen, Rauschen und Bodenkollisionen. Bearbeite zum Schluss die Kameraeinstellungen und den Ton im Mixer.
- **Rigging und Schlüsselbilder.** Bearbeite Knochen, Slots, Skins, Meshes, Gewichte, inverse Kinematik (IK) und Schlüsselbilder. Die Zeitleiste zeigt Sekunden oder Frames an. Die Wiedergabegeschwindigkeit lässt sich unabhängig davon einstellen.
- **Direkt auf Bildsegmenten malen.** Fixiere das gewünschte Bildsegment und male darauf mit druckempfindlichen Pinseln, Radierer, Pipette und Farbpalette. Du kannst gesampelte Photoshop-Pinselspitzen (`.abr`) und Farbfelder (`.aco`) importieren und die Ansicht des Bildsegments zum Zeichnen drehen.
- **Vorschau und Export.** Exportiere transparente PNGs, PNG-Sequenzen, GIFs, Sprite-Sheets oder PSD-Dateien mit Ebenen und Daten für den Skin-Austausch. Aus demselben Projekt kannst du auch Spine- und SCML-Dateien oder Animationspakete für Don't Starve Together erzeugen.
- **Mit Vorlagen einsteigen.** Unter **Datei** findest du den **Papierkurier** mit Leerlauf-, Geh- und Winkanimationen und die **Gezeitenlaterne** mit Schwebe-, Schwimm- und Leuchtanimationen. Bei beiden Vorlagen kannst du Knochen, Texturatlanten, Animationen und die Quelldateien für ihre Erzeugung bearbeiten. [Lizenz der Vorlagen](../../samples/LICENSE.md)

## Export für Spiele

**Echtzeit-Rigs für Unity und Godot 4** unterstützen Skinwechsel, Mesh-Gewichte, überblendete Clips, Ereignisse sowie Partikel und Spuren. Unterstützte IK-, Transformations- und Federberechnungen laufen im Spiel. Einige Kombinationen verwenden vorberechnete Werte. Prüfe vor der Integration `shadow-dance.runtime.json`.

Komplexe Materialien werden angenähert, Bodenkollisionen entfallen. Für eine möglichst genaue Wiedergabe eignen sich vorgerenderte Einzelbilder oder interaktives HTML. Die Bildausgabe wurde mit Godot 4.5.1 getestet. Für Unity liefen C#-Tests offline. **Import, Shader-Kompilierung und Darstellung im Unity-Editor sind noch ungeprüft.** Verwende `Verify-Unity.ps1` für Einzelbilder und `Verify-UnityRig.ps1` für Echtzeit-Rigs.

## Import und Konvertierung

Schattentanz konvertiert sowohl Animationspakete für Don't Starve Together als auch Spriter-SCML-Projekte in das gängige Spine-Format (JSON, `.atlas` und Texturen) und jeweils wieder zurück. Aus einer importierten Spriter-`.scml`-Datei und den zugehörigen Texturen kannst du direkt ein Animations-ZIP für Don't Starve Together erstellen.

| Format | Unterstützte Funktionen |
| --- | --- |
| Spine | Import von JSON und unterstützten `.skel`-Daten aus Spine 3.8–4.3 mit Atlas und Texturen. Export als JSON für 3.8.75, 4.2.0 oder 4.3.0 sowie als binäre [SKEL](../rd/SKEL.md)-Pakete für unterstützte Funktionen von 4.2 und 4.3. Die direkte Bearbeitung von `.spine` ist nicht möglich. |
| Spriter / DragonBones | Import und Export von Spriter-SCML und DragonBones-JSON. SCML unterstützt Character Maps und das Umwandeln von Meshes in vorgerenderte Sprites. |
| Live2D Cubism | Import und Export von Parameterdaten in `motion3.json` und `exp3.json`. Für die Modellvorschau und das Rendern von Einzelbildern benötigst du die Modelldateien und eine separat bereitgestellte kompatible Version von Cubism Core for Web. |
| Don't Starve Together | Importiere Animations-ZIPs oder unverschlüsselte DYN-Dateien direkt oder füge `anim.bin`, `build.bin` und `.tex` schrittweise hinzu. Du kannst vorhandene Animationen und Grafiken bearbeiten, zwischen verfügbaren Builds wechseln und ein Spielanimations-ZIP mit `anim.bin`, `build.bin` und `atlas-*.tex` erstellen. |
| Vektor- und Rastergrafiken | Ziehe SVG-Vektorgrafiken, PNG-, JPEG-, WebP- oder GIF-Bilder und PSD-Dateien mit Ebenen ins Fenster. Der AI- und PDF-Import unterstützt bestimmte Vektorinhalte. Kompatible CDR-Dateien lassen sich als Ganzes oder in einzelne Objekte aufgeteilt importieren. |
| Flash / Animate | Liest Bitmap-Instanzen und Schlüsselbilder aus FLA und XFL. Aus bestimmten SWF-Dateien lassen sich eingebettete Bitmaps extrahieren. |

Das native Projektformat `.ossa.json` kann Animationen und Texturen gemeinsam speichern. Welche Details bei der Umwandlung erhalten bleiben, hängt von der Formatversion und den konvertierbaren Objekttypen ab. [Formate und Koordinatenkonventionen (Chinesisch)](../FORMATS.md)

Mit Strg+S speicherst du eine einzelne `.ossa.json`-Datei, mit Strg+Alt+S die Änderungen im Projektverzeichnis. Bewahre den Ordner `objects` zusammen mit der Indexdatei `.ossadir.json` auf. Interaktive HTML-Exporte enthalten das Quellprojekt und die Texturen.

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
