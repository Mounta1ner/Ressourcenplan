/**
 * js/ka-azg.js
 * Vollständige spitalübergreifende KA-AZG-, Konflikt-, Ziel-Belegungs-,
 * Einspring-Finder-, Schichttausch- und Fairness-Engine.
 */

import { computeEmployeeMonthlyTarget, getHolidayInfo } from "./holidays.js";
import { calculateShiftValuation } from "./timeslices.js";
import {
  ABSENCE_TYPES,
  EXTENDED_TYPES,
  addDays,
  formatDateDE,
  formatHours,
  getMonthDates,
  getMonthWeeks,
  getShiftIntervals,
  getWeekLabel,
  getWeekRange,
  getWeekendKey,
  intervalsOverlap,
  makeLocalDateTime,
  parseLocalDate,
  round2
} from "./utils.js";

function getHospitalName(state, id) {
  return state.hospitals.find(h => h.id === id)?.name || "Unbekannt";
}

function getEmployeeById(state, id) {
  return state.employees.find(e => e.id === id) || null;
}

function hasSkill(employee, skill) {
  if (!skill) return true;
  const list = Array.isArray(employee?.skills) ? employee.skills : [];
  const norm = skill.trim().toLowerCase();
  return list.some(s => String(s).trim().toLowerCase() === norm);
}

/**
 * Erstellt die genauen [startMs, endMs] Intervalle eines Zeitfensters (Slot) an einem Datum.
 */
export function getSlotInterval(dateStr, slot) {
  const startDate = makeLocalDateTime(dateStr, slot.start || "07:30");
  const startMs = startDate.getTime();
  let endDate = makeLocalDateTime(dateStr, slot.end || "16:00");
  if (endDate.getTime() <= startMs) {
    endDate = makeLocalDateTime(addDays(dateStr, 1), slot.end || "16:00");
  }
  return { startMs, endMs: endDate.getTime() };
}

/**
 * Prüft ob eine Schicht (physisch) ein bestimmtes Zeitfenster abdeckt.
 */
export function shiftMatchesSlot(shift, slot, employee, dateStr) {
  if (!shift || !slot || !employee) return false;
  if (shift.hospitalId !== slot.hospitalId) return false;
  if (ABSENCE_TYPES.includes(shift.type)) return false;

  const ivInfo = getShiftIntervals(shift);
  if (ivInfo.isCancelled) return false;

  // Stellentyp prüfen
  if (slot.jobType && employee.jobType.trim().toLowerCase() !== slot.jobType.trim().toLowerCase()) {
    return false;
  }

  // Rufbereitschaft-Slots matchen nur Rufbereitschafts-Dienste und umgekehrt
  const slotIsStandby = Boolean(slot.isStandby || slot.shiftType === "rufbereitschaft");
  if (slotIsStandby && shift.type !== "rufbereitschaft") return false;
  if (!slotIsStandby && shift.type === "rufbereitschaft") return false;

  // Pflicht-Skill prüfen (falls im Slot gefordert)
  if (slot.requiredSkill && !hasSkill(employee, slot.requiredSkill)) {
    return false;
  }

  const slotIv = getSlotInterval(dateStr, slot);
  const shiftIvs = slotIsStandby ? ivInfo.standbyIntervals : ivInfo.workIntervals;
  return shiftIvs.some(iv => intervalsOverlap(iv, slotIv));
}

function shiftOverlapRatioForSlot(shift, slot, dateStr) {
  const slotIv = getSlotInterval(dateStr, slot);
  const slotDur = Math.max(1, slotIv.endMs - slotIv.startMs);
  const ivInfo = getShiftIntervals(shift);
  if (ivInfo.isCancelled) return 0;
  const slotIsStandby = Boolean(slot.isStandby || slot.shiftType === "rufbereitschaft");
  const shiftIvs = slotIsStandby ? ivInfo.standbyIntervals : ivInfo.workIntervals;
  let overlapMs = 0;
  for (const iv of shiftIvs) {
    const start = Math.max(iv.startMs, slotIv.startMs);
    const end = Math.min(iv.endMs, slotIv.endMs);
    if (end > start) overlapMs += end - start;
  }
  if (overlapMs <= 0) return 0;
  const raw = Math.min(1, overlapMs / slotDur);
  // Auf 0,25 runden (eine volle Schicht zählt immer 1,0, halbe Schicht 0,5)
  return Math.min(1, Math.round(raw * 4) / 4);
}

/**
 * Berechnet für ein Spital und Datum die exakte Ziel-Belegung pro Zeitfenster.
 * Unterstützt optionale Kommazahlen im Soll (z. B. 0,5 oder 1,5).
 * Rückgabe: Array von { slot, actual, target, diff, status: "under"|"exact"|"over", matchedShiftIds }
 */
export function computeSlotCoverage(state, hospitalId, dateStr, extraCandidate = null, ignoreShiftIds = []) {
  const wd = parseLocalDate(dateStr).getDay();
  const isHoliday = getHolidayInfo(dateStr, state.customHolidays || []).isHoliday;
  const daySlots = (state.slots || []).filter(sl => {
    if (sl.hospitalId !== hospitalId || Number(sl.weekday) !== wd) return false;
    if (isHoliday && sl.skipOnHolidays) return false;
    return true;
  });
  const ignoreSet = new Set(ignoreShiftIds);
  const useTimeRatio = (state.rules?.fractionalCoverageMode || "time_ratio") !== "headcount";

  // Auch Vortagesschichten berücksichtigen (z. B. 24h-/Nachtdienste, die in diesen Tag ragen)
  const prevDate = addDays(dateStr, -1);
  const relevantShifts = (state.shifts || []).filter(
    s => !ignoreSet.has(s.id) && s.hospitalId === hospitalId && (s.date === dateStr || s.date === prevDate)
  );
  if (extraCandidate && extraCandidate.hospitalId === hospitalId) {
    relevantShifts.push(extraCandidate);
  }

  return daySlots.map(slot => {
    const matchedShiftIds = [];
    let actualSum = 0;
    for (const shift of relevantShifts) {
      const emp = getEmployeeById(state, shift.employeeId);
      if (shiftMatchesSlot(shift, slot, emp, dateStr)) {
        matchedShiftIds.push(shift.id || "__candidate__");
        actualSum += useTimeRatio ? shiftOverlapRatioForSlot(shift, slot, dateStr) : 1;
      }
    }
    const target = round2(Math.max(0, Number(slot.target) || 0));
    const actual = round2(actualSum);
    const diff = round2(actual - target);
    let status = "exact";
    if (diff < -0.001) status = "under";
    else if (diff > 0.001) status = "over";
    return { slot, actual, target, diff, status, matchedShiftIds };
  });
}

