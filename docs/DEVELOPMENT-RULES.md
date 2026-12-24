# VOLT WORX – Entwicklungs- und Release-Regeln

## Ziel
Bestehende Werkstattfunktionen dürfen durch neue Funktionen nicht unbemerkt beschädigt werden. Änderungen werden klein, nachvollziehbar und prüfbar gehalten.

## Branches
- `main`: veröffentlichte Website. Keine direkten Feature-Experimente.
- `stability-baseline-2026-12-24`: unveränderter Sicherungsstand vor den Stabilitätsarbeiten.
- `quality-foundation`: erster Entwicklungszweig für Tests und technische Aufräumarbeiten.
- Neue Funktionen beginnen in einem eigenen Feature-Branch auf Basis des aktuellen freigegebenen Stands.

## Verbindlicher Ablauf
1. Vor einer Änderung den aktuellen Stand und betroffene Dateien prüfen.
2. Eine Änderung pro überschaubarem Commit durchführen.
3. Regressionstests ausführen.
4. Betroffene Abläufe zusätzlich manuell testen (insbesondere auf iPhone/Safari/Bluefy und Android/Chrome).
5. Erst nach bestandenen Prüfungen einen Pull Request nach `main` erstellen.
6. Erst nach Prüfung und Freigabe veröffentlichen.
7. Bei Problemen auf den letzten freigegebenen Commit zurückgehen; keine hektischen Änderungen direkt auf `main`.

## Was die ersten automatischen Tests absichern
- Einstieg über `index.html`
- Vorhandensein der aktuell verwendeten Wrapper-Dateien
- Authentifizierungs-Fallback und Demo-Einstieg
- Übereinstimmung der Connect-Element-IDs zwischen App-Shell und Bluetooth-Bridge
- Trennung des Android-APK-Builds von den Web-Regressionstests

## Grenzen der ersten Teststufe
Diese Prüfungen sind strukturelle Regressionstests. Sie beweisen noch nicht, dass Login, Datenbank-Speichern, PDF-Erstellung oder Bluetooth auf echten Geräten funktionieren. Dafür werden als nächste Stufe echte Browser- und Geräte-Smoke-Tests ergänzt.

## Daten und Code
GitHub speichert den Quellcode und seine Versionsgeschichte. Kundendaten und Werkstattdaten gehören in die Datenbank, nicht in GitHub. Datenbank-Backups und Wiederherstellung müssen separat eingerichtet und regelmäßig geprüft werden.
