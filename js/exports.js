/**
 * js/exports.js
 * 100 % Client-Side Exporte:
 * - JSON-Backup Export & Import-Validierung (LIVE / TEST)
 * - PNG-Export via html2canvas (theme-bewusst, blendet Aktionsbuttons aus)
 * - 3-Blatt Excel-Arbeitsmappe (.xlsx) via SheetJS
 * - RFC 5545 .ics-Kalenderexport pro Mitarbeiter & Monat
 */

import { computeEmployeeMonthlyReport, computeLoanReport } from "./ka-azg.js";
import { validateAndNormalizeBackup } from "./state.js";
import { calculateShiftValuation } from "./timeslices.js";
import {
  ABSENCE_TYPES,
  SHIFT_TYPES,
  formatLocalDate,
  getEffectiveShiftMeta,
  getMonthDates,
  getShiftIntervals,
  getTimestampSlug,
  pad2,
  round2,
  uid
} from "./utils.js";

function envTag(env) {
  return env === "test" ? "TEST" : "LIVE";
}

function getHospitalName(state, id) {
  return state.hospitals.find(h => h.id === id)?.name || "Unbekannt";
}

function getEmployeeById(state, id) {
  return state.employees.find(e => e.id === id) || null;
}

function downloadBlob(blob, filename) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

/**
 * 1. Vollständiger JSON-Export der aktiven Umgebung.
 */
export function exportJsonBackup(state, env) {
  const tag = envTag(env);
  const payload = {
    ...state,
    env,
    exportedAt: new Date().toISOString()
  };
  const blob = new Blob([JSON.stringify(payload, null, 2)], { type: "application/json;charset=utf-8" });
  const filename = `ressourcenplan-${tag}-backup-${getTimestampSlug()}.json`;
  downloadBlob(blob, filename);
  return filename;
}

/**
 * 2. Liest und validiert eine hochgeladene JSON-Backup-Datei.
 */
export function parseBackupFile(file, targetEnv) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      try {
        const raw = JSON.parse(String(reader.result || ""));
        const normalized = validateAndNormalizeBackup(raw, targetEnv);
        resolve({
          normalized,
          sourceEnv: raw.env || "v0.1/unbekannt",
          exportedAt: raw.exportedAt || null,
          sourceVersion: raw.version || "0.1"
        });
      } catch (err) {
        reject(err instanceof Error ? err : new Error(String(err)));
      }
    };
    reader.onerror = () => reject(new Error("Datei konnte nicht gelesen werden."));
    reader.readAsText(file, "utf-8");
  });
}

/**
 * 3. PNG-Export eines DOM-Elements im aktuell aktiven Theme.
 */
export async function exportElementAsPng(element, filenameBase, env) {
  if (typeof window.html2canvas === "undefined") {
    throw new Error("Die Bild-Export-Bibliothek (html2canvas) konnte nicht geladen werden (CDN/Offline prüfen).");
  }
  if (!element) {
    throw new Error("Export-Bereich wurde nicht gefunden.");
  }

  const tag = envTag(env);
  const rootBg = getComputedStyle(document.documentElement).getPropertyValue("--bg").trim() || "#ffffff";

  element.classList.add("exporting");
  try {
    const canvas = await window.html2canvas(element, {
      backgroundColor: rootBg,
      scale: 2,
      useCORS: true,
      logging: false
    });
    const filename = `${filenameBase}-${tag}-${getTimestampSlug()}.png`;
    const a = document.createElement("a");
    a.href = canvas.toDataURL("image/png");
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    a.remove();
    return filename;
  } finally {
    element.classList.remove("exporting");
  }
}

/**
 * Hilfsfunktion für automatische Spaltenbreiten in SheetJS.
 */
function autoFitSheetColumns(rows, sheet) {
  if (!rows || !rows.length) return;
  const keys = Object.keys(rows[0]);
  sheet["!cols"] = keys.map(k => {
    let maxLen = k.length + 2;
    for (const r of rows) {
      const val = r[k] === null || r[k] === undefined ? "" : String(r[k]);
      if (val.length + 2 > maxLen) maxLen = Math.min(val.length + 2, 42);
    }
    return { wch: maxLen };
  });
}

/**
 * 4. Multi-Sheet Excel-Export (.xlsx) mit 3 strukturierten Arbeitsblättern:
 *    - Dienstplan
 *    - Mitarbeiter_Uebersicht
 *    - Verrechnung_Verleihung
 */