/**
 * Berechnet alle zusammenhängenden Arbeitsblöcke eines Mitarbeiters aus einer Schichtliste.
 */
function buildEmployeeWorkBlocks(shifts) {
  const blocks = [];
  for (const s of shifts) {
    const ivInfo = getShiftIntervals(s);
    if (ivInfo.isCancelled || ivInfo.isAbsence) continue;
    for (const iv of ivInfo.workIntervals) {
      if (iv.endMs > iv.startMs) {
        blocks.push({
          shiftId: s.id,
          date: s.date,
          hospitalId: s.hospitalId,
          type: s.type,
          isExtended: EXTENDED_TYPES.includes(s.type),
          startMs: iv.startMs,
          endMs: iv.endMs
        });
      }
    }
  }
  blocks.sort((a, b) => a.startMs - b.startMs || a.endMs - b.endMs);
  return blocks;
}

/**
 * Berechnet die längste ununterbrochene arbeitsfreie Ruhezeit innerhalb einer Durchrechnungswoche.
 */
function computeMaxWeeklyRestHours(blocks, weekRange) {
  const relevant = [];
  for (const b of blocks) {
    if (b.endMs > weekRange.startMs && b.startMs < weekRange.endMs) {
      relevant.push({
        startMs: Math.max(b.startMs, weekRange.startMs),
        endMs: Math.min(b.endMs, weekRange.endMs)
      });
    }
  }
  if (relevant.length === 0) return 168;

  relevant.sort((a, b) => a.startMs - b.startMs);
  // Überlappende Blöcke verschmelzen
  const merged = [relevant[0]];
  for (let i = 1; i < relevant.length; i++) {
    const last = merged[merged.length - 1];
    if (relevant[i].startMs <= last.endMs) {
      last.endMs = Math.max(last.endMs, relevant[i].endMs);
    } else {
      merged.push(relevant[i]);
    }
  }

  let maxGapMs = merged[0].startMs - weekRange.startMs;
  for (let i = 1; i < merged.length; i++) {
    const gap = merged[i].startMs - merged[i - 1].endMs;
    if (gap > maxGapMs) maxGapMs = gap;
  }
  const trailingGap = weekRange.endMs - merged[merged.length - 1].endMs;
  if (trailingGap > maxGapMs) maxGapMs = trailingGap;

  return round2(maxGapMs / 3600000);
}

/**
 * Summiert die KA-AZG-Schutzstunden (1,0x) eines Mitarbeiters innerhalb eines Datumsbereichs [startYmd, endYmd].
 */
function sumKaAzgHoursInRange(shifts, startYmd, endYmd, rules, customHolidays, employee) {
  let total = 0;
  let hasExtended = false;
  for (const s of shifts) {
    if (s.date >= startYmd && s.date <= endYmd) {
      const val = calculateShiftValuation(s, rules, customHolidays, employee);
      total += val.kaAzgHours;
      if (EXTENDED_TYPES.includes(s.type) && !val.isCancelled) hasExtended = true;
    }
  }
  return { hours: round2(total), hasExtended };
}

/**
 * Zählt die maximale Kette aufeinanderfolgender Wochenenden mit Arbeitsdienst um ein Referenzdatum.
 */
function countConsecutiveWeekends(allEmpShifts, refDateStr) {
  const workedWeekends = new Set();
  for (const s of allEmpShifts) {
    if (ABSENCE_TYPES.includes(s.type)) continue;
    const iv = getShiftIntervals(s);
    if (iv.isCancelled) continue;
    if (s.type === "rufbereitschaft" && iv.workIntervals.length === 0) continue;
    const wkKey = getWeekendKey(s.date);
    if (wkKey) workedWeekends.add(wkKey);
    // Auch Freitagabend-Nacht / 24h-Dienst, der in Samstag reicht
    if (s.type === "24h" || s.type === "25h" || s.type === "nacht") {
      const nextWkKey = getWeekendKey(addDays(s.date, 1));
      if (nextWkKey) workedWeekends.add(nextWkKey);
    }
  }

  const refWk = getWeekendKey(refDateStr);
  if (!refWk || !workedWeekends.has(refWk)) return 0;

  let count = 1;
  let back = addDays(refWk, -7);
  while (workedWeekends.has(back)) {
    count++;
    back = addDays(back, -7);
  }
  let fwd = addDays(refWk, 7);
  while (workedWeekends.has(fwd)) {
    count++;
    fwd = addDays(fwd, 7);
  }
  return count;
}

/**
 * Haupt-Validierungsfunktion für einen einzelnen Dienst (oder Kandidaten).
 * Gibt { hardErrors: [{code, message}], softWarnings: [{code, message}], metrics } zurück.
 */
