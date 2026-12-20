# VOLT WORX – Supabase Auth & Datenbank

Status: Entwicklungsgrundlage auf `feature/auth-foundation`. Die Live-Version auf `main` bleibt unverändert.

## Supabase-Projekt
- Projekt-URL: `https://rxglovjltwggiogspgul.supabase.co`
- Client-Konfiguration liegt in `supabase/config.js`.
- Der dort verwendete `sb_publishable_`-Schlüssel ist ein öffentlicher Browser-Schlüssel. Niemals einen `sb_secret_`- oder Service-Role-Schlüssel in die Website oder ins Repository eintragen.
- Das Datenbankpasswort bleibt privat und gehört nicht in GitHub oder den Chat.

## Datenmodell und Zugriffsschutz
Die Migration `supabase/migrations/001_initial_schema.sql` erstellt Workspaces, Mitglieder, Kunden, Fahrzeuge, Reparaturaufträge, Diagnosen, Serviceeinträge und Modellmeldungen. Alle Werkstattdaten enthalten `workspace_id`; RLS ist aktiviert und jede Datenoperation wird auf Mitgliedschaft im Workspace begrenzt.

Der öffentliche Modellkatalog bleibt getrennt und weiterhin ohne Werkstatt-Login erreichbar.

## Noch nicht live geschaltet
Die aktuelle App speichert weiterhin lokal in `localStorage`. Die Migration muss zuerst im Supabase SQL Editor ausgeführt und danach die App mit Supabase Auth und den Tabellen verbunden werden. Erst nach Login-, RLS-, Datenmigrations- und Mehrmandantentests darf die Änderung in `main` übernommen werden.

## Einrichtung
1. Supabase Dashboard → SQL Editor → New query.
2. Inhalt von `supabase/migrations/001_initial_schema.sql` ausführen.
3. Danach Auth-Anmeldung und App-Datenzugriff auf dem Feature-Branch integrieren und testen.
