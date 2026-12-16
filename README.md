# Couch-Turnier-Bracket · consolecheat-ex33

Turniere für den Couch-Abend: KO-System, Doppel-KO oder Gruppenphase für 2 bis 16 Spieler, mit TV-Modus, Gamepad-Steuerung und Siegerehrung. Teil der consolecheat-Werkzeuge. Inoffiziell, nicht von Sony.

**Live:** https://robfreak.github.io/consolecheat-ex33/ (nachdem GitHub Pages eingeschaltet ist, siehe unten)

## Einrichten

- Namen: ein Name pro Zeile, getrimmt, höchstens 24 Zeichen, leere Zeilen werden ignoriert, doppelte Namen (ohne Groß-/Kleinschreibung) abgelehnt.
- Spielerzahl: KO-System 2–16, Doppel-KO 3–16, Gruppenphase 3–16 (mindestens 2 pro Gruppe).
- Setzliste: **Reihenfolge der Liste** (oben = Setzplatz 1) oder **Auslosen** (einmal beim Start, Fisher-Yates mit `crypto.getRandomValues`). Danach ist der Setzplatz fest.

## KO-System und Freilose

- Bracketgröße = nächste Zweierpotenz. Runde 1 folgt der Standard-Setzreihenfolge (`1–16, 8–9, 4–13, 5–12, 2–15, 7–10, 3–14, 6–11`), Setzplatz 1 und 2 können sich erst im Finale treffen.
- Fehlende Setzplätze (n+1 … Größe) sind Freilose und treffen damit genau die besten Setzplätze. Freilose werden automatisch weitergeschaltet und zählen nicht als gespieltes Spiel.

## Doppel-KO

- Hauptfeld wie oben. Verliererrunde mit 2·(k−1) Runden (k = Runden im Hauptfeld), insgesamt Größe−2 Spiele:
  - Runde 1: Verlierer der Hauptfeld-Runde 1 gegeneinander.
  - Runde 2j: Sieger der vorigen Verliererrunde gegen die Verlierer der Hauptfeld-Runde j+1. In jeder zweiten dieser Runden (j ungerade) fallen die Verlierer in umgekehrter Reihenfolge herein, damit es nicht sofort zu Wiederholungen kommt.
  - Runde 2j+1: Sieger der Runde 2j gegeneinander.
  - Der Verlierer des Hauptfeld-Finales kommt in die letzte Verliererrunde.
- Finale: Sieger Hauptfeld gegen Sieger Verliererrunde. **Reset** (Standard an): Gewinnt der Sieger der Verliererrunde das erste Finale, folgt ein zweites, weil dann beide eine Niederlage haben. Ohne Reset entscheidet ein Finale. Gewinnt der Hauptfeld-Sieger, ist das zweite Finale „nicht nötig“.
- Freilose aus Runde 1 erzeugen auch in der Verliererrunde Freilose, die automatisch weiterschalten.
- Tests: für jede Spielerzahl 3–16, mit und ohne Reset, je 6 zufällige Turnierverläufe: jedes Spiel endet, jeder außer dem Sieger scheidet nach genau 2 Niederlagen aus (ohne Reset: Hauptfeld-Sieger nach 1, wenn er das Finale verliert), Anzahl echter Spiele = 2n−2 (bzw. 2n−1 mit gespieltem Reset), jeder Hauptfeld-Verlierer landet in genau einem Spiel der Verliererrunde.

## Gruppenphase

- Verteilung auf 1, 2 oder 4 Gruppen in Schlangenlinie nach Setzplatz (A, B, B, A, …).
- Jeder gegen jeden per Kreisverfahren (der erste bleibt stehen, die anderen rotieren; bei ungerader Zahl spielfrei).
- Ergebnisse mit Punkten/Toren 0–99, Unentschieden erlaubt. Sieg 3, Unentschieden 1, Niederlage 0.
- Reihenfolge: 1. Punkte, 2. direkter Vergleich (Punkte nur aus den Spielen der punktgleichen Spieler untereinander, einmal für alle Punktgleichen berechnet), 3. Differenz (alle Spiele), 4. Setzplatz (niedriger zuerst; bei „Auslosen“ ist das das Los). Die Regeln stehen sichtbar unter dem Turnier.
- Optional kommen die besten N je Gruppe (1–4, höchstens Gruppengröße−1, insgesamt mindestens 2) in eine KO-Runde. Setzliste der KO-Runde: alle Gruppensieger (A1, B1, …), dann alle Zweiten usw., verteilt nach der Standard-Setzreihenfolge, sodass Spieler derselben Gruppe sich bei 2 oder 4 Gruppen in der ersten KO-Runde nicht treffen (2 Gruppen, je 2: A1–B2, B1–A2). Die KO-Runde startet erst, wenn alle Gruppenspiele eingetragen sind. Ohne KO-Runde gibt es bei einer Gruppe einen Turniersieger (Platz 1), bei mehreren nur die Tabellen.