export function evaluateShiftPlacement(state, candidateShift, options = {}) {
  const { ignoreShiftIds = [] } = options;
  const ignoreSet = new Set(ignoreShiftIds);
  if (candidateShift.id) ignoreSet.add(candidateShift.id);

  const rules = state.rules || {};
  const customHolidays = state.customHolidays || [];
  const employee = getEmployeeById(state, candidateShift.employeeId);
  const hardErrors = [];
  const softWarnings = [];

  if (!employee) {
    return {
      hardErrors: [{ code: "NO_EMP", message: "Mitarbeiter nicht gefunden." }],
      softWarnings: [],
      metrics: {}
    };
  }

  const isAbsence = ABSENCE_TYPES.includes(candidateShift.type);
  const candIv = getShiftIntervals(candidateShift);

  // Andere Schichten derselben Person (spitalübergreifend!)
  const otherShifts = (state.shifts || []).filter(
    s => s.employeeId === employee.id && !ignoreSet.has(s.id)
  );
  const combinedShifts = [...otherShifts, candidateShift];

  // --- 1. Abwesenheitskonflikte & Tages-Doppelbelegung ---
  for (const s of otherShifts) {
    if (s.date !== candidateShift.date) continue;
    if (isAbsence && ABSENCE_TYPES.includes(s.type)) {
      hardErrors.push({
        code: "DUP_ABSENCE",
        message: `Am ${formatDateDE(s.date)} ist bereits eine Abwesenheit (${s.type.toUpperCase()}) eingetragen.`
      });
    } else if (!isAbsence && ABSENCE_TYPES.includes(s.type)) {
      hardErrors.push({
        code: "ABSENCE_CONFLICT",
        message: `Mitarbeiter ist am ${formatDateDE(s.date)} abwesend (${s.type.toUpperCase()}).`
      });
    } else if (isAbsence && !ABSENCE_TYPES.includes(s.type)) {
      const sIv = getShiftIntervals(s);
      if (!sIv.isCancelled) {
        hardErrors.push({
          code: "ABSENCE_ON_SHIFT",
          message: `Konflikt mit bereits eingetragenem Dienst am ${formatDateDE(s.date)} im ${getHospitalName(state, s.hospitalId)}.`
        });
      }
    }
  }

  if (isAbsence || candIv.isCancelled) {
    return { hardErrors, softWarnings, metrics: {} };
  }

  // --- 2. Zeitüberlappung (Doppelbelegung spitalübergreifend) ---
  const otherBlocks = buildEmployeeWorkBlocks(otherShifts);
  const candBlocks = buildEmployeeWorkBlocks([candidateShift]);

  // Bei Rufbereitschaft ohne Inanspruchnahme prüfen wir Bereitschaftsfenster-Überlappungen als Warnung/Konflikt
  if (candidateShift.type === "rufbereitschaft") {
    for (const s of otherShifts) {
      if (ABSENCE_TYPES.includes(s.type)) continue;
      const sIv = getShiftIntervals(s);
      if (sIv.isCancelled) continue;
      if (s.type === "rufbereitschaft") {
        const overlaps = candIv.standbyIntervals.some(a =>
          sIv.standbyIntervals.some(b => intervalsOverlap(a, b))
        );
        if (overlaps) {
          hardErrors.push({
            code: "OVERLAP_STANDBY",
            message: `Rufbereitschaft überlappt mit weiterer Rufbereitschaft am ${formatDateDE(s.date)} (${getHospitalName(state, s.hospitalId)}).`
          });
        }
      } else if (candBlocks.length === 0) {
        // Wenn RB parallel zu aktivem Dienst im selben Zeitraum liegt -> Soft Warning
        const overlaps = candIv.standbyIntervals.some(a =>
          sIv.workIntervals.some(b => intervalsOverlap(a, b))
        );
        if (overlaps) {
          softWarnings.push({
            code: "STANDBY_WITH_SHIFT",
            message: `Rufbereitschaft überschneidet sich zeitlich mit aktivem Dienst am ${formatDateDE(s.date)} (${getHospitalName(state, s.hospitalId)}).`
          });
        }
      }
    }
  }

  const seenOverlapShift = new Set();
  for (const cb of candBlocks) {
    for (const ob of otherBlocks) {
      if (intervalsOverlap(cb, ob) && !seenOverlapShift.has(ob.shiftId)) {
        seenOverlapShift.add(ob.shiftId);
        hardErrors.push({
          code: "DOUBLE_BOOKING",
          message: `Doppelbelegung: Zeitüberlappung mit Dienst am ${formatDateDE(ob.date)} im ${getHospitalName(state, ob.hospitalId)} (${ob.type}).`
        });
      }
    }
  }

  // --- 3. Tägliche Mindestruhezeit (11h) & erweiterte Ruhezeit nach 24h/25h (24h/35h) ---
  const dailyRestH = Number(rules.dailyRestHours) || 11;
  const post24RestH = Number(rules.post24hRestHours) || 24;

  const allBlocks = buildEmployeeWorkBlocks(combinedShifts);
  const candBlockIds = new Set(candBlocks.map(b => `${b.startMs}-${b.endMs}`));

  for (let i = 0; i < allBlocks.length - 1; i++) {
    const prev = allBlocks[i];
    const next = allBlocks[i + 1];
    const involvesCand =
      candBlockIds.has(`${prev.startMs}-${prev.endMs}`) ||
      candBlockIds.has(`${next.startMs}-${next.endMs}`);
    if (!involvesCand) continue;
    if (intervalsOverlap(prev, next)) continue;

    const gapHours = round2((next.startMs - prev.endMs) / 3600000);
    if (prev.isExtended && gapHours < post24RestH) {
      hardErrors.push({
        code: "POST_24H_REST",
        message: `KA-AZG-Verstoß: Nur ${formatHours(gapHours)} Ruhezeit nach ${prev.type}-Dienst vom ${formatDateDE(prev.date)} (erforderlich: mind. ${formatHours(post24RestH)}).`
      });
    } else if (gapHours < dailyRestH) {
      hardErrors.push({
        code: "DAILY_REST",
        message: `KA-AZG-Verstoß: Nur ${formatHours(gapHours)} tägliche Ruhezeit zwischen ${formatDateDE(prev.date)} (${prev.type}) und ${formatDateDE(next.date)} (${next.type}) – mind. ${formatHours(dailyRestH)} erforderlich.`
      });
    }
  }

  // --- 4. Wöchentliche ununterbrochene Ruhezeit (36h) & Einzelwochen-Maximum (60h / 72h) ---
  const weekRange = getWeekRange(candidateShift.date, rules.weekStartDay ?? 1);
  const weeklyRestReq = Number(rules.weeklyRestHours) || 36;
  const weeklyRestActual = computeMaxWeeklyRestHours(allBlocks, weekRange);

  if (candBlocks.length > 0 && weeklyRestActual < weeklyRestReq) {
    hardErrors.push({
      code: "WEEKLY_REST",
      message: `KA-AZG-Verstoß: Ununterbrochene Wochenruhezeit in Woche ${getWeekLabel(weekRange)} beträgt nur ${formatHours(weeklyRestActual)} (mind. ${formatHours(weeklyRestReq)}).`
    });
  }

  const weekSum = sumKaAzgHoursInRange(combinedShifts, weekRange.startYmd, weekRange.endYmd, rules, customHolidays, employee);
  const singleLimitReg = Number(rules.singleMaxWeekHoursRegular) || 60;
  const singleLimitExt = Number(rules.singleMaxWeekHoursExtended || rules.singleMaxWeekHours) || 72;
  const singleLimit = weekSum.hasExtended ? singleLimitExt : singleLimitReg;

  if (candBlocks.length > 0 && weekSum.hours > singleLimit) {
    hardErrors.push({
      code: "WEEKLY_MAX",
      message: `KA-AZG-Verstoß: Einzelwoche ${getWeekLabel(weekRange)} hat ${formatHours(weekSum.hours)} KA-AZG (Limit: ${formatHours(singleLimit)}${weekSum.hasExtended ? " inkl. verlängertem Dienst" : " regulär"}).`
    });
  }

  // --- 5. Durchschnitt im Durchrechnungszeitraum (48h / Opt-Out) ---
  const calcWeeks = Math.max(1, Number(rules.calcPeriodWeeks) || 17);
  const periodStartYmd = addDays(weekRange.startYmd, -7 * (calcWeeks - 1));
  const periodSum = sumKaAzgHoursInRange(combinedShifts, periodStartYmd, weekRange.endYmd, rules, customHolidays, employee);
  const avgWeekHours = round2(periodSum.hours / calcWeeks);
  const avgLimit = employee.optOut
    ? Number(rules.optOutMaxWeekHours) || 55
    : Number(rules.avgMaxWeekHours) || 48;

  if (candBlocks.length > 0 && avgWeekHours > avgLimit) {
    hardErrors.push({
      code: "AVG_MAX",
      message: `KA-AZG-Verstoß: Ø ${formatHours(avgWeekHours)}/Woche im ${calcWeeks}-Wochen-Durchrechnungszeitraum (Limit: ${formatHours(avgLimit)}${employee.optOut ? " Opt-Out" : ""}).`
    });
  }

  // --- 6. Pflicht-Qualifikation (Skill) ---
  if (candidateShift.requiredSkill && !hasSkill(employee, candidateShift.requiredSkill)) {
    hardErrors.push({
      code: "MISSING_SKILL",
      message: `Fehlende Pflicht-Qualifikation: "${candidateShift.requiredSkill}" ist bei ${employee.name} nicht hinterlegt.`
    });
  }

  // Prüfe zusätzlich, ob an diesem Tag im Einsatzspital ein Skill-Zeitfenster existiert, das ohne Skill gewählt wurde
  const slotCovBefore = computeSlotCoverage(state, candidateShift.hospitalId, candidateShift.date, null, Array.from(ignoreSet));
  for (const cov of slotCovBefore) {
    const sl = cov.slot;
    const sameJob = employee.jobType.trim().toLowerCase() === String(sl.jobType || "").trim().toLowerCase();
    const slotIsStandby = Boolean(sl.isStandby || sl.shiftType === "rufbereitschaft");
    const typeMatches = slotIsStandby ? candidateShift.type === "rufbereitschaft" : candidateShift.type !== "rufbereitschaft";
    if (!sameJob || !typeMatches || !sl.requiredSkill) continue;
    const overlapsSlot = (slotIsStandby ? candIv.standbyIntervals : candIv.workIntervals).some(iv =>
      intervalsOverlap(iv, getSlotInterval(candidateShift.date, sl))
    );
    if (overlapsSlot && !hasSkill(employee, sl.requiredSkill)) {
      hardErrors.push({
        code: "SLOT_MISSING_SKILL",
        message: `Zeitfenster "${sl.name}" verlangt Pflicht-Qualifikation "${sl.requiredSkill}" (fehlt bei ${employee.name}).`
      });
    }
  }

  // --- 7. Soft Warnings (Gelb) ---
  // 7a. Mitarbeiterwunsch
  const wishes = (state.wishes || []).filter(
    w => w.employeeId === employee.id && w.date === candidateShift.date
  );
  for (const w of wishes) {
    if (w.type === "wunsch_frei") {
      softWarnings.push({
        code: "WISH_FREE",
        message: `Mitarbeiterwunsch verletzt: ${employee.short} hat "Wunsch-Frei" am ${formatDateDE(w.date)}${w.note ? ` (${w.note})` : ""}.`
      });
    }
  }

  // 7b. Zu viele Wochenenden in Folge
  const maxWeekends = Math.max(1, Number(rules.maxConsecutiveWeekends) || 2);
  const consecWe = countConsecutiveWeekends(combinedShifts, candidateShift.date);
  if (consecWe > maxWeekends) {
    softWarnings.push({
      code: "CONSEC_WEEKENDS",
      message: `${consecWe} Wochenenden in Folge verplant (Empfehlung: max. ${maxWeekends}).`
    });
  }

  // 7c. Überbesetzung im Zeitfenster
  const slotCovAfter = computeSlotCoverage(state, candidateShift.hospitalId, candidateShift.date, candidateShift, Array.from(ignoreSet));
  for (const cov of slotCovAfter) {
    if (cov.matchedShiftIds.includes(candidateShift.id || "__candidate__") && cov.status === "over") {
      softWarnings.push({
        code: "SLOT_OVER",
        message: `Ziel-Belegung überschritten: "${cov.slot.name}" ist mit ${cov.actual}/${cov.target} (+${cov.diff}) überbesetzt.`
      });
    }
  }

  // --- 7d. Monats-Soll > 110% (mit Feiertags-Reduktion!) ---
  const ym = candidateShift.date.slice(0, 7);
  const monthDates = getMonthDates(ym);
  const targetInfo = computeEmployeeMonthlyTarget(employee, ym, rules, customHolidays);
  const monthSum = combinedShifts
    .filter(s => s.date >= monthDates[0] && s.date <= monthDates[monthDates.length - 1])
    .reduce((acc, s) => acc + calculateShiftValuation(s, rules, customHolidays, employee).weightedHours, 0);
  if (targetInfo.effectiveTarget > 0 && monthSum > targetInfo.effectiveTarget * 1.1) {
    softWarnings.push({
      code: "MONTH_OVERLOAD",
      message: `Wertungszeit im Monat liegt bei ${formatHours(monthSum)} (>110 % vom effektiven Soll ${formatHours(targetInfo.effectiveTarget)}).`
    });
  }

  return {
    hardErrors,
    softWarnings,
    metrics: {
      weekHours: weekSum.hours,
      weekLimit: singleLimit,
      weeklyRestHours: weeklyRestActual,
      avgWeekHours,
      avgLimit,
      calcWeeks,
      consecutiveWeekends: consecWe,
      monthWeightedHours: round2(monthSum)
    }
  };
}

