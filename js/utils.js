/**
 * js/utils.js
 * Zeitzonensichere lokale Datums-/Zeit-Helfer, Konstanten & Formatierung.
 * Wichtig: Niemals .toISOString().slice(0, 10) für lokale Datumsstrings nutzen!
 */

export const WEEKDAYS_SHORT = ["So", "Mo", "Di", "Mi", "Do", "Fr", "Sa"];
export const WEEKDAYS_LONG = [
  "Sonntag",
  "Montag",
  "Dienstag",
  "Mittwoch",
  "Donnerstag",
  "Freitag",
  "Samstag"
];
export const MONTH_NAMES_DE = [
  "Jänner",
  "Februar",
  "März",
  "April",
  "Mai",
  "Juni",
  "Juli",
  "August",
  "September",
  "Oktober",
  "November",
  "Dezember"
];

export const SHIFT_TYPES = {
  normal: { label: "Normaldienst", short: "ND", isWork: true, defaultStart: "07:30", defaultEnd: "16:00" },
  nacht: { label: "Nachtdienst", short: "Nacht", isWork: true, defaultStart: "21:00", defaultEnd: "07:00" },
  "24h": { label: "24h-Dienst (verlängert)", short: "24h", isWork: true, defaultStart: "08:00", defaultEnd: "08:00" },
  "25h": { label: "25h-Dienst (inkl. Übergabe)", short: "25h", isWork: true, defaultStart: "07:30", defaultEnd: "08:30" },
  rufbereitschaft: { label: "Rufbereitschaft", short: "RB", isWork: false, isStandby: true, defaultStart: "16:00", defaultEnd: "07:30" },
  urlaub: { label: "Urlaub", short: "U", isWork: false, isAbsence: true, defaultStart: "00:00", defaultEnd: "23:59" },
  za: { label: "Zeitausgleich (ZA)", short: "ZA", isWork: false, isAbsence: true, defaultStart: "00:00", defaultEnd: "23:59" },
  krankenstand: { label: "Krankenstand", short: "KS", isWork: false, isAbsence: true, defaultStart: "00:00", defaultEnd: "23:59" },
  fortbildung: { label: "Fortbildung", short: "FB", isWork: false, isAbsence: true, defaultStart: "08:00", defaultEnd: "16:00" },
  seminar: { label: "Seminar / Kongress", short: "Sem", isWork: false, isAbsence: true, defaultStart: "08:00", defaultEnd: "17:00" },
  pflegeurlaub: { label: "Pflegefreistellung", short: "PF", isWork: false, isAbsence: true, defaultStart: "00:00", defaultEnd: "23:59" },
  sonderurlaub: { label: "Sonderurlaub / Freistellung", short: "SU", isWork: false, isAbsence: true, defaultStart: "00:00", defaultEnd: "23:59" },
  bildungsurlaub: { label: "Bildungsurlaub / Prüfung", short: "BU", isWork: false, isAbsence: true, defaultStart: "08:00", defaultEnd: "16:00" },
  elternzeit: { label: "Mutterschutz / Karenz / Papamonat", short: "KZ", isWork: false, isAbsence: true, defaultStart: "00:00", defaultEnd: "23:59" },
  betriebsrat: { label: "Personalvertretung / Betriebsrat", short: "BR", isWork: false, isAbsence: true, defaultStart: "08:00", defaultEnd: "16:00" }
};

export const ABSENCE_TYPES = [
  "urlaub",
  "za",
  "krankenstand",
  "fortbildung",
  "seminar",
  "pflegeurlaub",
  "sonderurlaub",
  "bildungsurlaub",
  "elternzeit",
  "betriebsrat"
];
export const EXTENDED_TYPES = ["24h", "25h"];

export const DEFAULT_JOB_TYPES = [
  "Facharzt",
  "Assistenzarzt",
  "Oberarzt",
  "DGKP",
  "PFA",
  "PA"
];

export const DEFAULT_SKILLS = [
  "Notarzt",
  "Intensiv",
  "OP-Leitung",
  "Sonografie",
  "Anästhesie",
  "Triage"
];

export function uid(prefix = "id") {
  return `${prefix}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`;
}

export function escapeHtml(value) {
  if (value === null || value === undefined) return "";
  return String(value)
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;");
}

export function round2(num) {
  const n = Number(num);
  if (!Number.isFinite(n)) return 0;
  return Math.round((n + Number.EPSILON) * 100) / 100;
}

