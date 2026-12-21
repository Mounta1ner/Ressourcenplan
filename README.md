# Ressourcenplan – Spital-Schichtplaner Vorarlberg (v2.3)

Statische Web-App (**100 % Client-Side für GitHub Pages** – kein Backend, kein Datenbank-Server, kein Build-Step) zur KA-AZG-konformen Schicht-, Personal- und Verbundplanung für Spitäler in Vorarlberg (LKH Bregenz, LKH Hohenems, KH Dornbirn).

---

## Überblick & neue Highlights in v2.3
- **Schicht-Erstellung mit Stellentyp-Soll-Matrix (inkl. optionaler Kommazahlen):** Im Admin-Bereich eine Schicht einmalig anlegen und direkt für alle Stellentypen das Soll (z. B. `0,5`, `1`, `1,5`, `3`) ausfüllen (`Zeitanteil`- oder `Kopfzahl`-Wertung im Admin wählbar).
- **Klassische `Mitarbeiter × Tage`-Matrix-Ansicht (`⊞ Matrix`):** Gruppiert nach Rolle mit fixierter Namens- & `Ist/Soll`-Spalte, Soll-/Ist-Ampel-Fußzeile pro Rolle, **Rollen-Filter-Pills** und dezenter **Schichttyp-Farbcodierung** (Light & Dark Mode).
- **Quick-Paint-Leiste über der Matrix:** Pinsel wählen (`Tag`, `24h`, `Nacht`, `Rufbereitschaft`, `Urlaub`, `ZA`, `Seminar`, `Krankenstand`, `Löschen`) und Zellen direkt anklicken (mit KA-AZG-Prüfung).
- **1-Klick-Krankenstands- & Ausfall-Assistent (`🤒`):** Erfasst mehrtägige Krankmeldungen, setzt betroffene Dienste im Ist-Stand auf Ausfall (Originalplan bleibt erhalten) und bietet sofort Top-Einspringer sowie anonyme Partner-Anfragen.
- **Mitarbeiter-Speed:** Suche/Filter (Rolle, Voll-/Teilzeit, Springer, Opt-Out), Inline-Editing (`%` & `Opt-Out`), **`+ Abw.`**-Button für schnelle Mehrtages-Abwesenheiten und **CSV-/Excel-Mitarbeiterimport** inkl. Vorlage.
- **Entschlackte Testdaten & 100-%-Auto-Soll-Cap:** Werktags-Soll LKH Bregenz auf realistische `8 Personen/Tag` (`1 OA`, `2 FA`, `1 AA`, `3 DGKP Anästhesie`, `1 DGKP AWR`) angepasst; Auto-Planer verplant standardmäßig **niemanden über 100 % Monats-Soll**.

## Highlights aus v2.2
- **Springer-Spitäler je Mitarbeiter (`springerHospitalIds`):** Im Mitarbeiter-Formular als Checkboxen pflegbar; die anonyme Verbund-Matrix zählt nur freigegebene Springer als verfügbaren Pool, und im Einspring-Finder werden Springer priorisiert.
- **Klickbare Gaps-, Überschuss- & Konflikt-Filter:** Klick auf die KPI-Karten filtert den Dienstplan (Tagesliste & Kalenderwochen) direkt auf genau diese Tage (mit aktiver Filter-Leiste & 1-Klick-Aufheben).
- **Kalenderwochen-Ansicht (1 Woche/Zeile):** Spalten `KW | Mo | Di | Mi | Do | Fr | Sa | So` inkl. kompakter Dienst-Chips, Drag & Drop, Ziel-Ampeln und Feiertags-Markierung.
- **25-Monats-Dropdown & `◀ / ▶`-Monatsstepper:** Alle Monats-Auswahlen zeigen immer `−12` bis `+12` Monate um den aktuellen Monat; direkt vor der Plantabelle sitzen `◀ / ▶`-Pfeile und der aktive Monat.
- **✨ Auto-Vorschlag (`js/autoscheduler.js`):** 2-Phasen-Planer (rundenbasierte Grundsicherung + Ausgleichs-Iterationen gegen totale `0`-Besetzungen) unter Berücksichtigung von Vormonats-Diensten (inkl. `24h`-Ruhezeit am 1.), Urlauben, Seminaren & Wünschen.
- **Erweiterte spitalübliche Abwesenheiten:** `Seminar / Kongress`, `Pflegefreistellung`, `Sonderurlaub / Freistellung`, `Bildungsurlaub / Prüfung`, `Mutterschutz / Karenz / Papamonat`, `Personalvertretung / Betriebsrat`.
- **Info-/Demo-Tabs am Ende:** `Funktionen & Anleitung` und `Übersicht & Gap` sitzen farblich abgesetzt ganz rechts in der Navigation.

## Kernfeatures (v2.1)