export function exportWorkbookXlsx(state, ym, env) {
  if (typeof window.XLSX === "undefined") {
    throw new Error("Die Excel-Bibliothek (SheetJS) konnte nicht geladen werden (CDN/Offline prüfen).");
  }

  const XLSX = window.XLSX;
  const tag = envTag(env);
  const dates = getMonthDates(ym);
  const start = dates[0];
  const end = dates[dates.length - 1];
  const monthShifts = (state.shifts || [])
    .filter(s => s.date >= start && s.date <= end)
    .sort((a, b) => a.date.localeCompare(b.date));

  // Blatt 1: Dienstplan
  const planRows = monthShifts.length
    ? monthShifts.map(s => {
        const emp = getEmployeeById(state, s.employeeId);
        const val = calculateShiftValuation(s, state.rules, state.customHolidays, emp);
        const meta = getEffectiveShiftMeta(s);
        const isLoan = emp && !ABSENCE_TYPES.includes(s.type) && emp.stammhausId !== s.hospitalId;
        const typeLabel = SHIFT_TYPES[s.type]?.label || s.type;

        return {
          Datum: s.date,
          Einsatzspital: getHospitalName(state, s.hospitalId),
          Mitarbeiter: emp ? emp.name : "Unbekannt",
          Kuerzel: emp ? emp.short : "?",
          Stellentyp: emp ? emp.jobType : "-",
          Stammhaus: emp ? getHospitalName(state, emp.stammhausId) : "-",
          Verleihung: isLoan ? "Ja" : "Nein",
          Typ: typeLabel,
          Plan_Beginn: s.start,
          Plan_Ende: s.end,
          Ist_Beginn: meta.isCancelled ? "AUSFALL" : meta.start,
          Ist_Ende: meta.isCancelled ? "AUSFALL" : meta.end,
          Soll_Ist_Abweichung: meta.isModified ? (meta.isCancelled ? "Storniert" : "Angepasst") : "Nein",
          KA_AZG_Plan_Std: val.planned.kaAzgHours,
          KA_AZG_Ist_Std: val.kaAzgHours,
          Pause_Std: val.breakHours,
          Nacht_Std: val.nightHours,
          WE_Std: val.weekendHours,
          Feiertag_Std: val.holidayHours,
          Wertung_Ist_Std: val.weightedHours,
          RB_Bereitschaft_Std: val.standbyHours,
          RB_Einsaetze: Array.isArray(s.activations) ? s.activations.length : 0,
          Notiz: s.note || ""
        };
      })
    : [{ Hinweis: `Keine Dienste in ${ym} (${tag})` }];

  // Blatt 2: Mitarbeiter_Uebersicht
  const empRows = state.employees.length
    ? state.employees.map(emp => {
        const rep = computeEmployeeMonthlyReport(state, emp.id, ym);
        const avgWeekSummary = rep.weeks
          .map(w => `${w.label}: ${w.kaAzgHours}h${w.ok ? "" : " (!)" }`)
          .join(" | ");
        return {
          Kuerzel: emp.short,
          Name: emp.name,
          Status: emp.archived ? "Archiviert" : "Aktiv",
          Stammhaus: getHospitalName(state, emp.stammhausId),
          Stellentyp: emp.jobType,
          Skills: (emp.skills || []).join(", "),
          Springer_Spitaeler: (emp.springerHospitalIds || []).map(hid => getHospitalName(state, hid)).join(", "),
          Anstellung_Pct: emp.percent,
          Opt_Out: emp.optOut ? "Ja" : "Nein",
          Soll_Basis_Std: rep.baseTargetHours,
          Feiertags_Reduktion_Std: rep.holidayReductionHours,
          Soll_Effektiv_Std: rep.monthlyTarget,
          Ist_KA_AZG_1x_Std: rep.kaAzgHours,
          Durchschnitt_Durchrechnung_Std: rep.avgWeekKaAzg,
          Durchrechnung_Limit_Std: rep.avgLimit,
          Wochen_KA_AZG: avgWeekSummary,
          Nacht_Std: rep.nightHours,
          WE_Std: rep.weekendHours,
          Feiertag_Std: rep.holidayHours,
          Wertungszeit_Std: rep.weightedHours,
          Differenz_Wertung_Std: rep.diffWeighted,
          Offene_Reststunden_Std: rep.remainingHoursToPlan,
          ZA_Start_Std: rep.initialZaHours,
          ZA_Abzug_Std: rep.zaDeductHours,
          ZA_Saldo_Ende_Std: rep.zaBalanceEnd,
          Urlaub_Tage: rep.urlaubDays,
          ZA_Tage: rep.zaDays,
          Krankenstand_Tage: rep.sickDays,
          Fortbildung_Tage: rep.trainingDays,
          Seminare_Tage: rep.seminarDays || 0,
          Sonst_Abwesenheiten_Tage: rep.otherAbsenceDays || 0,
          Fairness_WE: rep.fairness.weekends,
          Fairness_Feiertage: rep.fairness.holidays,
          Fairness_Nacht: rep.fairness.nights,
          Fairness_24h: rep.fairness.shifts24h
        };
      })
    : [{ Hinweis: `Keine Mitarbeiter vorhanden (${tag})` }];

  // Blatt 3: Verrechnung_Verleihung
  const loanReport = computeLoanReport(state, ym);
  const loanRows = [];
  if (loanReport.rows.length) {
    for (const r of loanReport.rows) {
      loanRows.push({
        Art: "Einzelnachweis",
        Datum: r.shift.date,
        Mitarbeiter: r.employee.name,
        Stammhaus_Abgebend: r.fromHospitalName,
        Einsatzspital_Empfangend: r.toHospitalName,
        Schichttyp: SHIFT_TYPES[r.shift.type]?.label || r.shift.type,
        KA_AZG_Std: r.kaAzgHours,
        Verrechnungs_Std_inkl_Faktor: r.weightedHours
      });
    }
    for (const pair of loanReport.summaryPairs) {
      loanRows.push({
        Art: "SUMME PAAR",
        Datum: ym,
        Mitarbeiter: `${pair.count} Einsatz/Einsätze`,
        Stammhaus_Abgebend: pair.fromHospitalName,
        Einsatzspital_Empfangend: pair.toHospitalName,
        Schichttyp: "-",
        KA_AZG_Std: pair.kaAzgHours,
        Verrechnungs_Std_inkl_Faktor: pair.weightedHours
      });
    }
    loanRows.push({
      Art: "GESAMTSUMME",
      Datum: ym,
      Mitarbeiter: `${loanReport.rows.length} Verleihungen`,
      Stammhaus_Abgebend: "Alle",
      Einsatzspital_Empfangend: "Alle",
      Schichttyp: "-",
      KA_AZG_Std: loanReport.totalKaAzg,
      Verrechnungs_Std_inkl_Faktor: loanReport.totalWeighted
    });
  } else {
    loanRows.push({ Hinweis: `Keine Verleihungen in ${ym} (${tag})` });
  }

  const wb = XLSX.utils.book_new();
  const ws1 = XLSX.utils.json_to_sheet(planRows);
  const ws2 = XLSX.utils.json_to_sheet(empRows);
  const ws3 = XLSX.utils.json_to_sheet(loanRows);

  autoFitSheetColumns(planRows, ws1);
  autoFitSheetColumns(empRows, ws2);
  autoFitSheetColumns(loanRows, ws3);

  XLSX.utils.book_append_sheet(wb, ws1, "Dienstplan");
  XLSX.utils.book_append_sheet(wb, ws2, "Mitarbeiter_Uebersicht");
  XLSX.utils.book_append_sheet(wb, ws3, "Verrechnung_Verleihung");

  const filename = `ressourcenplan-${tag}-${ym}.xlsx`;
  XLSX.writeFile(wb, filename);
  return filename;
}

