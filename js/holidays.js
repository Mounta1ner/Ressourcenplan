/**
 * js/holidays.js
 * Automatischer österreichischer & Vorarlberger Feiertagskalender
 * inkl. Gauß/Meeus-Ostersonntag-Berechnung, frei pflegbarer Sonderfeiertage
 * und monatlicher Soll-Arbeitszeit-Reduktion durch Werktags-Feiertage.
 */

import { addDays, formatLocalDate, getMonthDates, pad2, parseLocalDate, round2 } from "./utils.js";

/**
 * Berechnet den Ostersonntag (Gregorianischer Kalender) nach Meeus/Jones/Butcher.
 */
export function getEasterSunday(year) {
  const a = year % 19;
  const b = Math.floor(year / 100);
  const c = year % 100;
  const d = Math.floor(b / 4);
  const e = b % 4;
  const f = Math.floor((b + 8) / 25);
  const g = Math.floor((b - f + 1) / 3);
  const h = (19 * a + b - d - g + 15) % 30;
  const i = Math.floor(c / 4);
  const k = c % 4;
  const l = (32 + 2 * e + 2 * i - h - k) % 7;
  const m = Math.floor((a + 11 * h + 22 * l) / 451);
  const month = Math.floor((h + l - 7 * m + 114) / 31); // 3=März, 4=April
  const day = ((h + l - 7 * m + 114) % 31) + 1;
  return new Date(year, month - 1, day, 0, 0, 0, 0);
}

/**
 * Standard-Landes- & Sonderfeiertage (editier-/löschbar im Admin-Bereich).
 * `monthDay`: "MM-DD" (jährlich wiederkehrend) oder "YYYY-MM-DD" (einmalig).
 * `reducesTargetHours`: ob ein Werktags-Feiertag (Mo–Fr) die monatliche Soll-Arbeitszeit senkt.
 * `reductionWeight`: 1.0 = ganzer Tag, 0.5 = halber Tag (z. B. Heiligabend/Silvester).
 */
export const DEFAULT_CUSTOM_HOLIDAYS = [
  {
    id: "ch-josef",
    monthDay: "03-19",
    name: "Josefstag (Vorarlberg)",
    factorOverride: null,
    recurring: true,
    reducesTargetHours: true,
    reductionWeight: 1.0
  },
  {
    id: "ch-heiligabend",
    monthDay: "12-24",
    name: "Heiligabend (Sonderregelung)",
    factorOverride: null,
    recurring: true,
    reducesTargetHours: true,
    reductionWeight: 0.5
  },
  {
    id: "ch-silvester",
    monthDay: "12-31",
    name: "Silvester (Sonderregelung)",
    factorOverride: null,
    recurring: true,
    reducesTargetHours: true,
    reductionWeight: 0.5
  }
];

/**
 * Liefert alle gesetzlichen österreichischen Feiertage + aktive Sonderfeiertage für ein Jahr.
 * Rückgabe: Map<YYYY-MM-DD, { date, name, isCustom, customId, factorOverride, reducesTargetHours, reductionWeight }>
 */
export function getHolidaysForYear(year, customHolidays = []) {
  const map = new Map();
  const y = Number(year);

  const add = (
    ymd,
    name,
    isCustom = false,
    customId = null,
    factorOverride = null,
    reducesTargetHours = true,
    reductionWeight = 1.0
  ) => {
    if (map.has(ymd) && isCustom) {
      const existing = map.get(ymd);
      if (factorOverride) existing.factorOverride = Number(factorOverride);
      return;
    }
    const weight = Number.isFinite(Number(reductionWeight))
      ? Math.max(0, Math.min(1, Number(reductionWeight)))
      : 1.0;
    map.set(ymd, {
      date: ymd,
      name,
      isCustom,
      customId,
      factorOverride: factorOverride ? Number(factorOverride) : null,
      reducesTargetHours: reducesTargetHours !== false,
      reductionWeight: reducesTargetHours === false ? 0 : weight
    });
  };

  // Feste gesetzliche Feiertage Österreich (alle ganztägig soll-reduzierend)
  add(`${y}-01-01`, "Neujahr");
  add(`${y}-01-06`, "Heilige Drei Könige");
  add(`${y}-05-01`, "Staatsfeiertag");
  add(`${y}-08-15`, "Mariä Himmelfahrt");
  add(`${y}-10-26`, "Nationalfeiertag");
  add(`${y}-11-01`, "Allerheiligen");
  add(`${y}-12-08`, "Mariä Empfängnis");
  add(`${y}-12-25`, "Christtag");
  add(`${y}-12-26`, "Stefanitag");

  // Bewegliche Feiertage auf Basis Ostersonntag
  const easterYmd = formatLocalDate(getEasterSunday(y));
  add(addDays(easterYmd, 1), "Ostermontag");
  add(addDays(easterYmd, 39), "Christi Himmelfahrt");
  add(addDays(easterYmd, 50), "Pfingstmontag");
  add(addDays(easterYmd, 60), "Fronleichnam");

  // Landes- und Sonderfeiertage (konfigurierbar)
  for (const ch of customHolidays || []) {
    if (!ch || !ch.monthDay) continue;
    const raw = String(ch.monthDay).trim();
    const reduces = ch.reducesTargetHours !== false;
    const weight = ch.reductionWeight !== undefined && ch.reductionWeight !== null && ch.reductionWeight !== ""
      ? Number(ch.reductionWeight)
      : 1.0;

    if (ch.recurring !== false && raw.length === 5) {
      const [mm, dd] = raw.split("-").map(Number);
      if (mm >= 1 && mm <= 12 && dd >= 1 && dd <= 31) {
        add(`${y}-${pad2(mm)}-${pad2(dd)}`, ch.name || "Sonderfeiertag", true, ch.id, ch.factorOverride, reduces, weight);
      }
    } else if (raw.length === 10 && raw.startsWith(`${y}-`)) {
      add(raw, ch.name || "Sonderfeiertag", true, ch.id, ch.factorOverride, reduces, weight);
    }
  }

  return map;
}

