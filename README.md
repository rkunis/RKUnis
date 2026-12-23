# RK Unis

Vertretungsplan-App für das Robert-Koch-Gymnasium Berlin. Keine offizielle App der Schule.

Die Schule veröffentlicht den Vertretungsplan als Bild auf ihrer Website. Ein GitHub-Workflow liest diese Bilder
alle 5–15 Minuten aus und legt das Ergebnis als `plan.json` im Branch `data` ab. Die iPhone-App und das Widget
laden nur diese Datei.

```
Schulwebsite (WordPress-API, Bild)  ->  parser/ (Pixelleser, Tesseract als Reserve, GitHub Actions)  ->  data/plan.json  ->  App, Widget
```

## Teile

| Ordner | Inhalt |
| --- | --- |
| `parser/` | Node-Skript: holt Posts der Kategorie „Vertretungen“, liest die Bilder aus (Durchstreichungen = alter Wert). `pixelleser.mjs` vergleicht jedes Zeichen mit gelernten Mustern (`zeichen.json`); bei unbekannter Bildgröße liest Tesseract |
| `App/` | SwiftUI-App, iOS 17+, Liquid Glass ab iOS 26 |
| `Widget/` | WidgetKit-Widget (Home- und Sperrbildschirm), Klasse im Widget einstellbar |
| `Shared/` | Datenmodell, Laden, Filter – von App und Widget genutzt |
| `web/` | Website ohne Build-Schritt, gleiche Logik wie die App: https://rkunis.de/ |

## iPhone-App installieren

1. Unter **Releases** (oder Actions → iOS → letzter Lauf → Artifacts) `RKUnis.ipa` laden.
2. In **KSign** (oder einem anderen Signierer) importieren, signieren, installieren.

Neue Version: Tag `v1.2.3` pushen, dann entsteht ein Release.

## Parser lokal

```
cd parser
npm ci
node src/index.mjs ../out
```

Die Daten liegen danach in `out/plan.json`. `node tools/icon.mjs` erzeugt das App-Icon neu.

## Datenformat `plan.json`

```json
{ "version": 1, "aktualisiert": "…", "tage": [ {
  "datum": "2026-12-21", "wochentag": "Montag", "stand": "2026-12-18T13:11",
  "bildUrl": "…", "eintraege": [ {
    "klassen": ["7a"], "gruppe": "F/T", "stunde": "4", "von": 4, "bis": 4,
    "fach": "E", "fachAlt": "De", "raum": "A 204", "raumAlt": "A 101",
    "art": "Betreuung", "lehrer": "Kro", "lehrerAlt": "Msf", "text": null, "entfall": false } ] } ] }
```

`…Alt` ist der im Bild durchgestrichene Wert.
