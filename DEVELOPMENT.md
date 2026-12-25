# VOLT WORX – Entwicklungsablauf

## Branches

- `main`: veröffentlichter Stand auf GitHub Pages. Änderungen nur nach Prüfung und Freigabe.
- `develop`: gemeinsamer Entwicklungsstand. Neue Arbeiten werden hier vorbereitet.
- `feature/*`: einzelne Funktionen oder klar abgegrenzte Fehlerbehebungen, z. B. `feature/connect`.

## Arbeitsregeln

1. Vor Änderungen zuerst den aktuellen Branch, Commit und die betroffenen Dateien prüfen.
2. Keine neue nummerierte HTML-Datei nur für eine kleine Korrektur anlegen.
3. Bestehende Dateien nicht löschen oder umbenennen, solange ihre Verwendung nicht geklärt ist.
4. Eine Änderung jeweils in einem eigenen Feature-Branch durchführen.
5. Betroffene Funktionen und Regressionen prüfen; bei UI-Änderungen mindestens Startseite, Navigation und betroffene Ansicht testen.
6. Erst nach erfolgreicher Prüfung per Pull Request nach `develop`, anschließend nach Freigabe nach `main` übernehmen.
7. GitHub Pages veröffentlicht derzeit aus `main`. Änderungen auf `develop` oder Feature-Branches sind deshalb nicht automatisch live.
8. Supabase-Daten und Zugangsdaten niemals für Versionsverwaltung oder Testzwecke zurücksetzen.

## Release-Checkliste

- [ ] Änderung und betroffene Dateien dokumentiert
- [ ] JavaScript-/HTML-Prüfung ohne neue Fehler
- [ ] Startseite und Navigation geprüft
- [ ] Betroffene Funktion auf iPhone/Safari geprüft
- [ ] Betroffene Funktion auf Android/Chrome geprüft
- [ ] Cloud-Synchronisierung und bestehende Datensätze nicht beeinträchtigt
- [ ] Pages-Deployment erfolgreich
- [ ] Live-Version nach Veröffentlichung geöffnet und geprüft