/**
 * Bewertet alle Schichten eines Monats (plus überlappende Randtage) und liefert Map<shiftId, evaluation>.
 */
export function evaluateScheduleConflicts(state, ym) {
  const map = new Map();
  const dates = getMonthDates(ym);
  const start = addDays(dates[0], -1);
  const end = addDays(dates[dates.length - 1], 1);
  const relevant = (state.shifts || []).filter(s => s.date >= start && s.date <= end);

  for (const s of relevant) {
    map.set(s.id, evaluateShiftPlacement(state, s));
  }
  return map;
}

/**
 * Einspring-Finder: Prüft alle aktiven Mitarbeiter spitalübergreifend für einen benötigten Dienst.
 */
export function findReplacements(state, req) {
  const {
    date,
    hospitalId,
    type = "normal",
    start = "07:30",
    end = "16:00",
    jobType = "",
    requiredSkill = "",
    excludeEmployeeId = null,
    ignoreShiftIds = []
  } = req;

  const ym = String(date).slice(0, 7);
  const results = [];

  for (const emp of state.employees || []) {
    if (emp.archived) continue;
    if (excludeEmployeeId && emp.id === excludeEmployeeId) continue;

    const jobOk = !jobType || emp.jobType.trim().toLowerCase() === jobType.trim().toLowerCase();
    const skillOk = !requiredSkill || hasSkill(emp, requiredSkill);

    const candidate = {
      id: "__replacement_probe__",
      date,
      employeeId: emp.id,
      hospitalId,
      type,
      start,
      end,
      requiredSkill: requiredSkill || undefined
    };

    const ev = evaluateShiftPlacement(state, candidate, { ignoreShiftIds });
    if (!jobOk) {
      ev.hardErrors.unshift({
        code: "JOB_MISMATCH",
        message: `Stellentyp passt nicht (${emp.jobType}, benötigt: ${jobType}).`
      });
    }
    if (!skillOk && !ev.hardErrors.some(e => e.code === "MISSING_SKILL")) {
      ev.hardErrors.unshift({
        code: "MISSING_SKILL",
        message: `Pflicht-Skill "${requiredSkill}" fehlt.`
      });
    }

    const rep = computeEmployeeMonthlyReport(state, emp.id, ym);
    const isLoan = emp.stammhausId !== hospitalId;
    const isSpringer = Array.isArray(emp.springerHospitalIds) && emp.springerHospitalIds.includes(hospitalId);
    const eligible = ev.hardErrors.length === 0;
    const utilizationPct = rep.effectiveTargetHours > 0 ? Math.round((rep.weightedHours / rep.effectiveTargetHours) * 100) : 0;

    results.push({
      employee: emp,
      hospitalName: getHospitalName(state, emp.stammhausId),
      isLoan,
      isSpringer,
      eligible,
      hardErrors: ev.hardErrors,
      softWarnings: ev.softWarnings,
      monthWeightedHours: rep.weightedHours,
      monthKaAzgHours: rep.kaAzgHours,
      utilizationPct,
      weekHours: ev.metrics.weekHours || 0
    });
  }

  // Sortierung: geeignet zuerst, dann Stammhaus vor Verleih, bei Verleih Springer zuerst, dann weniger Warnungen, dann geringere Auslastung
  results.sort((a, b) => {
    if (a.eligible !== b.eligible) return a.eligible ? -1 : 1;
    if (a.isLoan !== b.isLoan) return a.isLoan ? 1 : -1;
    if (a.isLoan && a.isSpringer !== b.isSpringer) return a.isSpringer ? -1 : 1;
    if (a.softWarnings.length !== b.softWarnings.length) return a.softWarnings.length - b.softWarnings.length;
    return a.utilizationPct - b.utilizationPct;
  });

  return results;
}

