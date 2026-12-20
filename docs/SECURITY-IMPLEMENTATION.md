# VOLT WORX – Authentifizierungs-Grundlage

Status: Vorbereitung auf eigenem Branch `feature/auth-foundation`. Die Live-Version auf `main` bleibt unverändert.

## Bestandsaufnahme (20.12.2026)

- Die Werkstatt-App wird über mehrere HTML-Wrapper geladen: `app-v29.html` → `app-v28.html` → … → `app-v06.html`.
- Die eigentliche Werkstattlogik liegt in `app-v06.html`.
- Kunden, Fahrzeuge, Aufträge, Diagnosen, Serviceeinträge und Modellbestand werden derzeit im Browser unter dem Local-Storage-Schlüssel `voltworx_v06` gespeichert.
- Der öffentliche Modellkatalog (`katalog.html` und `data/model-catalog.json`) soll öffentlich und ohne Werkstatt-Login erreichbar bleiben.
- Es gibt derzeit keine serverseitige Anmeldung und keine serverseitige Zugriffskontrolle für Werkstattdaten.

## Sicherheitsentscheidung

Kein fest eingebauter PIN und kein Login, das nur per JavaScript oder Local Storage geschützt wird. Bei einer statischen GitHub-Pages-App wäre ein solcher Schutz aus dem ausgelieferten Quelltext auslesbar und würde die Daten nicht schützen.

Ziel ist Supabase Auth plus Postgres Row Level Security (RLS). Die Anmeldung allein reicht nicht: Jede Werkstatt-Tabelle muss serverseitig so abgesichert sein, dass ein angemeldeter Betrieb ausschließlich seine eigenen Datensätze lesen und ändern kann.

## Geplanter Ablauf

1. Supabase-Projekt anlegen und Projekt-URL sowie Publishable/Anon-Key konfigurieren. Der Service-Role-Key darf niemals in die Website oder ins Repository.
2. Datenmodell für Werkstätten, Mitglieder und Werkstattdaten entwerfen; bestehende Local-Storage-Datenmigration und Backup-Export berücksichtigen.
3. RLS-Policies für jede private Tabelle erstellen und mit zwei getrennten Werkstattkonten testen.
4. Login-/Logout-Oberfläche und Sitzungserkennung integrieren. Sitzung bleibt bei normalen Seitenaufrufen erhalten; Logout beendet sie. Entwicklung erfolgt auf diesem Feature-Branch.
5. Werkstatt-App auf die geschützte Datenbank umstellen. Den öffentlichen Modellkatalog getrennt öffentlich halten.
6. Erst nach Tests und bestätigter Datenmigration in `main` übernehmen.

## Noch benötigt

- Ein Supabase-Projekt des Betreibers.
- Projekt-URL und Publishable Key (bzw. bisheriger anon public key). Diese Schlüssel sind für den Browser vorgesehen; niemals Service-Role- oder Secret-Keys teilen.
- Entscheidung, ob zunächst nur ein Betreiberkonto eingerichtet wird oder ob Werkstätten später selbst registrieren dürfen. Empfehlung: zunächst Einladung/Administrator-Freischaltung.

## Wichtiger Hinweis

Bis Auth, Datenbankmigration und RLS vollständig umgesetzt und getestet sind, ist die bestehende GitHub-Pages-Version nicht passwortgeschützt und sollte nicht mit echten sensiblen Kundendaten als sicherer Cloud-Dienst behandelt werden.