1. **Einfaches Verschieben & Tauschen von Diensten (1 MA → anderer MA)**
   - **Drag & Drop** direkt im Dienstplan auf einen anderen Tag (inkl. Live-KA-AZG-Prüfung).
   - **Schnellbutton `⇄`** auf jedem Schicht-Chip sowie im Detail-Modal mit 2 Modi: *Dienst verschieben (1 MA → anderer MA / Datum)* und *Zwei Dienste tauschen (A ⇄ B)*.
2. **Serien-Erstellung & Kopieren mit Wochentags-Gültigkeit (`Mo–So`)**
   - Im Dienst-Formular (`Bis-Datum` + `Mo–So`-Checkboxen + Presets `Mo–Fr` / `Sa–So` / `Alle` + *Feiertage aussparen*).
   - Im Dienst-Detail-Modal direkt auf andere Arbeitstage kopierbar (KA-AZG-geprüft).
   - Im Admin-Bereich bei den Zeitfenstern mit flexiblen `Mo–So`-Checkboxen & Kopier-Button je Zeile.
3. **Österreichische & Vorarlberger Feiertage inkl. Soll-Arbeitszeit-Reduktion**
   - Automatische Berechnung beweglicher österreichischer Feiertage (Ostermontag, Christi Himmelfahrt, Pfingstmontag, Fronleichnam) plus pflegbare Landes-/Sonderfeiertage (z. B. `19.03.` Josefstag Vorarlberg, `24.12.`/`31.12.` halbe Tage).
   - **Reduktion der monatlichen Soll-Arbeitszeit** durch Werktags-Feiertage proportional zum Anstellungsgrad (z. B. Jänner 2027: `21 − 2 = 19` Arbeitstage → **`152 h` bei 100 %**, **`121,6 h` bei 80 %**). Konfigurierbarer Modus im Admin (`calendar` / `fixed_minus_holidays` / `fixed_raw`).
4. **Live-Umgebung garantiert leer**
   - `vlbg_ressourcenplan_live` enthält ausschließlich 3 Standard-Spitäler und österreichische KA-AZG-Basisregeln – **keine fiktiven Mitarbeiter, Zeitfenster, Schichten, Wünsche oder Anfragen**.
5. **Tab „Übersicht & Gap“ & Tab „Funktionen & Anleitung“**
   - **`Übersicht & Gap`:** Transparente Gegenüberstellung des 100 % clientseitigen Prototyps gegenüber einer produktiven Spital-Enterprise-Software (DSGVO / Art. 9 Gesundheitsdaten, SSO/OIDC-Login & RBAC für User und Admins, echte API-Mandantentrennung, unveränderbares Audit-Log, HR-/Zeiterfassungs-Schnittstellen).
   - **`Funktionen & Anleitung`:** 3-Schritte-Schnellstart, verständliche Erklärung aller automatisch berücksichtigten Regeln (KA-AZG spitalübergreifend, Zeitscheiben 1,0x vs. 1,5x/2,0x, AT-/Vorarlberger Feiertage & Soll-Reduktion, Rufbereitschaft, ZA-Konto & Soll/Ist) inkl. Rechenbeispielen sowie kompakter Workflow-Guide mit Direktlinks zu allen Bereichen.
6. **Spital-Admin Ressourcen-Anfragen & Datenschutz-Ansicht (`+ / ±0 / −`)**
   - **Admin-Haus-Perspektive** oben in der Topbar (`LKH Bregenz` | `LKH Hohenems` | `KH Dornbirn`).
   - Für **fremde Spitäler** zeigt sowohl der Dienstplan als auch die Verbund-Matrix strikt **nur anonymisierte Rollen-Salden** (`+N` Überschuss, `±0`, `−N` Bedarf sowie die anonyme Anzahl freier Mitarbeiter im Pool) – **keine Personennamen, Kürzel oder individuelle Dienstpläne**.
   - Neuer Tab **`Ressourcen-Anfragen`** (plus `📨`-Button neben jedem Gap): Anfragen stellen, im Ziel-Spital intern gegen KA-AZG/Skills prüfen und genehmigen (bucht automatisch den Verleih-Dienst) oder ablehnen.
