/**
 * js/timeslices.js
 * Minutengenaue Zeitscheiben-Engine:
 * Zerlegt jede Schicht (inkl. 24h/25h, Nacht, Rufbereitschafts-Einsatz, Soll/Ist-Korrektur)
 * an Mitternacht, Nachtfenster, Wochenend-/Feiertagsgrenzen und Überstunden-Schwelle.
 * Strikte Trennung:
 *   - KA-AZG Schutzzeit (kaAzgHours): immer 1,0x (netto nach Pause)
 *   - Wertungszeit (weightedHours): bewertet mit konfigurierbaren Faktoren (1,0 / 1,5 / 2,0)
 */

import { getHolidayInfo } from "./holidays.js";
import {
  ABSENCE_TYPES,
  formatLocalDate,
  getShiftIntervals,
  round2,
  timeToMinutes
} from "./utils.js";

function isMinuteInNightWindow(minuteOfDay, nightStartMin, nightEndMin) {
  if (nightStartMin === nightEndMin) return false;
  if (nightStartMin > nightEndMin) {
    // z. B. 22:00 – 06:00 (über Mitternacht)
    return minuteOfDay >= nightStartMin || minuteOfDay < nightEndMin;
  }
  return minuteOfDay >= nightStartMin && minuteOfDay < nightEndMin;
}

function getBreakRuleForType(rules, type) {
  const map = rules.breaksByType || {};
  const fallback = { thresholdHours: 6, breakMinutes: 0 };
  if (type === "24h" || type === "25h") return map[type] || fallback;
  if (type === "nacht") return map.nacht || map.normal || { thresholdHours: 6, breakMinutes: 30 };
  if (type === "rufbereitschaft") return map.rufbereitschaft || { thresholdHours: 6, breakMinutes: 30 };
  return map.normal || { thresholdHours: 6, breakMinutes: 30 };
}

function getFactors(rules) {
  const f = rules.factors || {};
  const legacySpecial = Number(rules.factorSpecial) || 1.5;
  return {
    normal: Number(f.normal) || 1.0,
    night: Number(f.night) || legacySpecial,
    weekend: Number(f.weekend) || legacySpecial,
    holiday: Number(f.holiday) || 2.0,
    overtime: Number(f.overtime) || 1.5
  };
}

/**
 * Wertet eine Liste lokaler [startMs, endMs]-Arbeitsintervalle minutengenau aus.
 */
function evaluateIntervals(intervals, type, rules, customHolidays) {
  const factors = getFactors(rules);
  const nightStartMin = timeToMinutes(rules.nightStart || "22:00");
  const nightEndMin = timeToMinutes(rules.nightEnd || "06:00");
  const overtimeThresholdMin =
    type === "24h" || type === "25h" || type === "rufbereitschaft"
      ? Infinity
      : Math.max(0, Number(rules.overtimeThresholdHours || 0)) * 60 || Infinity;

  let grossMinutes = 0;
  let nightMinutes = 0;
  let weekendMinutes = 0;
  let holidayMinutes = 0;
  let overtimeMinutes = 0;

  // Aggregiert nach Faktor-Label für transparente Anzeige
  const buckets = new Map();
  const addBucket = (key, label, factor, minutes = 1) => {
    const existing = buckets.get(key);
    if (existing) {
      existing.minutes += minutes;
    } else {
      buckets.set(key, { key, label, factor, minutes });
    }
  };

  let workedMinutesSoFar = 0;

  for (const iv of intervals) {
    const startMinEpoch = Math.floor(iv.startMs / 60000);
    const endMinEpoch = Math.floor(iv.endMs / 60000);
    if (endMinEpoch <= startMinEpoch) continue;

    // Cache für Datumsinfos innerhalb desselben Tages
    let cachedDayKey = -1;
    let cachedYmd = "";
    let cachedIsWeekend = false;
    let cachedHoliday = null;

    for (let mEpoch = startMinEpoch; mEpoch < endMinEpoch; mEpoch++) {
      const dt = new Date(mEpoch * 60000);
      const dayKey = dt.getFullYear() * 10000 + (dt.getMonth() + 1) * 100 + dt.getDate();
      if (dayKey !== cachedDayKey) {
        cachedDayKey = dayKey;
        cachedYmd = formatLocalDate(dt);
        const wd = dt.getDay();
        cachedIsWeekend = wd === 0 || wd === 6;
        cachedHoliday = getHolidayInfo(cachedYmd, customHolidays);
      }

      const minuteOfDay = dt.getHours() * 60 + dt.getMinutes();
      const isNight = isMinuteInNightWindow(minuteOfDay, nightStartMin, nightEndMin);
      const isWeekend = cachedIsWeekend;
      const isHoliday = cachedHoliday.isHoliday;
      const isOvertime = workedMinutesSoFar >= overtimeThresholdMin;

      if (isNight) nightMinutes++;
      if (isWeekend) weekendMinutes++;
      if (isHoliday) holidayMinutes++;
      if (isOvertime) overtimeMinutes++;

      // Höchster zutreffender Faktor gewinnt (keine doppelte Multiplikation)
      const candidates = [{ key: "normal", label: "Normalzeit", factor: factors.normal }];
      if (isNight) candidates.push({ key: "night", label: "Nachtzeit", factor: factors.night });
      if (isWeekend) candidates.push({ key: "weekend", label: "Wochenende", factor: factors.weekend });
      if (isHoliday) {
        const hFactor = cachedHoliday.factorOverride || factors.holiday;
        candidates.push({
          key: `holiday-${hFactor}`,
          label: `Feiertag (${cachedHoliday.name})`,
          factor: hFactor
        });
      }
      if (isOvertime) candidates.push({ key: "overtime", label: "Überstunden-Schwelle", factor: factors.overtime });

      let best = candidates[0];
      for (let i = 1; i < candidates.length; i++) {
        if (candidates[i].factor > best.factor) best = candidates[i];
      }

      addBucket(best.key, best.label, best.factor, 1);
      grossMinutes++;
      workedMinutesSoFar++;
    }
  }

  // Konfigurierter Pausenabzug je Schichttyp
  const breakRule = getBreakRuleForType(rules, type);
  let breakMinutes = 0;
  if (
    grossMinutes > 0 &&
    Number(breakRule.breakMinutes) > 0 &&
    grossMinutes > Number(breakRule.thresholdHours || 0) * 60
  ) {
    breakMinutes = Math.min(grossMinutes, Math.round(Number(breakRule.breakMinutes)));
  }

  // Pause bevorzugt aus Normalzeit (1,0x) abziehen, Rest proportional vom niedrigsten Faktor aufwärts
  const sliceList = Array.from(buckets.values()).sort((a, b) => a.factor - b.factor);
  let remainingBreak = breakMinutes;
  for (const sl of sliceList) {
    if (remainingBreak <= 0) break;
    const deduct = Math.min(sl.minutes, remainingBreak);
    sl.minutes -= deduct;
    remainingBreak -= deduct;
  }

  const finalSlices = sliceList
    .filter(sl => sl.minutes > 0)
    .map(sl => ({
      key: sl.key,
      label: sl.label,
      minutes: sl.minutes,
      hours: round2(sl.minutes / 60),
      factor: sl.factor,
      weightedHours: round2((sl.minutes / 60) * sl.factor)
    }));

  const netMinutes = Math.max(0, grossMinutes - breakMinutes);
  const weightedMinutes = finalSlices.reduce((sum, s) => sum + s.minutes * s.factor, 0);

  return {
    kaAzgHours: round2(netMinutes / 60),
    weightedHours: round2(weightedMinutes / 60),
    grossHours: round2(grossMinutes / 60),
    breakHours: round2(breakMinutes / 60),
    nightHours: round2(nightMinutes / 60),
    weekendHours: round2(weekendMinutes / 60),
    holidayHours: round2(holidayMinutes / 60),
    overtimeHours: round2(overtimeMinutes / 60),
    slices: finalSlices
  };
}