/**
 * 5. RFC 5545 .ics Kalenderexport pro Mitarbeiter und Monat.
 */
function formatIcsDateTime(ms) {
  const d = new Date(ms);
  return (
    `${d.getFullYear()}${pad2(d.getMonth() + 1)}${pad2(d.getDate())}` +
    `T${pad2(d.getHours())}${pad2(d.getMinutes())}00`
  );
}

function formatIcsDateOnly(ymd) {
  return String(ymd).replaceAll("-", "");
}

function escapeIcsText(str) {
  return String(str || "")
    .replaceAll("\\", "\\\\")
    .replaceAll(";", "\\;")
    .replaceAll(",", "\\,")
    .replaceAll("\n", "\\n");
}

export function exportEmployeeIcs(state, empId, ym, env) {
  const emp = getEmployeeById(state, empId);
  if (!emp) throw new Error("Mitarbeiter nicht gefunden.");
  const tag = envTag(env);
  const dates = getMonthDates(ym);
  const start = dates[0];
  const end = dates[dates.length - 1];
  const shifts = (state.shifts || []).filter(s => s.employeeId === empId && s.date >= start && s.date <= end);

  const lines = [
    "BEGIN:VCALENDAR",
    "VERSION:2.0",
    "PRODID:-//Ressourcenplan Vorarlberg//Spital-Schichtplaner//DE",
    "CALSCALE:GREGORIAN",
    `X-WR-CALNAME:${escapeIcsText(`Dienstplan ${emp.name} (${ym}, ${tag})`)}`
  ];

  const dtStamp = `${new Date().getUTCFullYear()}${pad2(new Date().getUTCMonth() + 1)}${pad2(new Date().getUTCDate())}T${pad2(new Date().getUTCHours())}${pad2(new Date().getUTCMinutes())}${pad2(new Date().getUTCSeconds())}Z`;

  for (const s of shifts) {
    const ivInfo = getShiftIntervals(s);
    if (ivInfo.isCancelled) continue;

    const hospName = getHospitalName(state, s.hospitalId);
    const typeLabel = SHIFT_TYPES[s.type]?.label || s.type;
    const isLoan = !ABSENCE_TYPES.includes(s.type) && emp.stammhausId !== s.hospitalId;
    const summary = `${typeLabel} – ${hospName}${isLoan ? " [Verleih]" : ""}`;

    lines.push("BEGIN:VEVENT");
    lines.push(`UID:${s.id}-${tag}@ressourcenplan-vlbg.local`);
    lines.push(`DTSTAMP:${dtStamp}`);

    if (ivInfo.isAbsence) {
      const nextDay = formatLocalDate(new Date(Number(s.date.slice(0, 4)), Number(s.date.slice(5, 7)) - 1, Number(s.date.slice(8, 10)) + 1));
      lines.push(`DTSTART;VALUE=DATE:${formatIcsDateOnly(s.date)}`);
      lines.push(`DTEND;VALUE=DATE:${formatIcsDateOnly(nextDay)}`);
    } else {
      const iv = s.type === "rufbereitschaft" ? ivInfo.standbyIntervals[0] : ivInfo.workIntervals[0];
      if (!iv) continue;
      lines.push(`DTSTART:${formatIcsDateTime(iv.startMs)}`);
      lines.push(`DTEND:${formatIcsDateTime(iv.endMs)}`);
    }

    lines.push(`SUMMARY:${escapeIcsText(summary)}`);
    lines.push(`LOCATION:${escapeIcsText(hospName)}`);
    if (s.note) lines.push(`DESCRIPTION:${escapeIcsText(s.note)}`);
    lines.push("END:VEVENT");
  }

  lines.push("END:VCALENDAR");

  const safeShort = emp.short.replace(/[^a-zA-Z0-9_-]/g, "");
  const filename = `dienstplan-${tag}-${safeShort}-${ym}.ics`;
  const blob = new Blob([lines.join("\r\n")], { type: "text/calendar;charset=utf-8" });
  downloadBlob(blob, filename);
  return filename;
}

