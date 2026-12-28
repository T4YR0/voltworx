# VOLT WORX – Firmware & Unlock

## Ziel

Ein eigenständiger, herstellerübergreifender Bereich für Firmware-Informationen und – sofern technisch, rechtlich und sicher unterstützt – geführte Controller-Freischaltung und Firmware-Updates.

Diese Grundlage ist zunächst reine Planung und verändert keine bestehende Connect-, G3- oder BLE-Funktion.

## Geplante Bereiche

### 1. Firmware-Übersicht
- Hersteller, Modell und Fahrzeugvariante
- erkannte MCU-/VCU-/Dashboard-Controller
- aktuelle Firmware-Version je Controller
- bekannte kompatible Firmware-Zweige und Quellen
- Prüfstatus und letzter erfolgreicher Test

### 2. Unlock-Status
Mögliche, ausdrücklich getrennte Statuswerte:
- Nicht geprüft
- Nicht unterstützt
- Voraussetzungen fehlen
- Freischaltung laut dokumentiertem Verfahren möglich
- Freischaltung bestätigt
- Status unbekannt

Ein Status wird nur anhand dokumentierter und am konkreten Controller überprüfter Kriterien gesetzt. Eine reine BLE-Erkennung ist kein Unlock-Nachweis.

### 3. Firmware-Update / Flash
Ein Flash-Workflow wird erst für ein konkretes Modell und eine konkrete Controller-Revision freigegeben, wenn:
- Herkunft und Integrität der Firmware überprüfbar sind
- Controller und Hardware-Revision eindeutig erkannt wurden
- Kompatibilität mit der installierten Firmware belegt ist
- Stromversorgung, Verbindung und Wiederherstellungsweg geklärt sind
- ein Abbruch- und Fehlerkonzept vorhanden ist
- erforderliche Nutzerbestätigung und Berechtigungen vorliegen

Vorbereitung, Prüfen und Anzeigen dürfen später getrennt von einem tatsächlichen Schreib-/Flash-Vorgang angeboten werden.

## Sicherheits- und Projektgrenzen

- Keine pauschalen Unlock- oder Anti-Diebstahl-Bypass-Funktionen.
- Keine Umgehung von Eigentümerbindung, Zugangsschutz oder Authentifizierung.
- Keine versteckten Schreibzugriffe oder automatischen Flash-Vorgänge.
- Keine Firmware ohne nachvollziehbare Quelle, Prüfsumme und Kompatibilitätsnachweis.
- Jede unterstützte Kombination aus Modell, Controller und Firmware wird einzeln dokumentiert.
- Bestehende G3-Read-only-Diagnose bleibt unangetastet. Neue Firmware-Funktionen werden in separaten Modulen und Tests entwickelt.

## Ausbauphasen

1. Datenmodell und Kompatibilitätskatalog
2. Reine Erkennung und Anzeige von Controller-/Firmware-Informationen
3. Dokumentierte Unlock-Voraussetzungen je Plattform
4. Separater Flash-Workflow für zuerst ausgewählte, nachweislich unterstützte Plattformen
5. Werkstatt-Testmatrix und Freigabe weiterer Modelle

## Kompatibilitätsdatensatz (Plan)

Jeder Eintrag soll mindestens enthalten:
- Hersteller und Modell
- Controller-Typ, Revision und Rolle (MCU/VCU/Dashboard)
- Firmware-Version und Firmware-Familie
- Unlock-Verfahren und Voraussetzungen (falls dokumentiert)
- Flash-Methode und erforderliche Hardware
- unterstützte Funktionen
- bekannte Einschränkungen und Wiederherstellungsweg
- Testgerät, Testdatum und Freigabestatus

## Erste Zielplattform

Ninebot / Segway wird als erste mögliche Plattform untersucht, weil VOLT WORX bereits eine getrennte G3-Read-only-Diagnosebasis besitzt. Diese Diagnosebasis gilt ausdrücklich nicht als Flash-Freigabe. Firmware-/Unlock-Unterstützung für den G3 wird erst nach separater Prüfung der offiziellen bzw. zulässigen Verfahren, Hardwarevoraussetzungen und Wiederherstellungsmöglichkeiten geplant.