/**
 * Schichttausch-Prüfer: Simuliert den Tausch der Mitarbeiter zwischen zwei Schichten.
 */
export function evaluateShiftSwap(state, shiftAId, shiftBId) {
  const shiftA = (state.shifts || []).find(s => s.id === shiftAId);
  const shiftB = (state.shifts || []).find(s => s.id === shiftBId);
  if (!shiftA || !shiftB) {
    return { valid: false, error: "Beide Schichten müssen ausgewählt sein." };
  }
  if (shiftA.id === shiftB.id) {
    return { valid: false, error: "Bitte zwei unterschiedliche Schichten auswählen." };
  }
  if (shiftA.employeeId === shiftB.employeeId) {
    return { valid: false, error: "Beide Schichten gehören bereits demselben Mitarbeiter." };
  }

  const empA = getEmployeeById(state, shiftA.employeeId);
  const empB = getEmployeeById(state, shiftB.employeeId);

  const swappedA = { ...shiftA, employeeId: shiftB.employeeId, id: "__swap_a__" };
  const swappedB = { ...shiftB, employeeId: shiftA.employeeId, id: "__swap_b__" };

  const clonedState = {
    ...state,
    shifts: [
      ...state.shifts.filter(s => s.id !== shiftA.id && s.id !== shiftB.id),
      swappedA,
      swappedB
    ]
  };

  const evalForB = evaluateShiftPlacement(clonedState, swappedA);
  const evalForA = evaluateShiftPlacement(clonedState, swappedB);

  const hardCount = evalForA.hardErrors.length + evalForB.hardErrors.length;
  const softCount = evalForA.softWarnings.length + evalForB.softWarnings.length;

  return {
    valid: hardCount === 0,
    hasWarnings: softCount > 0,
    shiftA,
    shiftB,
    empA,
    empB,
    evalForA, // alter Mitarbeiter A übernimmt Schicht B
    evalForB  // alter Mitarbeiter B übernimmt Schicht A
  };
}

