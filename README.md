# Ressourcenplan – Spital-Schichtplaner Vorarlberg

Statische Web-App (100 % Client-Side für GitHub Pages) zur Schicht- und Ressourcenplanung für Spitäler in Vorarlberg (z. B. LKH Bregenz, LKH Hohenems, KH Dornbirn).

## Features (Basis-Version 0.1)
- Konfigurierbare Spitäler, KA-AZG-Regeln und 1,5-fach-Bewertung
- Anlage & Bearbeitung von Mitarbeitern (Stammhaus, Stellentyp, %, monatliche Soll-Stunden)
- Individuelle Dienst-Zeitfenster pro Wochentag inkl. Ziel-Belegung
- Trennung Stammhaus vs. Einsatzspital (Verleihung/Verrechnung)
- Lokale Datenhaltung im Browser (`localStorage`) inkl. JSON-Backup (Export/Import)
- Export des Plans als Bild (`.png`) und Excel-Arbeitsmappe (`.xlsx`)

## Datenschutz & Speicherung
Alle Daten werden ausschließlich lokal im Browser gespeichert. Das Löschen des Browser-Caches entfernt alle Daten – bitte regelmäßig ein JSON-Backup exportieren.