/**
 * 6. CSV-Vorlage für schnellen Mitarbeiter-Massenimport.
 */
export function downloadEmployeeImportTemplate() {
  const rows = [
    "Name;Kuerzel;Rolle;Anstellung_Pct;Skills;Opt_Out;ZA_Start",
    "OA Dr. Anna Muster;AM;OA Anästhesie;100;Notarzt, Intensiv;Ja;4",
    "FA Dr. Lukas Beispiel;LB;FA Anästhesie;80;Regionalanästhesie;Nein;0",
    "Maria Pflege, DGKP;MP;DGKP Anästhesie;75;Anästhesie-Sonderausbildung;Nein;6.5"
  ];
  const blob = new Blob(["\uFEFF" + rows.join("\r\n")], { type: "text/csv;charset=utf-8" });
  downloadBlob(blob, "mitarbeiter-vorlage.csv");
  return "mitarbeiter-vorlage.csv";
}

function normalizeImportedEmployeeRow(row, stammhausId, fullTimeMonthlyHours) {
  const get = (...keys) => {
    for (const k of keys) {
      for (const rk of Object.keys(row)) {
        if (rk.trim().toLowerCase() === k.toLowerCase()) return row[rk];
      }
    }
    return "";
  };

  const name = String(get("Name", "Mitarbeiter", "Vollname") || "").trim();
  if (!name) return null;
  const rawShort = String(get("Kuerzel", "Kürzel", "Short", "Code") || "").trim();
  const short = (rawShort || name.split(/\s+/).map(p => p[0] || "").join("").slice(0, 4)).toUpperCase();
  const jobType = String(get("Rolle", "Stellentyp", "JobType", "Job") || "FA Anästhesie").trim();
  const pctRaw = String(get("Anstellung_Pct", "Anstellung", "Prozent", "%") || "100").replace(",", ".");
  const percent = Math.max(10, Math.min(100, Number(pctRaw) || 100));
  const skillsRaw = String(get("Skills", "Qualifikationen") || "");
  const skills = skillsRaw.split(/[,|]/).map(s => s.trim()).filter(Boolean);
  const optOutRaw = String(get("Opt_Out", "OptOut", "Opt-Out") || "").trim().toLowerCase();
  const optOut = ["ja", "yes", "true", "1", "x"].includes(optOutRaw);
  const zaRaw = String(get("ZA_Start", "ZA", "ZA_Saldo") || "0").replace(",", ".");
  const initialZaHours = Number(zaRaw) || 0;
  const monthlyHours = round2((Number(fullTimeMonthlyHours || 173) * percent) / 100);

  return {
    id: uid("emp"),
    name,
    short,
    stammhausId,
    jobType,
    skills,
    springerHospitalIds: [],
    percent,
    monthlyHours,
    monthlyHoursManual: false,
    initialZaHours,
    optOut,
    archived: false
  };
}