/**
 * Vollständige individuelle Monatsübersicht je Mitarbeiter.
 */
export function computeEmployeeMonthlyReport(state, empId, ym) {
  const employee = getEmployeeById(state, empId);
  const rules = state.rules || {};
  const customHolidays = state.customHolidays || [];
  if (!employee) return null;

  const dates = getMonthDates(ym);
  const monthStart = dates[0];
  const monthEnd = dates[dates.length - 1];
  const allEmpShifts = (state.shifts || []).filter(s => s.employeeId === empId);
  const monthShifts = allEmpShifts.filter(s => s.date >= monthStart && s.date <= monthEnd);

  let kaAzgHours = 0;
  let weightedHours = 0;
  let breakHours = 0;
  let nightHours = 0;
  let weekendHours = 0;
  let holidayHours = 0;
  let standbyHours = 0;
  let zaDeductHours = 0;

  let urlaubDays = 0;
  let zaDays = 0;
  let sickDays = 0;
  let trainingDays = 0;
  let seminarDays = 0;
  let otherAbsenceDays = 0;

  const weekendSet = new Set();
  const holidaySet = new Set();
  let nightShiftCount = 0;
  let shift24Count = 0;
  let modifiedCount = 0;

  for (const s of monthShifts) {
    if (s.type === "urlaub") urlaubDays++;
    else if (s.type === "za") zaDays++;
    else if (s.type === "krankenstand") sickDays++;
    else if (s.type === "fortbildung") trainingDays++;
    else if (s.type === "seminar") { trainingDays++; seminarDays++; }
    else if (["pflegeurlaub", "sonderurlaub", "bildungsurlaub", "elternzeit", "betriebsrat"].includes(s.type)) {
      otherAbsenceDays++;
    }

    const v = calculateShiftValuation(s, rules, customHolidays, employee);
    kaAzgHours += v.kaAzgHours;
    weightedHours += v.weightedHours;
    breakHours += v.breakHours;
    nightHours += v.nightHours;
    weekendHours += v.weekendHours;
    holidayHours += v.holidayHours;
    standbyHours += v.standbyHours;
    zaDeductHours += v.zaDeductHours;
    if (v.isModified) modifiedCount++;

    if (!ABSENCE_TYPES.includes(s.type) && !v.isCancelled) {
      const hasActualWork = v.kaAzgHours > 0;
      if (hasActualWork) {
        const wk = getWeekendKey(s.date);
        if (wk) weekendSet.add(wk);
        if (v.weekendHours > 0 && !wk) {
          const nextWk = getWeekendKey(addDays(s.date, 1));
          if (nextWk) weekendSet.add(nextWk);
        }
        const hInfo = getHolidayInfo(s.date, customHolidays);
        if (hInfo.isHoliday) holidaySet.add(s.date);
        if (v.holidayHours > 0 && !hInfo.isHoliday) holidaySet.add(addDays(s.date, 1));
        if (s.type === "nacht" || v.nightHours >= 2) nightShiftCount++;
        if (EXTENDED_TYPES.includes(s.type)) shift24Count++;
      }
    }
  }

  // Wochenaufschlüsselung (alle Durchrechnungswochen, die den Monat berühren)
  const monthWeeks = getMonthWeeks(ym, rules.weekStartDay ?? 1);
  const allBlocks = buildEmployeeWorkBlocks(allEmpShifts);
  const weeks = monthWeeks.map(wr => {
    const sum = sumKaAzgHoursInRange(allEmpShifts, wr.startYmd, wr.endYmd, rules, customHolidays, employee);
    const maxRest = computeMaxWeeklyRestHours(allBlocks, wr);
    const limit = sum.hasExtended
      ? Number(rules.singleMaxWeekHoursExtended || rules.singleMaxWeekHours) || 72
      : Number(rules.singleMaxWeekHoursRegular) || 60;
    const weeklyRestOk = maxRest >= (Number(rules.weeklyRestHours) || 36);
    const weekHoursOk = sum.hours <= limit;

    let monthPortionWeighted = 0;
    for (const s of monthShifts) {
      if (s.date >= wr.startYmd && s.date <= wr.endYmd) {
        monthPortionWeighted += calculateShiftValuation(s, rules, customHolidays, employee).weightedHours;
      }
    }

    return {
      label: getWeekLabel(wr),
      startYmd: wr.startYmd,
      endYmd: wr.endYmd,
      kaAzgHours: sum.hours,
      weightedMonthHours: round2(monthPortionWeighted),
      limit,
      maxRestHours: maxRest,
      hasExtended: sum.hasExtended,
      ok: weeklyRestOk && weekHoursOk,
      weeklyRestOk,
      weekHoursOk
    };
  });

  // Ø KA-AZG im Durchrechnungszeitraum (endet mit letzter Woche des Monats)
  const calcWeeks = Math.max(1, Number(rules.calcPeriodWeeks) || 17);
  const lastWeek = monthWeeks[monthWeeks.length - 1];
  const periodStartYmd = addDays(lastWeek.startYmd, -7 * (calcWeeks - 1));
  const periodSum = sumKaAzgHoursInRange(allEmpShifts, periodStartYmd, lastWeek.endYmd, rules, customHolidays, employee);
  const avgWeekKaAzg = round2(periodSum.hours / calcWeeks);
  const avgLimit = employee.optOut
    ? Number(rules.optOutMaxWeekHours) || 55
    : Number(rules.avgMaxWeekHours) || 48;

  const targetInfo = computeEmployeeMonthlyTarget(employee, ym, rules, customHolidays);
  const baseTargetHours = targetInfo.baseHours;
  const holidayReductionHours = targetInfo.holidayReductionHours;
  const monthlyTarget = targetInfo.effectiveTarget;
  const diffWeighted = round2(weightedHours - monthlyTarget);
  const remainingHoursToPlan = round2(Math.max(0, monthlyTarget - weightedHours));
  const initialZa = round2(Number(employee.initialZaHours) || 0);
  const zaBalanceEnd = round2(initialZa + diffWeighted - zaDeductHours);

  return {
    employee,
    ym,
    baseTargetHours,
    holidayReductionHours,
    effectiveTargetHours: monthlyTarget,
    weekdayHolidays: targetInfo.weekdayHolidays,
    targetMode: targetInfo.mode,
    monthlyTarget,
    remainingHoursToPlan,
    kaAzgHours: round2(kaAzgHours),
    weightedHours: round2(weightedHours),
    breakHours: round2(breakHours),
    nightHours: round2(nightHours),
    weekendHours: round2(weekendHours),
    holidayHours: round2(holidayHours),
    standbyHours: round2(standbyHours),
    diffWeighted,
    zaDeductHours: round2(zaDeductHours),
    initialZaHours: initialZa,
    zaBalanceEnd,
    avgWeekKaAzg,
    avgLimit,
    avgOk: avgWeekKaAzg <= avgLimit,
    calcWeeks,
    urlaubDays,
    zaDays,
    sickDays,
    trainingDays,
    seminarDays,
    otherAbsenceDays,
    modifiedCount,
    weeks,
    fairness: {
      weekends: weekendSet.size,
      holidays: holidaySet.size,
      nights: nightShiftCount,
      shifts24h: shift24Count
    }
  };
}