7. **Testdaten Jänner 2027 – LKH Bregenz Anästhesie & Intensivmedizin (23 Mitarbeiter)**
   - **Exakt 23 Mitarbeiter am LKH Bregenz** (`5 OA`, `5 FA`, `4 AA`, `6 DGKP Anästhesie`, `3 DGKP Aufwachraum / Intensiv`) mit Voll-/Teilzeit (`100/80/75/60/50 %`), passenden Skills, Opt-Out und ZA-Überträgen aus Dezember 2026 (+ 6 Partner-Mitarbeiter in Hohenems & Dornbirn für Verbund-Salden).
   - Ausgefüllter, **konfliktfreier (0 Hard-KA-AZG-Verstöße)** Jänner-2027-Plan mit Urlauben, Zeitausgleich aus Dez 2026, Krankenstand, Fortbildung, Soll-/Ist-Korrektur, Rufbereitschaft inkl. Realeinsatz und 2 Verleihungen.
   - **Exakt 3 Gaps (Unterdeckung):** `12.01.` (`OP-Tagdienst OA 1/2`), `19.01.` (`Anästhesiepflege OP 2/3`), `28.01.` (`OP-Tagdienst FA 1/2`).
   - **Exakt 5 Tage mit Personalüberschuss:** `08.01.` (`FA 3/2`), `14.01.` (`OA 3/2`), `15.01.` (`DGKP Anästhesie 4/3`), `21.01.` (`AA 3/2`), `26.01.` (`DGKP Anästhesie 4/3`).
   - Mehrere Mitarbeiter mit noch **offenen Rest-Sollstunden** (eigene einklappbare Karte im Dienstplan + Auswertung).
   - **3 offene Beispiel-Ressourcen-Anfragen** zwischen LKH Bregenz, KH Dornbirn und LKH Hohenems.

---

## Weitere Kernfeatures (seit v2.0)
- **Klinisch-freundliches Design** mit Petrol-/Teal-Primärfarbe, **Hell-/Dunkelmodus-Toggle** und **Live-/Test-Toggle** in der Topbar.
- **Minutengenaue Zeitscheiben-Engine:** Strikte Trennung von **KA-AZG-Schutzzeit (1,0x)** und **Wertungszeit (1,0 / 1,5 / 2,0)** inkl. Pausenabzug, Rufbereitschafts-Einsatz und Soll-/Ist-Abgleich.
- **Vollständige spitalübergreifende KA-AZG-Prüfung:** Doppelbelegung, Abwesenheiten, 11h tägliche / 24h post-24h / 36h wöchentliche Ruhezeit, 60h/72h Einzelwoche, 48h Ø-Durchrechnung (inkl. Opt-Out), Pflicht-Skills, `Wunsch-Frei`, Wochenenden in Folge.
- **Exporte (100 % Browser-seitig, `LIVE`/`TEST` im Dateinamen):** JSON-Backup & Import (inkl. v0.1/v2.0→v2.1-Migration), theme-bewusstes `.png` (`html2canvas`), 3-Blatt-`.xlsx` (`SheetJS`: `Dienstplan`, `Mitarbeiter_Uebersicht` inkl. Feiertags-Reduktion & offene Reststunden, `Verrechnung_Verleihung`), `.ics`-Kalenderexport und Druckansicht.
- **Lokales Audit-Log** (filterbar nach Kategorie & Suche).

---

## Modulare Architektur

- `index.html` – Shell, Topbar (Admin-Haus, Live/Test, Hell/Dunkel), 8 Tabs (inkl. `Übersicht & Gap` und `Funktionen & Anleitung`), 5 Modals
- `styles.css` – Klinisches Hell-/Dunkel-Theme (CSS-Variablen), Drag & Drop, Verbund-Matrix, Gap-Karten, Print-Styles
- `js/main.js` – Einstiegspunkt (`initApp`)
- `js/utils.js` – Zeitzonensichere lokale Datums-/Zeitfunktionen, Schicht-Intervalle & XSS-Escaping
- `js/holidays.js` – AT-/Vorarlberg-Feiertage & monatliche Soll-Arbeitszeit-Reduktion
- `js/timeslices.js` – Minutengenaue Zeitscheiben-, Pausen- & Faktoren-Engine
- `js/ka-azg.js` – KA-AZG-, Konflikt-, Verschiebe-, Tausch-, Einspring-, anonyme Verbund-Matrix- & Berichts-Engine
- `js/state.js` – Strikte Dual-Environment-Datenhaltung (`LIVE` leer / `TEST` Jänner 2027 LKH Bregenz 23 MA), Migration & Audit-Log
- `js/autoscheduler.js` – 2-Phasen Auto-Vorschlag inkl. Vormonats-Ruhezeiten, Abwesenheiten & Ausgleichs-Iterationen
- `js/exports.js` – JSON-, PNG-, 3-Blatt-XLSX- und `.ics`-Exporte
- `js/ui.js` – Event-Delegation, Datenschutz-Views, Anfragen-Workflow, Formulare & Modals

---

## Betrieb & Datenschutz

- **GitHub Pages:** Direkt ausliefern (kein Build-Step erforderlich).
- **Lokal starten:** Über einen beliebigen lokalen HTTP-Server öffnen (z. B. `python -m http.server 8080` und `http://localhost:8080/` aufrufen).
- **Hinweis zur Speicherung:** Alle Daten liegen ausschließlich lokal im Browser (`localStorage`). Bitte regelmäßig ein JSON-Backup exportieren.