/**
 * Parst eine CSV-Textzeichenkette (Semikolon/Komma/Tab automatisch erkannt).
 */
export function parseEmployeeCsvText(csvText, stammhausId, fullTimeMonthlyHours = 173) {
  const clean = String(csvText || "").replace(/^\uFEFF/, "").trim();
  if (!clean) return [];
  const lines = clean.split(/\r?\n/).filter(l => l.trim().length > 0);
  if (lines.length < 2) return [];
  const headerLine = lines[0];
  const sep = headerLine.includes(";") ? ";" : headerLine.includes("\t") ? "\t" : ",";
  const headers = headerLine.split(sep).map(h => h.trim().replace(/^"|"$/g, ""));

  const employees = [];
  for (let i = 1; i < lines.length; i++) {
    const cols = lines[i].split(sep).map(c => c.trim().replace(/^"|"$/g, ""));
    const obj = {};
    headers.forEach((h, idx) => { obj[h] = cols[idx] ?? ""; });
    const emp = normalizeImportedEmployeeRow(obj, stammhausId, fullTimeMonthlyHours);
    if (emp) employees.push(emp);
  }
  return employees;
}

/**
 * Parst eine hochgeladene .csv- oder .xlsx-Mitarbeiterdatei.
 */
export function parseEmployeeImportFile(file, stammhausId, fullTimeMonthlyHours = 173) {
  return new Promise((resolve, reject) => {
    const lower = String(file.name || "").toLowerCase();
    const reader = new FileReader();
    reader.onerror = () => reject(new Error("Datei konnte nicht gelesen werden."));

    if (lower.endsWith(".xlsx") || lower.endsWith(".xls")) {
      reader.onload = () => {
        try {
          if (typeof window.XLSX === "undefined") {
            throw new Error("Excel-Bibliothek (SheetJS) nicht geladen.");
          }
          const wb = window.XLSX.read(new Uint8Array(reader.result), { type: "array" });
          const firstSheet = wb.Sheets[wb.SheetNames[0]];
          const rows = window.XLSX.utils.sheet_to_json(firstSheet, { defval: "" });
          const emps = rows.map(r => normalizeImportedEmployeeRow(r, stammhausId, fullTimeMonthlyHours)).filter(Boolean);
          resolve(emps);
        } catch (err) {
          reject(err instanceof Error ? err : new Error(String(err)));
        }
      };
      reader.readAsArrayBuffer(file);
    } else {
      reader.onload = () => {
        try {
          resolve(parseEmployeeCsvText(String(reader.result || ""), stammhausId, fullTimeMonthlyHours));
        } catch (err) {
          reject(err instanceof Error ? err : new Error(String(err)));
        }
      };
      reader.readAsText(file, "utf-8");
    }
  });
}