/**
 * Berechnet den Verrechnungsbericht (Verleih-Stunden zwischen Stammhaus und Einsatzspitälern).
 */
export function computeLoanReport(state, ym) {
  const rules = state.rules || {};
  const customHolidays = state.customHolidays || [];
  const monthDates = getMonthDates(ym);
  const start = monthDates[0];
  const end = monthDates[monthDates.length - 1];

  const rows = [];
  const pairMap = new Map();

  for (const s of state.shifts || []) {
    if (s.date < start || s.date > end) continue;
    if (ABSENCE_TYPES.includes(s.type)) continue;
    const emp = getEmployeeById(state, s.employeeId);
    if (!emp || emp.stammhausId === s.hospitalId) continue;

    const val = calculateShiftValuation(s, rules, customHolidays, emp);
    if (val.isCancelled) continue;

    const fromName = getHospitalName(state, emp.stammhausId);
    const toName = getHospitalName(state, s.hospitalId);

    rows.push({
      shift: s,
      employee: emp,
      fromHospitalId: emp.stammhausId,
      fromHospitalName: fromName,
      toHospitalId: s.hospitalId,
      toHospitalName: toName,
      kaAzgHours: val.kaAzgHours,
      weightedHours: val.weightedHours,
      nightHours: val.nightHours,
      weekendHours: val.weekendHours,
      holidayHours: val.holidayHours
    });

    const pairKey = `${emp.stammhausId}|${s.hospitalId}`;
    const existing = pairMap.get(pairKey) || {
      fromHospitalName: fromName,
      toHospitalName: toName,
      count: 0,
      kaAzgHours: 0,
      weightedHours: 0
    };
    existing.count += 1;
    existing.kaAzgHours = round2(existing.kaAzgHours + val.kaAzgHours);
    existing.weightedHours = round2(existing.weightedHours + val.weightedHours);
    pairMap.set(pairKey, existing);
  }

  rows.sort((a, b) => a.shift.date.localeCompare(b.shift.date));

  return {
    rows,
    summaryPairs: Array.from(pairMap.values()),
    totalKaAzg: round2(rows.reduce((s, r) => s + r.kaAzgHours, 0)),
    totalWeighted: round2(rows.reduce((s, r) => s + r.weightedHours, 0))
  };
}

/**
 * Simuliert das Verschieben einer Schicht auf einen anderen Mitarbeiter
 * (und optional auf ein anderes Datum / Spital) inkl. vollständiger KA-AZG- & Skill-Prüfung.
 */
export function evaluateShiftMove(state, shiftId, targetEmployeeId, targetDate = null, targetHospitalId = null) {
  const shift = (state.shifts || []).find(s => s.id === shiftId);
  if (!shift) return { valid: false, error: "Schicht nicht gefunden." };

  const fromEmp = getEmployeeById(state, shift.employeeId);
  const toEmp = getEmployeeById(state, targetEmployeeId);
  if (!toEmp) return { valid: false, error: "Ziel-Mitarbeiter nicht gefunden." };

  const nextDate = targetDate || shift.date;
  const nextHospitalId = targetHospitalId || shift.hospitalId;

  if (
    toEmp.id === shift.employeeId &&
    nextDate === shift.date &&
    nextHospitalId === shift.hospitalId
  ) {
    return { valid: false, error: "Bitte einen anderen Mitarbeiter, ein anderes Datum oder ein anderes Spital wählen." };
  }

  const candidate = {
    ...shift,
    id: "__move_probe__",
    employeeId: toEmp.id,
    date: nextDate,
    hospitalId: nextHospitalId
  };

  const evaluation = evaluateShiftPlacement(state, candidate, { ignoreShiftIds: [shift.id] });
  return {
    valid: evaluation.hardErrors.length === 0,
    hasWarnings: evaluation.softWarnings.length > 0,
    shift,
    fromEmp,
    toEmp,
    candidate,
    evaluation
  };
}

/**
 * Interne Kandidatensuche für eine Ressourcen-Anfrage (nur eigenes Personal).
 */
export function findInternalCandidatesForRequest(state, request, respondingHospitalId) {
  if (!request || !respondingHospitalId) return [];
  const all = findReplacements(state, {
    date: request.date,
    hospitalId: request.requestingHospitalId,
    type: request.shiftType || "normal",
    start: request.start || "07:30",
    end: request.end || "16:00",
    jobType: request.role || "",
    requiredSkill: request.requiredSkill || ""
  });
  return all.filter(r => r.employee.stammhausId === respondingHospitalId);
}

/**
 * Datenschutzgerechte spitalsübergreifende Verfügbarkeits-Matrix.
 * WICHTIG: Für fremde Spitäler (id !== viewerHospitalId) werden ausschließlich
 * anonymisierte Zahlen (+/-/±0 und freie Pool-Anzahl) zurückgegeben –
 * NIEMALS Personennamen, Kürzel oder Mitarbeiter-IDs!
 */