export function formatHours(hours, withUnit = true) {
  const val = round2(hours);
  const formatted = val.toLocaleString("de-AT", {
    minimumFractionDigits: val % 1 === 0 ? 0 : 1,
    maximumFractionDigits: 2
  });
  return withUnit ? `${formatted} h` : formatted;
}

export function formatSignedHours(hours) {
  const val = round2(hours);
  const prefix = val > 0 ? "+" : "";
  return `${prefix}${formatHours(val, true)}`;
}

export function pad2(n) {
  return String(n).padStart(2, "0");
}

/** Parst YYYY-MM-DD rein lokal (00:00:00 Lokalzeit). */
export function parseLocalDate(ymd) {
  const [y, m, d] = String(ymd).split("-").map(Number);
  return new Date(y, (m || 1) - 1, d || 1, 0, 0, 0, 0);
}

/** Formatiert ein lokales Date-Objekt als YYYY-MM-DD. */
export function formatLocalDate(date) {
  return `${date.getFullYear()}-${pad2(date.getMonth() + 1)}-${pad2(date.getDate())}`;
}

export function getCurrentYearMonth() {
  const now = new Date();
  return `${now.getFullYear()}-${pad2(now.getMonth() + 1)}`;
}

export function getMonthLabelDE(ym) {
  const [y, m] = String(ym).split("-").map(Number);
  if (!y || !m) return ym;
  return `${MONTH_NAMES_DE[m - 1] || m} ${y}`;
}

/**
 * Verschiebt einen Monatsstring (YYYY-MM) rein lokal um `deltaMonths`.
 */
export function shiftYearMonth(ym, deltaMonths) {
  const [y, m] = String(ym).split("-").map(Number);
  const dt = new Date(y, (m || 1) - 1 + Number(deltaMonths || 0), 1, 0, 0, 0, 0);
  return `${dt.getFullYear()}-${pad2(dt.getMonth() + 1)}`;
}

/**
 * Liefert 25 Monats-Optionen (-12 bis +12 Monate um `centerYm`),
 * sodass das aktuelle und das nächste Monat genau in der Mitte stehen.
 * Falls `selectedYm` außerhalb liegt, wird er einsortiert hinzugefügt.
 */
export function getMonthSelectOptions(centerYm = getCurrentYearMonth(), selectedYm = null) {
  const set = new Set();
  for (let delta = -12; delta <= 12; delta++) {
    set.add(shiftYearMonth(centerYm, delta));
  }
  if (selectedYm && /^\d{4}-\d{2}$/.test(selectedYm)) {
    set.add(selectedYm);
  }
  return Array.from(set)
    .sort((a, b) => a.localeCompare(b))
    .map(ym => ({
      value: ym,
      label: getMonthLabelDE(ym),
      isCurrent: ym === centerYm
    }));
}

/**
 * Berechnet die ISO-8601 Kalenderwoche (1..53) für ein lokales Datum YYYY-MM-DD.
 */
export function getIsoWeekNumber(ymd) {
  const d = parseLocalDate(ymd);
  const target = new Date(d.getFullYear(), d.getMonth(), d.getDate());
  const dayNr = (target.getDay() + 6) % 7; // Montag = 0 .. Sonntag = 6
  target.setDate(target.getDate() - dayNr + 3); // Donnerstag der Woche
  const firstThu = new Date(target.getFullYear(), 0, 4);
  const firstDayNr = (firstThu.getDay() + 6) % 7;
  firstThu.setDate(firstThu.getDate() - firstDayNr + 3);
  const weekDiff = (target.getTime() - firstThu.getTime()) / (7 * 24 * 60 * 60 * 1000);
  return 1 + Math.round(weekDiff);
}

/**
 * Gibt alle vollständigen Kalenderwochen (Mo–So) zurück, die den Monat `ym` berühren.
 */
export function getCalendarWeeksForMonth(ym) {
  const monthWeeks = getMonthWeeks(ym, 1); // immer Mo–So
  return monthWeeks.map(wr => ({
    isoWeek: getIsoWeekNumber(wr.startYmd),
    startYmd: wr.startYmd,
    endYmd: wr.endYmd,
    dates: wr.dates
  }));
}

export function addDays(ymd, delta) {
  const d = parseLocalDate(ymd);
  d.setDate(d.getDate() + delta);
  return formatLocalDate(d);
}

export function getDaysInMonth(year, month1Indexed) {
  return new Date(year, month1Indexed, 0).getDate();
}

export function getMonthDates(ym) {
  const [y, m] = String(ym).split("-").map(Number);
  const total = getDaysInMonth(y, m);
  const dates = [];
  for (let d = 1; d <= total; d++) {
    dates.push(`${y}-${pad2(m)}-${pad2(d)}`);
  }
  return dates;
}