const valuationCache = new Map();

/**
 * Hauptfunktion für Stunden- & Zeitscheibenbewertung einer Schicht.
 * Gecacht nach Inhalt/Regeln, damit große Monats- & Auto-Planungs-Läufe blitzschnell bleiben.
 */
export function calculateShiftValuation(shift, rules, customHolidays = [], employee = null) {
  const isAbsence = ABSENCE_TYPES.includes(shift.type);
  if (isAbsence) {
    const pct = employee ? Number(employee.percent) || 100 : 100;
    const defaultZa = round2(8 * (pct / 100));
    const zaDeductHours =
      shift.type === "za"
        ? Number.isFinite(Number(shift.zaHours)) && Number(shift.zaHours) > 0
          ? round2(Number(shift.zaHours))
          : defaultZa
        : 0;

    return {
      kaAzgHours: 0,
      weightedHours: 0,
      grossHours: 0,
      breakHours: 0,
      standbyHours: 0,
      nightHours: 0,
      weekendHours: 0,
      holidayHours: 0,
      overtimeHours: 0,
      zaDeductHours,
      slices: [],
      isModified: false,
      isCancelled: false,
      planned: { kaAzgHours: 0, weightedHours: 0 }
    };
  }

  const rKey = `${rules.nightStart || ""}|${rules.nightEnd || ""}|${rules.overtimeThresholdHours ?? ""}|${JSON.stringify(rules.factors || rules.factorSpecial || "")}|${JSON.stringify(rules.breaksByType || {})}`;
  const cKey = `${shift.date}|${shift.type}|${shift.start}|${shift.end}|${shift.actual ? JSON.stringify(shift.actual) : ""}|${shift.activations?.length ? JSON.stringify(shift.activations) : ""}|${rKey}|${customHolidays?.length ? JSON.stringify(customHolidays) : ""}`;
  if (valuationCache.has(cKey)) {
    return valuationCache.get(cKey);
  }

  const ivInfo = getShiftIntervals(shift);
  const effective = evaluateIntervals(ivInfo.workIntervals, shift.type, rules, customHolidays);
  const planned = ivInfo.isStandby
    ? { kaAzgHours: 0, weightedHours: 0 }
    : evaluateIntervals(ivInfo.plannedWorkIntervals, shift.type, rules, customHolidays);

  const standbyMinutes = (ivInfo.standbyIntervals || []).reduce(
    (sum, iv) => sum + Math.max(0, Math.round((iv.endMs - iv.startMs) / 60000)),
    0
  );

  const result = {
    ...effective,
    standbyHours: round2(standbyMinutes / 60),
    zaDeductHours: 0,
    isModified: ivInfo.isModified,
    isCancelled: ivInfo.isCancelled,
    planned: {
      kaAzgHours: planned.kaAzgHours,
      weightedHours: planned.weightedHours
    }
  };
  if (valuationCache.size > 2000) valuationCache.clear();
  valuationCache.set(cKey, result);
  return result;
}