export function computeCrossHospitalAvailability(state, ym, viewerHospitalId, filterRole = "") {
  const dates = getMonthDates(ym);
  const roleNorm = String(filterRole || "").trim().toLowerCase();

  // Alle bekannten Rollen im Verbund ermitteln (nur Rollennamen, keine Personen)
  const roleSet = new Set();
  for (const sl of state.slots || []) {
    if (sl.jobType) roleSet.add(sl.jobType);
  }
  for (const emp of state.employees || []) {
    if (!emp.archived && emp.jobType) roleSet.add(emp.jobType);
  }
  const roles = Array.from(roleSet).sort((a, b) => a.localeCompare(b));

  const hospitals = (state.hospitals || []).map(h => {
    const isOwn = h.id === viewerHospitalId;
    const days = dates.map(dateStr => {
      const covs = computeSlotCoverage(state, h.id, dateStr).filter(
        c => !roleNorm || String(c.slot.jobType || "").trim().toLowerCase() === roleNorm
      );

      const slotsSummary = covs.map(c => {
        // Anonymisierte freie Pool-Anzahl im jeweiligen Spital (nur Zahl!)
        // Für fremde Spitäler werden nur Mitarbeiter gezählt, die für das anfragende Admin-Haus als Springer freigegeben sind.
        let freePoolCount = 0;
        let springerDeclaredCount = 0;
        const activeOwnEmps = (state.employees || []).filter(
          e =>
            !e.archived &&
            e.stammhausId === h.id &&
            String(e.jobType || "").trim().toLowerCase() === String(c.slot.jobType || "").trim().toLowerCase()
        );
        for (const emp of activeOwnEmps) {
          const isSpringerForViewer =
            h.id === viewerHospitalId ||
            (Array.isArray(emp.springerHospitalIds) && emp.springerHospitalIds.includes(viewerHospitalId));
          if (!isSpringerForViewer) continue;
          springerDeclaredCount++;
          const ev = evaluateShiftPlacement(state, {
            id: "__pool_probe__",
            date: dateStr,
            employeeId: emp.id,
            hospitalId: h.id,
            type: c.slot.isStandby ? "rufbereitschaft" : "normal",
            start: c.slot.start,
            end: c.slot.end,
            requiredSkill: c.slot.requiredSkill || undefined
          });
          if (ev.hardErrors.length === 0) freePoolCount++;
        }

        return {
          slotName: c.slot.name,
          start: c.slot.start,
          end: c.slot.end,
          role: c.slot.jobType,
          requiredSkill: c.slot.requiredSkill || "",
          isStandby: Boolean(c.slot.isStandby),
          target: c.target,
          actual: c.actual,
          diff: c.diff,
          status: c.status,
          freePoolCount,
          springerDeclaredCount
        };
      });

      const netDiff = slotsSummary.reduce((sum, s) => sum + s.diff, 0);
      const totalFreePool = slotsSummary.reduce((max, s) => Math.max(max, s.freePoolCount), 0);

      return {
        date: dateStr,
        isHoliday: getHolidayInfo(dateStr, state.customHolidays || []).isHoliday,
        slots: slotsSummary,
        netDiff,
        totalFreePool
      };
    });

    return {
      hospitalId: h.id,
      hospitalName: h.name,
      department: h.department || "",
      isOwnHospital: isOwn,
      days
    };
  });

  return { ym, viewerHospitalId, roles, hospitals };
}

/**
 * 1-Klick-Krankenstands- & Ausfall-Assistent:
 * Findet alle aktiven Dienste eines Mitarbeiters im Zeitraum [startDate, endDate]
 * und ermittelt pro Dienst sofort die Top-Einspringer im eigenen Haus sowie
 * anonyme Partner-Spitäler mit Überschuss (+) oder freien Springern.
 */
export function buildSickRescuePlan(state, employeeId, startDate, endDate = null) {
  const emp = getEmployeeById(state, employeeId);
  if (!emp) return { employee: null, items: [] };
  const finalEnd = endDate && endDate >= startDate ? endDate : startDate;
  const affectedShifts = (state.shifts || [])
    .filter(s =>
      s.employeeId === employeeId &&
      s.date >= startDate &&
      s.date <= finalEnd &&
      !ABSENCE_TYPES.includes(s.type) &&
      !s.actual?.cancelled
    )
    .sort((a, b) => a.date.localeCompare(b.date));

  const ymCache = new Map();
  const getAvail = (ym, viewerHospId) => {
    const key = `${ym}|${viewerHospId}`;
    if (!ymCache.has(key)) {
      ymCache.set(key, computeCrossHospitalAvailability(state, ym, viewerHospId));
    }
    return ymCache.get(key);
  };

  const items = affectedShifts.map(shift => {
    const internalCandidates = findReplacements(state, {
      date: shift.date,
      hospitalId: shift.hospitalId,
      type: shift.type,
      start: shift.start,
      end: shift.end,
      jobType: emp.jobType,
      requiredSkill: shift.requiredSkill || "",
      excludeEmployeeId: emp.id,
      ignoreShiftIds: [shift.id]
    })
      .filter(r => r.employee.stammhausId === emp.stammhausId && r.eligible)
      .slice(0, 5);

    const ym = shift.date.slice(0, 7);
    const avail = getAvail(ym, emp.stammhausId);
    const partnerOptions = [];
    for (const h of avail.hospitals) {
      if (h.isOwnHospital) continue;
      const day = h.days.find(d => d.date === shift.date);
      const roleSlots = (day?.slots || []).filter(
        sl => String(sl.role || "").toLowerCase() === String(emp.jobType || "").toLowerCase()
      );
      const bestSlot = roleSlots.sort((a, b) => b.diff - a.diff || b.freePoolCount - a.freePoolCount)[0];
      const freePoolCount = bestSlot ? bestSlot.freePoolCount : 0;
      const diff = bestSlot ? bestSlot.diff : 0;
      if (diff > 0 || freePoolCount > 0) {
        partnerOptions.push({
          hospitalId: h.hospitalId,
          hospitalName: h.hospitalName,
          role: emp.jobType,
          diff,
          freePoolCount,
          status: bestSlot?.status || "exact"
        });
      }
    }
    partnerOptions.sort((a, b) => b.diff - a.diff || b.freePoolCount - a.freePoolCount);

    return {
      shift,
      internalCandidates,
      partnerOptions
    };
  });

  return { employee: emp, startDate, endDate: finalEnd, items };
}