const yearCache = new Map();

/**
 * Prüft ein einzelnes Datum (YYYY-MM-DD) auf Feiertagseigenschaft.
 */
export function getHolidayInfo(ymd, customHolidays = []) {
  const year = Number(String(ymd).slice(0, 4));
  if (!Number.isFinite(year)) {
    return {
      isHoliday: false,
      name: null,
      isCustom: false,
      factorOverride: null,
      reducesTargetHours: false,
      reductionWeight: 0
    };
  }
  const cacheKey = `${year}|${JSON.stringify(customHolidays || [])}`;
  if (!yearCache.has(cacheKey)) {
    if (yearCache.size > 40) yearCache.clear();
    yearCache.set(cacheKey, getHolidaysForYear(year, customHolidays));
  }
  const hit = yearCache.get(cacheKey).get(ymd);
  if (!hit) {
    return {
      isHoliday: false,
      name: null,
      isCustom: false,
      factorOverride: null,
      reducesTargetHours: false,
      reductionWeight: 0
    };
  }
  return {
    isHoliday: true,
    name: hit.name,
    isCustom: hit.isCustom,
    factorOverride: hit.factorOverride,
    reducesTargetHours: hit.reducesTargetHours,
    reductionWeight: hit.reductionWeight
  };
}

/**
 * Berechnet für einen Monat (YYYY-MM) die Anzahl der Werktage (Mo–Fr),
 * alle Werktags-Feiertage und die gesamte Feiertags-Abzugseinheit (in Arbeitstagen).
 */
export function computeMonthlyHolidayTargetSummary(ym, customHolidays = []) {
  const dates = getMonthDates(ym);
  let workdaysCount = 0;
  let holidayDayUnits = 0;
  const weekdayHolidays = [];

  for (const ymd of dates) {
    const wd = parseLocalDate(ymd).getDay();
    if (wd === 0 || wd === 6) continue;
    workdaysCount++;
    const info = getHolidayInfo(ymd, customHolidays);
    if (info.isHoliday && info.reducesTargetHours && info.reductionWeight > 0) {
      holidayDayUnits = round2(holidayDayUnits + info.reductionWeight);
      weekdayHolidays.push({
        date: ymd,
        name: info.name,
        isCustom: info.isCustom,
        reductionWeight: info.reductionWeight
      });
    }
  }

  return {
    ym,
    workdaysCount,
    weekdayHolidays,
    holidayDayUnits: round2(holidayDayUnits),
    netWorkdays: round2(Math.max(0, workdaysCount - holidayDayUnits))
  };
}

/**
 * Berechnet die effektive monatliche Soll-Arbeitszeit eines Mitarbeiters
 * unter Berücksichtigung von Anstellungsgrad (%) und Werktags-Feiertagen.
 *
 * Modi (`rules.targetHoursMode`):
 * - "calendar" (Standard): Werktage (Mo–Fr) * Tages-Soll minus Feiertags-Reduktion
 * - "fixed_minus_holidays": Stammdaten-Soll (z. B. 173h * %) minus Feiertags-Reduktion
 * - "fixed_raw": Stammdaten-Soll ohne Feiertags-Abzug
 */
export function computeEmployeeMonthlyTarget(employee, ym, rules = {}, customHolidays = []) {
  const summary = computeMonthlyHolidayTargetSummary(ym, customHolidays);
  const mode = rules.targetHoursMode || "calendar";
  const pct = Number(employee?.percent) || 100;
  const weeklyFull = Number(rules.weeklyFullTimeHours) || 40;
  const dailyFullTime = weeklyFull / 5;
  const dailyEmpHours = round2(dailyFullTime * (pct / 100));
  const storedMonthly = Number(employee?.monthlyHours) || 0;
  const manualOverride = Boolean(employee?.monthlyHoursManual);

  const holidayReductionHours =
    mode === "fixed_raw"
      ? 0
      : round2(summary.holidayDayUnits * dailyEmpHours);

  let baseHours;
  let effectiveTarget;

  if (mode === "fixed_raw") {
    baseHours = round2(storedMonthly);
    effectiveTarget = baseHours;
  } else if (mode === "fixed_minus_holidays" || manualOverride) {
    baseHours = round2(storedMonthly);
    effectiveTarget = round2(Math.max(0, baseHours - holidayReductionHours));
  } else {
    baseHours = round2(summary.workdaysCount * dailyEmpHours);
    effectiveTarget = round2(Math.max(0, baseHours - holidayReductionHours));
  }

  return {
    baseHours,
    holidayReductionHours,
    effectiveTarget,
    dailyEmpHours,
    weekdayHolidays: summary.weekdayHolidays,
    holidayDayUnits: summary.holidayDayUnits,
    workdaysCount: summary.workdaysCount,
    netWorkdays: summary.netWorkdays,
    mode
  };
}