export function formatDateDE(ymd) {
  if (!ymd || !String(ymd).includes("-")) return String(ymd || "");
  const [y, m, d] = String(ymd).split("-");
  return `${d}.${m}.${y}`;
}

export function formatDateShortDE(ymd) {
  if (!ymd || !String(ymd).includes("-")) return String(ymd || "");
  const [, m, d] = String(ymd).split("-");
  return `${d}.${m}.`;
}

export function formatTimestampDE(isoStr) {
  const d = isoStr ? new Date(isoStr) : new Date();
  if (Number.isNaN(d.getTime())) return String(isoStr || "");
  return `${pad2(d.getDate())}.${pad2(d.getMonth() + 1)}.${d.getFullYear()} ${pad2(d.getHours())}:${pad2(d.getMinutes())}:${pad2(d.getSeconds())}`;
}

export function getTimestampSlug() {
  const d = new Date();
  return `${d.getFullYear()}${pad2(d.getMonth() + 1)}${pad2(d.getDate())}-${pad2(d.getHours())}${pad2(d.getMinutes())}`;
}

export function timeToMinutes(hhmm) {
  const [h, m] = String(hhmm || "00:00").split(":").map(Number);
  return (Number.isFinite(h) ? h : 0) * 60 + (Number.isFinite(m) ? m : 0);
}

export function minutesToTime(totalMin) {
  const norm = ((Math.round(totalMin) % 1440) + 1440) % 1440;
  return `${pad2(Math.floor(norm / 60))}:${pad2(norm % 60)}`;
}

/**
 * Lokaler Zeitstempel in Minuten seit Epoch (vermeidet DST-Sprünge für reine Dauerberechnungen,
 * bzw. exakte lokale Date-Objekte für Mitternachts-/Wochenend-/Feiertagsgrenzen).
 */
export function makeLocalDateTime(ymd, hhmm) {
  const d = parseLocalDate(ymd);
  const [h, m] = String(hhmm || "00:00").split(":").map(Number);
  d.setHours(h || 0, m || 0, 0, 0);
  return d;
}

/**
 * Gibt die Durchrechnungswoche zurück, die `ymd` enthält, basierend auf `weekStartDay` (0=So, 1=Mo, ... 6=Sa).
 */
export function getWeekRange(ymd, weekStartDay = 1) {
  const d = parseLocalDate(ymd);
  const wd = d.getDay();
  const startDay = ((Number(weekStartDay) % 7) + 7) % 7;
  const diff = (wd - startDay + 7) % 7;
  const startYmd = addDays(ymd, -diff);
  const endYmd = addDays(startYmd, 6);
  const dates = [];
  for (let i = 0; i < 7; i++) {
    dates.push(addDays(startYmd, i));
  }
  const weekEndDay = (startDay + 6) % 7;
  const startMs = parseLocalDate(startYmd).getTime();
  const endMs = parseLocalDate(addDays(endYmd, 1)).getTime();
  return { startYmd, endYmd, dates, weekStartDay: startDay, weekEndDay, startMs, endMs };
}

/**
 * Gibt alle Durchrechnungswochen zurück, die einen bestimmten Monat (`YYYY-MM`) berühren.
 */
export function getMonthWeeks(ym, weekStartDay = 1) {
  const dates = getMonthDates(ym);
  const seen = new Set();
  const weeks = [];
  for (const ymd of dates) {
    const wr = getWeekRange(ymd, weekStartDay);
    if (!seen.has(wr.startYmd)) {
      seen.add(wr.startYmd);
      weeks.push(wr);
    }
  }
  return weeks;
}

/**
 * Gibt ein Wochenende-Key zurück (Samstags-Datum YYYY-MM-DD für Sa oder So).
 */
export function getWeekendKey(ymd) {
  const wd = parseLocalDate(ymd).getDay();
  if (wd === 6) return ymd;
  if (wd === 0) return addDays(ymd, -1);
  return null;
}

/**
 * Berechnet ISO-ähnliche Kalenderwoche (nur für Anzeige).
 */
export function getWeekLabel(weekRange) {
  return `${formatDateShortDE(weekRange.startYmd)} – ${formatDateShortDE(weekRange.endYmd)}`;
}

/**
 * Berechnet exakte lokale [startMs, endMs] Intervalle einer Schicht.
 * Berücksichtigt `shift.actual` (Soll-/Ist-Abgleich), `24h`, `25h` und `rufbereitschaft`-Inanspruchnahmen.
 */