## Ergebnisse und Korrekturen

- KO-Spiele: Sieger anklicken/antippen (Enter, Leertaste oder × am Controller). Gruppenspiele: Punkte per Zahlenfeld oder −/+, dann „Eintragen“.
- Jedes Ergebnis wird mit den beiden Teilnehmern gespeichert, für die es eingetragen wurde. Ändert sich durch eine Korrektur, wer in einem späteren Spiel steht, ist dessen Ergebnis veraltet. Solche abhängigen Ergebnisse werden erst nach einer Rückfrage (mit Liste der betroffenen Spiele) zurückgesetzt, rekursiv bis nichts Veraltetes übrig ist. Bleiben die Teilnehmer gleich (z. B. derselbe Sieger erneut), wird nichts zurückgesetzt.
- „Ergebnis löschen“ funktioniert genauso.

## TV-Modus und Siegerehrung

- TV-Modus: Vollbild (falls der Browser es erlaubt), größere Schrift, das aktuelle Spiel („Jetzt“) ist hervorgehoben und oben angezeigt. Das Bracket scrollt in seinem Rahmen; mit Steuerkreuz/Pfeiltasten springt der Fokus von Spiel zu Spiel und scrollt mit. Options am Controller schaltet den TV-Modus, Esc oder ○ beendet ihn.
- Aktuelles Spiel = erstes spielbares Spiel in Spielreihenfolge (nach Abhängigkeitstiefe, dann Hauptfeld vor Verliererrunde vor Finale).
- Siegerehrung, sobald durch ein eingetragenes Ergebnis ein Turniersieger feststeht: Pokal, Name und Konfetti. Bei `prefers-reduced-motion: reduce` gibt es kein Konfetti und keine Bewegung, nur die statische Anzeige.

## Steuerung

- Tastatur: Tab, Enter/Leertaste; Pfeiltasten bewegen den Fokus zwischen den Bracket-Knöpfen (nicht in Text-, Zahlenfeldern oder Auswahllisten).
- Controller (Standard-Mapping): Steuerkreuz oder linker Stick (an ab 0,6, aus unter 0,3), × wählt, ○ schließt/zurück, Options = TV-Modus. `pollPads` nach dem `pollPad`-Muster aus consolecheat-ex15: Der erste Abruf je Controller, nach einem Reconnect und bei einem anderen Controller im selben Slot speichert nur den Zustand, ein gehaltener Knopf löst also nie etwas aus. Ausgelöst wird nur bei einer neuen Druckflanke.

## Speicher, Export, Import

Eigener Schlüssel `consolecheat-bracket-v1`:

```json
{
  "schema": "consolecheat-bracket",
  "version": 1,
  "setup": { "names": "Anna\nBen", "mode": "single", "random": false, "reset": true, "groups": 2, "advance": 2 },
  "tournament": {
    "players": [{ "id": "p1", "name": "Anna" }],
    "options": { "mode": "single", "reset": true, "groups": 1, "advance": 0 },
    "results": { "W1-0": { "p": ["p1", "p4"], "w": "p1" }, "G0-1-0": { "p": ["p1", "p4"], "s": [2, 1] } }
  }
}
```

- Spieler-IDs folgen dem Setzplatz (`p1` = Setzplatz 1). Spiel-IDs: `W`/`K` Runde-Index (Hauptfeld/KO), `L` Verliererrunde, `GF1`/`GF2` Finale, `G` Gruppe-Runde-Index.
- Gespeichert wird nur nach einer echten Änderung, nie durch das Laden selbst. Unlesbares, ein anderes Schema, eine andere Version oder ein ungültiges Turnier (Spieler, Modus, Optionen) fällt mit Hinweis auf die Standardwerte zurück; der alte Eintrag bleibt bis zur nächsten Änderung. Einzelne ungültige oder veraltete Ergebnisse werden verworfen und gezählt.
- Export als JSON im selben Format, Import (höchstens 256 KB) mit derselben Prüfung und Rückfrage vor dem Ersetzen.
- Der Löschknopf unter Datenschutz entfernt nur diesen Schlüssel. Andere Schlüssel (z. B. der Pixel-Avatar) werden weder gelesen noch geschrieben.

## Offline

Keine Anfragen an Dritte: Schriften kommen per `@fontsource` (nur woff2) vom selben Host. `scripts/check-dist.mjs` prüft den Build.

## Entwickeln

```
npm ci
npm test        # node --experimental-strip-types --test src/bracket/*.test.ts
npm run build   # tsc, vite build, check-dist
npm run preview # http://localhost:4340/consolecheat-ex33/
```

Code in `src/bracket/`. Base-Pfad `/consolecheat-ex33/`.

## GitHub Pages

Der Workflow `.github/workflows/pages.yml` testet, baut und veröffentlicht `dist/` auf den Branch `gh-pages`. Einmalig in den Repo-Einstellungen: **Settings → Pages → Deploy from a branch → `gh-pages` / `(root)`**.