export function getEffectiveShiftMeta(shift) {
  const actual = shift.actual;
  const isModified = Boolean(actual && actual.modified);
  const isCancelled = Boolean(isModified && actual.cancelled);
  const start = isModified && actual.start ? actual.start : shift.start;
  const end = isModified && actual.end ? actual.end : shift.end;
  const extraMinutes = isModified ? Math.max(0, Number(actual.extraMinutes) || 0) : 0;
  return { isModified, isCancelled, start, end, extraMinutes };
}

function buildIntervalFromStartEnd(ymd, startHHMM, endHHMM, type, extraMinutes = 0) {
  const startDate = makeLocalDateTime(ymd, startHHMM);
  const startMs = startDate.getTime();
  let endMs;

  if (type === "24h") {
    endMs = startMs + 24 * 60 * 60 * 1000;
  } else if (type === "25h") {
    endMs = startMs + 25 * 60 * 60 * 1000;
  } else {
    let endDate = makeLocalDateTime(ymd, endHHMM);
    if (endDate.getTime() <= startMs) {
      endDate = makeLocalDateTime(addDays(ymd, 1), endHHMM);
    }
    endMs = endDate.getTime();
  }

  if (extraMinutes > 0) {
    endMs += extraMinutes * 60 * 1000;
  }

  return { startMs, endMs };
}

/**
 * Liefert:
 * - `workIntervals`: tatsächliche Arbeitszeit-Intervalle (für KA-AZG & Zeitscheiben)
 * - `standbyIntervals`: Rufbereitschafts-Bereitschaftsfenster (nur informativ / Slot-Abdeckung)
 * - `plannedWorkIntervals`: Original-Plan-Intervalle (für Soll-/Ist-Vergleich)
 * - `isAbsence`, `isCancelled`, `isModified`
 */
export function getShiftIntervals(shift) {
  const isAbsence = ABSENCE_TYPES.includes(shift.type);
  const meta = getEffectiveShiftMeta(shift);

  if (isAbsence) {
    return {
      isAbsence: true,
      isStandby: false,
      isCancelled: meta.isCancelled,
      isModified: meta.isModified,
      workIntervals: [],
      standbyIntervals: [],
      plannedWorkIntervals: []
    };
  }

  if (shift.type === "rufbereitschaft") {
    const standbyIv = buildIntervalFromStartEnd(shift.date, meta.start, meta.end, "normal", 0);
    const plannedStandby = buildIntervalFromStartEnd(shift.date, shift.start, shift.end, "normal", 0);
    const activations = Array.isArray(shift.activations) ? shift.activations : [];
    const activeIntervals = meta.isCancelled
      ? []
      : activations
          .filter(a => a && a.start && a.end)
          .map(a => {
            // Einsatz kann am selben Tag oder nach Mitternacht (falls a.date vorhanden oder vor Schichtbeginn) starten
            let baseYmd = a.date || shift.date;
            if (!a.date && timeToMinutes(a.start) < timeToMinutes(meta.start) && timeToMinutes(meta.end) <= timeToMinutes(meta.start)) {
              baseYmd = addDays(shift.date, 1);
            }
            const iv = buildIntervalFromStartEnd(baseYmd, a.start, a.end, "normal", 0);
            return { ...iv, note: a.note || "", source: "activation" };
          });

    return {
      isAbsence: false,
      isStandby: true,
      isCancelled: meta.isCancelled,
      isModified: meta.isModified || activeIntervals.length > 0,
      workIntervals: activeIntervals,
      standbyIntervals: meta.isCancelled ? [] : [standbyIv],
      plannedWorkIntervals: [],
      plannedStandbyIntervals: [plannedStandby]
    };
  }

  const plannedIv = buildIntervalFromStartEnd(shift.date, shift.start, shift.end, shift.type, 0);
  const effectiveIv = buildIntervalFromStartEnd(shift.date, meta.start, meta.end, shift.type, meta.extraMinutes);

  return {
    isAbsence: false,
    isStandby: false,
    isCancelled: meta.isCancelled,
    isModified: meta.isModified,
    workIntervals: meta.isCancelled ? [] : [effectiveIv],
    standbyIntervals: [],
    plannedWorkIntervals: [plannedIv]
  };
}

/**
 * Prüft, ob ein Zeitfenster [s1, e1] mit [s2, e2] überlappt (echte Überlappung > 0 ms).
 */
export function intervalsOverlap(a, b) {
  return a.startMs < b.endMs && b.startMs < a.endMs;
}
