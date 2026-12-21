/**
 * js/state.js
 * Strikte Dual-Environment-Datenhaltung (LIVE vs. TEST), Theme-Speicher,
 * Admin-Haus-Perspektive, Ressourcen-Anfragen, Audit-Log, Migration v0.1/v2.0 -> v2.1.
 */

import { DEFAULT_CUSTOM_HOLIDAYS, getHolidayInfo } from "./holidays.js";
import { evaluateShiftPlacement } from "./ka-azg.js";
import {
  getMonthDates,
  parseLocalDate,
  uid
} from "./utils.js";

export const LIVE_STORAGE_KEY = "vlbg_ressourcenplan_live";
export const TEST_STORAGE_KEY = "vlbg_ressourcenplan_test";
export const ENV_STORAGE_KEY = "vlbg_ressourcenplan_env";
export const THEME_STORAGE_KEY = "vlbg_ressourcenplan_theme";

export const DEFAULT_TEST_MONTH = "2027-01";

export function createDefaultRules() {
  return {
    avgMaxWeekHours: 48,
    optOutMaxWeekHours: 55,
    singleMaxWeekHoursRegular: 60,
    singleMaxWeekHoursExtended: 72,
    calcPeriodWeeks: 17,
    weekStartDay: 1, // Montag
    dailyRestHours: 11,
    post24hRestHours: 24,
    weeklyRestHours: 36,
    maxConsecutiveWeekends: 2,
    nightStart: "22:00",
    nightEnd: "06:00",
    overtimeThresholdHours: 10,
    weeklyFullTimeHours: 40,
    fullTimeMonthlyHours: 173,
    targetHoursMode: "calendar", // "calendar" | "fixed_minus_holidays" | "fixed_raw"
    fractionalCoverageMode: "time_ratio", // "time_ratio" | "headcount"
    factors: {
      normal: 1.0,
      night: 1.5,
      weekend: 1.5,
      holiday: 2.0,
      overtime: 1.5
    },
    breaksByType: {
      normal: { thresholdHours: 6, breakMinutes: 30 },
      nacht: { thresholdHours: 6, breakMinutes: 30 },
      "24h": { thresholdHours: 6, breakMinutes: 0 },
      "25h": { thresholdHours: 6, breakMinutes: 0 },
      rufbereitschaft: { thresholdHours: 6, breakMinutes: 30 }
    }
  };
}

function createDefaultHospitals() {
  return [
    { id: "lkh-bregenz", name: "LKH Bregenz", department: "Anästhesie & Intensivmedizin" },
    { id: "lkh-hohenems", name: "LKH Hohenems", department: "Anästhesie / Tagesklinik" },
    { id: "kh-dornbirn", name: "KH Dornbirn", department: "Anästhesie & OP" }
  ];
}

/**
 * Saubere LIVE-Startvorlage: garantiert OHNE fiktive Mitarbeiter, Slots, Schichten oder Anfragen.
 */
export function createCleanLiveState() {
  return {
    version: "2.3",
    env: "live",
    activeAdminHospitalId: "lkh-bregenz",
    hospitals: createDefaultHospitals(),
    rules: createDefaultRules(),
    customHolidays: structuredClone(DEFAULT_CUSTOM_HOLIDAYS),
    employees: [],
    slots: [],
    shifts: [],
    wishes: [],
    resourceRequests: [],
    auditLog: [
      {
        id: uid("aud"),
        timestamp: new Date().toISOString(),
        category: "System",
        action: "Live-Umgebung initialisiert",
        details: "Sauberer Produktivstand mit 3 Standard-Spitälern und KA-AZG-Basisregeln (0 Mitarbeiter, 0 Pläne)."
      }
    ]
  };
}

/**
 * Erstellt die realistischen Vorarlberger Testdaten für Jänner 2027 (2027-01):
 * - Exakt 23 Mitarbeiter am LKH Bregenz (Abteilung Anästhesie & Intensivmedizin)
 * - 6 Partner-Mitarbeiter (3 LKH Hohenems, 3 KH Dornbirn) für anonyme Verbund-Salden
 * - Ausgefüllter, KA-AZG-konformer Jänner-2027-Plan mit Urlauben & ZA aus Dezember 2026
 * - Exakt 3 Gaps (Unterdeckung) und exakt 5 Tage mit Personalüberschuss am LKH Bregenz
 * - Mehrere Mitarbeiter mit noch offenen Rest-Sollstunden
 * - 3 Ressourcen-Anfragen im Spital-Verbund
 */
export function createTestSeedState(targetYm = DEFAULT_TEST_MONTH) {
  const ym = DEFAULT_TEST_MONTH; // Testdaten sind gezielt für Jänner 2027 optimiert
  const hospitals = createDefaultHospitals();
  const rules = createDefaultRules();
  const customHolidays = structuredClone(DEFAULT_CUSTOM_HOLIDAYS);

  // 23 Mitarbeiter LKH Bregenz – Anästhesie & Intensivmedizin (inkl. Springer-Spitäler)
  const bregenzEmployees = [
    // 5 Oberärzte Anästhesie (OA)
    { id: "bz-oa-1", name: "OA Dr. Lukas Berger", short: "LB", stammhausId: "lkh-bregenz", jobType: "OA Anästhesie", skills: ["Notarzt", "Intensiv", "OP-Koordination"], springerHospitalIds: ["kh-dornbirn"], percent: 100, monthlyHours: 173, initialZaHours: 14.0, optOut: true, archived: false },
    { id: "bz-oa-2", name: "OA Dr. Elena Weber", short: "EW", stammhausId: "lkh-bregenz", jobType: "OA Anästhesie", skills: ["Notarzt", "Kinderanästhesie", "Regionalanästhesie"], springerHospitalIds: ["lkh-hohenems"], percent: 100, monthlyHours: 173, initialZaHours: 8.5, optOut: true, archived: false },
    { id: "bz-oa-3", name: "OA Dr. Stefan Felder", short: "SF", stammhausId: "lkh-bregenz", jobType: "OA Anästhesie", skills: ["Notarzt", "Schockraum", "Intensiv"], springerHospitalIds: ["kh-dornbirn", "lkh-hohenems"], percent: 100, monthlyHours: 173, initialZaHours: 12.0, optOut: true, archived: false },
    { id: "bz-oa-4", name: "OA Dr. Claudia Maier", short: "CM", stammhausId: "lkh-bregenz", jobType: "OA Anästhesie", skills: ["Notarzt", "Schmerztherapie", "Sonografie"], springerHospitalIds: [], percent: 80, monthlyHours: 138.5, initialZaHours: 10.5, optOut: false, archived: false },
    { id: "bz-oa-5", name: "OA Dr. Markus Rhomberg", short: "MR", stammhausId: "lkh-bregenz", jobType: "OA Anästhesie", skills: ["Notarzt", "Regionalanästhesie", "Intensiv"], springerHospitalIds: [], percent: 75, monthlyHours: 130, initialZaHours: 16.0, optOut: false, archived: false },

    // 5 Fachärzte Anästhesie (FA)
    { id: "bz-fa-1", name: "FA Dr. Hannah Längle", short: "HL", stammhausId: "lkh-bregenz", jobType: "FA Anästhesie", skills: ["Regionalanästhesie", "Sonografie"], springerHospitalIds: ["lkh-hohenems"], percent: 100, monthlyHours: 173, initialZaHours: 6.0, optOut: false, archived: false },
    { id: "bz-fa-2", name: "FA Dr. Thomas Metzler", short: "TM", stammhausId: "lkh-bregenz", jobType: "FA Anästhesie", skills: ["Intensiv", "Schockraum"], springerHospitalIds: ["kh-dornbirn"], percent: 100, monthlyHours: 173, initialZaHours: 9.0, optOut: false, archived: false },
    { id: "bz-fa-3", name: "FA Dr. Katharina Böhler", short: "KB", stammhausId: "lkh-bregenz", jobType: "FA Anästhesie", skills: ["Kinderanästhesie", "Schmerztherapie"], springerHospitalIds: [], percent: 80, monthlyHours: 138.5, initialZaHours: 11.0, optOut: false, archived: false },
    { id: "bz-fa-4", name: "FA Dr. Dominik Sutter", short: "DS", stammhausId: "lkh-bregenz", jobType: "FA Anästhesie", skills: ["Notarzt", "Sonografie"], springerHospitalIds: ["lkh-hohenems", "kh-dornbirn"], percent: 75, monthlyHours: 130, initialZaHours: 4.5, optOut: false, archived: false },
    { id: "bz-fa-5", name: "FA Dr. Nina Aberer", short: "NA", stammhausId: "lkh-bregenz", jobType: "FA Anästhesie", skills: ["Regionalanästhesie"], springerHospitalIds: [], percent: 60, monthlyHours: 104, initialZaHours: 7.5, optOut: false, archived: false },

    // 4 Assistenzärzte Anästhesie (AA)
    { id: "bz-aa-1", name: "AA Dr. Jonas Pircher", short: "JP", stammhausId: "lkh-bregenz", jobType: "AA Anästhesie", skills: ["Sonografie"], springerHospitalIds: [], percent: 100, monthlyHours: 173, initialZaHours: 5.0, optOut: false, archived: false },
    { id: "bz-aa-2", name: "AA Dr. Laura Moosbrugger", short: "LM", stammhausId: "lkh-bregenz", jobType: "AA Anästhesie", skills: ["Schockraum"], springerHospitalIds: [], percent: 100, monthlyHours: 173, initialZaHours: 3.5, optOut: false, archived: false },
    { id: "bz-aa-3", name: "AA Dr. Felix Bereuter", short: "FB", stammhausId: "lkh-bregenz", jobType: "AA Anästhesie", skills: ["Triage"], springerHospitalIds: [], percent: 80, monthlyHours: 138.5, initialZaHours: 8.0, optOut: false, archived: false },
    { id: "bz-aa-4", name: "AA Dr. Sophie Wüstner", short: "SW", stammhausId: "lkh-bregenz", jobType: "AA Anästhesie", skills: [], springerHospitalIds: [], percent: 75, monthlyHours: 130, initialZaHours: 2.0, optOut: false, archived: false },

    // 6 DGKP Anästhesie
    { id: "bz-dg-1", name: "Julia Hofer, DGKP", short: "JH", stammhausId: "lkh-bregenz", jobType: "DGKP Anästhesie", skills: ["Anästhesie-Sonderausbildung", "Schockraum"], springerHospitalIds: ["kh-dornbirn"], percent: 100, monthlyHours: 173, initialZaHours: 12.5, optOut: false, archived: false },
    { id: "bz-dg-2", name: "Tobias Fink, DGKP", short: "TF", stammhausId: "lkh-bregenz", jobType: "DGKP Anästhesie", skills: ["Anästhesie-Sonderausbildung"], springerHospitalIds: ["lkh-hohenems"], percent: 100, monthlyHours: 173, initialZaHours: 6.0, optOut: false, archived: false },
    { id: "bz-dg-3", name: "Anna Brunner, DGKP", short: "AB", stammhausId: "lkh-bregenz", jobType: "DGKP Anästhesie", skills: ["Anästhesie-Sonderausbildung", "Kinderanästhesie"], springerHospitalIds: [], percent: 80, monthlyHours: 138.5, initialZaHours: 9.0, optOut: false, archived: false },
    { id: "bz-dg-4", name: "Philipp Gächter, DGKP", short: "PG", stammhausId: "lkh-bregenz", jobType: "DGKP Anästhesie", skills: ["Anästhesie-Sonderausbildung"], springerHospitalIds: [], percent: 80, monthlyHours: 138.5, initialZaHours: 4.0, optOut: false, archived: false },
    { id: "bz-dg-5", name: "Miriam Dünser, DGKP", short: "MD", stammhausId: "lkh-bregenz", jobType: "DGKP Anästhesie", skills: ["Triage"], springerHospitalIds: [], percent: 75, monthlyHours: 130, initialZaHours: 10.0, optOut: false, archived: false },
    { id: "bz-dg-6", name: "Simon Kopf, DGKP", short: "SK", stammhausId: "lkh-bregenz", jobType: "DGKP Anästhesie", skills: ["Anästhesie-Sonderausbildung"], springerHospitalIds: [], percent: 50, monthlyHours: 86.5, initialZaHours: 3.0, optOut: false, archived: false },

    // 3 DGKP Aufwachraum / Intensiv
    { id: "bz-aw-1", name: "Sarah König, DGKP", short: "SKö", stammhausId: "lkh-bregenz", jobType: "DGKP Aufwachraum / Intensiv", skills: ["Intensiv-Sonderausbildung", "Schmerztherapie"], springerHospitalIds: [], percent: 100, monthlyHours: 173, initialZaHours: 7.0, optOut: false, archived: false },
    { id: "bz-aw-2", name: "Daniel Marte, DGKP", short: "DM", stammhausId: "lkh-bregenz", jobType: "DGKP Aufwachraum / Intensiv", skills: ["Intensiv-Sonderausbildung"], springerHospitalIds: [], percent: 80, monthlyHours: 138.5, initialZaHours: 11.5, optOut: false, archived: false },
    { id: "bz-aw-3", name: "Lena Fitz, DGKP", short: "LF", stammhausId: "lkh-bregenz", jobType: "DGKP Aufwachraum / Intensiv", skills: ["Intensiv-Sonderausbildung", "Triage"], springerHospitalIds: [], percent: 60, monthlyHours: 104, initialZaHours: 5.0, optOut: false, archived: false }
  ];

  // 6 Partner-Mitarbeiter für anonyme Verbund-Salden & Ressourcen-Anfragen (mit Springer-Freigabe)
  const partnerEmployees = [
    { id: "do-oa-1", name: "OA Dr. Martin Kohler", short: "MK", stammhausId: "kh-dornbirn", jobType: "OA Anästhesie", skills: ["Notarzt", "OP-Koordination"], springerHospitalIds: ["lkh-bregenz"], percent: 100, monthlyHours: 173, initialZaHours: 4.0, optOut: true, archived: false },
    { id: "do-fa-1", name: "FA Dr. Petra Mathis", short: "PM", stammhausId: "kh-dornbirn", jobType: "FA Anästhesie", skills: ["Regionalanästhesie"], springerHospitalIds: ["lkh-bregenz"], percent: 100, monthlyHours: 173, initialZaHours: 2.0, optOut: false, archived: false },
    { id: "do-dg-1", name: "Christoph Amann, DGKP", short: "CA", stammhausId: "kh-dornbirn", jobType: "DGKP Anästhesie", skills: ["Anästhesie-Sonderausbildung"], springerHospitalIds: ["lkh-bregenz"], percent: 100, monthlyHours: 173, initialZaHours: 5.0, optOut: false, archived: false },

    { id: "he-oa-1", name: "OA Dr. Andrea Grabher", short: "AG", stammhausId: "lkh-hohenems", jobType: "OA Anästhesie", skills: ["Notarzt", "Schmerztherapie"], springerHospitalIds: ["lkh-bregenz"], percent: 100, monthlyHours: 173, initialZaHours: 3.0, optOut: false, archived: false },
    { id: "he-fa-1", name: "FA Dr. Tobias Lins", short: "TL", stammhausId: "lkh-hohenems", jobType: "FA Anästhesie", skills: ["Kinderanästhesie"], springerHospitalIds: ["lkh-bregenz"], percent: 80, monthlyHours: 138.5, initialZaHours: 6.0, optOut: false, archived: false },
    { id: "he-dg-1", name: "Verena Hämmerle, DGKP", short: "VH", stammhausId: "lkh-hohenems", jobType: "DGKP Anästhesie", skills: ["Anästhesie-Sonderausbildung"], springerHospitalIds: ["lkh-bregenz"], percent: 100, monthlyHours: 173, initialZaHours: 4.5, optOut: false, archived: false }
  ];

  const employees = [...bregenzEmployees, ...partnerEmployees];

  // Zeitfenster (LKH Bregenz Mo–So – realistisch entschlackt: 8 Personen/Werktag + 3 am Wochenende)
  // Hinweis: OP-Tagdienst OA beginnt 08:00 (saubere Übergabe nach 24h-Dienst-Ende 08:00 ohne Überlappung)
  const slots = [];
  for (const wd of [1, 2, 3, 4, 5]) {
    slots.push(
      { id: `sl-bz-oa-${wd}`, hospitalId: "lkh-bregenz", weekday: wd, name: "OP-Tagdienst OA", start: "08:00", end: "16:30", jobType: "OA Anästhesie", requiredSkill: "", target: 1, isStandby: false, skipOnHolidays: true },
      { id: `sl-bz-fa-${wd}`, hospitalId: "lkh-bregenz", weekday: wd, name: "OP-Tagdienst FA", start: "07:30", end: "16:00", jobType: "FA Anästhesie", requiredSkill: "", target: 2, isStandby: false, skipOnHolidays: true },
      { id: `sl-bz-aa-${wd}`, hospitalId: "lkh-bregenz", weekday: wd, name: "OP-Tagdienst AA", start: "07:30", end: "16:00", jobType: "AA Anästhesie", requiredSkill: "", target: 1, isStandby: false, skipOnHolidays: true },
      { id: `sl-bz-dg-${wd}`, hospitalId: "lkh-bregenz", weekday: wd, name: "Anästhesiepflege OP", start: "07:00", end: "15:30", jobType: "DGKP Anästhesie", requiredSkill: "", target: 3, isStandby: false, skipOnHolidays: true },
      { id: `sl-bz-aw-${wd}`, hospitalId: "lkh-bregenz", weekday: wd, name: "Aufwachraum / Intensiv", start: "07:00", end: "15:30", jobType: "DGKP Aufwachraum / Intensiv", requiredSkill: "", target: 1, isStandby: false, skipOnHolidays: true }
    );
  }
  // Wochenend-Slots LKH Bregenz
  for (const wd of [6, 0]) {
    slots.push(
      { id: `sl-bz-we-oa-${wd}`, hospitalId: "lkh-bregenz", weekday: wd, name: "24h-WE-Dienst OA", start: "08:00", end: "08:00", jobType: "OA Anästhesie", requiredSkill: "Notarzt", target: 1, isStandby: false, skipOnHolidays: false },
      { id: `sl-bz-we-dg-${wd}`, hospitalId: "lkh-bregenz", weekday: wd, name: "WE-Tagdienst Pflege", start: "07:00", end: "15:30", jobType: "DGKP Anästhesie", requiredSkill: "", target: 1, isStandby: false, skipOnHolidays: false },
      { id: `sl-bz-we-aw-${wd}`, hospitalId: "lkh-bregenz", weekday: wd, name: "WE-AWR / Intensiv", start: "07:00", end: "15:30", jobType: "DGKP Aufwachraum / Intensiv", requiredSkill: "", target: 1, isStandby: false, skipOnHolidays: false }
    );
  }

  // Partner-Slots (für anonyme + / - Verbund-Salden)
  for (const wd of [1, 2, 3, 4, 5]) {
    slots.push(
      { id: `sl-do-oa-${wd}`, hospitalId: "kh-dornbirn", weekday: wd, name: "OP-Leitung OA", start: "07:30", end: "16:00", jobType: "OA Anästhesie", requiredSkill: "", target: 1, isStandby: false, skipOnHolidays: true },
      { id: `sl-he-fa-${wd}`, hospitalId: "lkh-hohenems", weekday: wd, name: "Tagesklinik FA", start: "07:30", end: "16:00", jobType: "FA Anästhesie", requiredSkill: "", target: 1, isStandby: false, skipOnHolidays: true }
    );
  }

  const shifts = [];
  const wishes = [
    { id: "wi-1", employeeId: "bz-fa-2", date: "2027-01-15", type: "wunsch_frei", note: "Familienfeier (Soft-Hinweis)" },
    { id: "wi-2", employeeId: "bz-oa-2", date: "2027-01-20", type: "wunsch_dienst", note: "Gerne OP-Tagdienst" },
    { id: "wi-3", employeeId: "bz-dg-4", date: "2027-01-29", type: "wunsch_frei", note: "Privater Termin" }
  ];

  // Abwesenheiten (Urlaube, ZA aus Dezember 2026, 1 Krankenstand, 1 Fortbildung)
  const preShifts = [
    // Urlaube
    { id: "abs-1", date: "2027-01-04", employeeId: "bz-oa-5", hospitalId: "lkh-bregenz", type: "urlaub", start: "00:00", end: "23:59", note: "Winterurlaub" },
    { id: "abs-2", date: "2027-01-05", employeeId: "bz-oa-5", hospitalId: "lkh-bregenz", type: "urlaub", start: "00:00", end: "23:59", note: "Winterurlaub" },
    { id: "abs-3", date: "2027-01-07", employeeId: "bz-oa-5", hospitalId: "lkh-bregenz", type: "urlaub", start: "00:00", end: "23:59", note: "Winterurlaub" },
    { id: "abs-4", date: "2027-01-08", employeeId: "bz-oa-5", hospitalId: "lkh-bregenz", type: "urlaub", start: "00:00", end: "23:59", note: "Winterurlaub" },
    { id: "abs-5", date: "2027-01-18", employeeId: "bz-fa-5", hospitalId: "lkh-bregenz", type: "urlaub", start: "00:00", end: "23:59", note: "Skiurlaub" },
    { id: "abs-6", date: "2027-01-19", employeeId: "bz-fa-5", hospitalId: "lkh-bregenz", type: "urlaub", start: "00:00", end: "23:59", note: "Skiurlaub" },
    { id: "abs-7", date: "2027-01-20", employeeId: "bz-fa-5", hospitalId: "lkh-bregenz", type: "urlaub", start: "00:00", end: "23:59", note: "Skiurlaub" },
    { id: "abs-8", date: "2027-01-25", employeeId: "bz-dg-6", hospitalId: "lkh-bregenz", type: "urlaub", start: "00:00", end: "23:59", note: "Resturlaub" },
    { id: "abs-9", date: "2027-01-26", employeeId: "bz-dg-6", hospitalId: "lkh-bregenz", type: "urlaub", start: "00:00", end: "23:59", note: "Resturlaub" },
    // Zeitausgleich (ZA) aus Dezember 2026
    { id: "abs-10", date: "2027-01-11", employeeId: "bz-oa-1", hospitalId: "lkh-bregenz", type: "za", start: "00:00", end: "23:59", zaHours: 8, note: "ZA aus Dezember 2026" },
    { id: "abs-11", date: "2027-01-12", employeeId: "bz-oa-4", hospitalId: "lkh-bregenz", type: "za", start: "00:00", end: "23:59", zaHours: 6.5, note: "ZA aus Dezember 2026" },
    { id: "abs-12", date: "2027-01-19", employeeId: "bz-dg-3", hospitalId: "lkh-bregenz", type: "za", start: "00:00", end: "23:59", zaHours: 6.5, note: "ZA aus Dezember 2026" },
    { id: "abs-13", date: "2027-01-22", employeeId: "bz-aw-2", hospitalId: "lkh-bregenz", type: "za", start: "00:00", end: "23:59", zaHours: 6.5, note: "ZA aus Dezember 2026" },
    // Krankenstand, Fortbildung, Seminar & Sonderurlaub
    { id: "abs-14", date: "2027-01-28", employeeId: "bz-fa-3", hospitalId: "lkh-bregenz", type: "krankenstand", start: "00:00", end: "23:59", note: "Kurzfristiger Ausfall (Gap!)" },
    { id: "abs-15", date: "2027-01-20", employeeId: "bz-aa-3", hospitalId: "lkh-bregenz", type: "fortbildung", start: "08:00", end: "16:00", note: "Atemwegs-Workshop Innsbruck" },
    { id: "abs-16", date: "2027-01-13", employeeId: "bz-fa-4", hospitalId: "lkh-bregenz", type: "seminar", start: "08:00", end: "17:00", note: "ÖGARI-Seminar Schmerztherapie" },
    { id: "abs-17", date: "2027-01-21", employeeId: "bz-dg-5", hospitalId: "lkh-bregenz", type: "sonderurlaub", start: "00:00", end: "23:59", note: "Übersiedlung (Dienstfreistellung)" },
    // Bereits eingetragene Abwesenheiten für Februar 2027 (für Auto-Vorschlag-Test!)
    { id: "feb-abs-1", date: "2027-02-01", employeeId: "bz-oa-2", hospitalId: "lkh-bregenz", type: "urlaub", start: "00:00", end: "23:59", note: "Semesterferien-Urlaub" },
    { id: "feb-abs-2", date: "2027-02-02", employeeId: "bz-oa-2", hospitalId: "lkh-bregenz", type: "urlaub", start: "00:00", end: "23:59", note: "Semesterferien-Urlaub" },
    { id: "feb-abs-3", date: "2027-02-08", employeeId: "bz-fa-1", hospitalId: "lkh-bregenz", type: "seminar", start: "08:00", end: "17:00", note: "Regionalanästhesie-Kongress Wien" },
    { id: "feb-abs-4", date: "2027-02-10", employeeId: "bz-dg-3", hospitalId: "lkh-bregenz", type: "pflegeurlaub", start: "00:00", end: "23:59", note: "Pflegefreistellung Kind" },
    // 24h-Feiertagsdienste am 01.01. und 06.01. (realistische Notfall-Abdeckung)
    { id: "hol-1", date: "2027-01-01", employeeId: "bz-oa-1", hospitalId: "lkh-bregenz", type: "24h", start: "08:00", end: "08:00", note: "24h-Feiertagsdienst Neujahr" },
    { id: "hol-2", date: "2027-01-06", employeeId: "bz-oa-2", hospitalId: "lkh-bregenz", type: "24h", start: "08:00", end: "08:00", note: "24h-Feiertagsdienst Hl. 3 Könige" },
    { id: "hol-3", date: "2027-01-01", employeeId: "bz-dg-1", hospitalId: "lkh-bregenz", type: "normal", start: "07:00", end: "15:30", note: "Feiertagsdienst Pflege" },
    { id: "hol-4", date: "2027-01-06", employeeId: "bz-dg-2", hospitalId: "lkh-bregenz", type: "normal", start: "07:00", end: "15:30", note: "Feiertagsdienst Pflege" },
    { id: "hol-5", date: "2027-01-01", employeeId: "bz-aw-1", hospitalId: "lkh-bregenz", type: "normal", start: "07:00", end: "15:30", note: "Feiertagsdienst AWR" },
    { id: "hol-6", date: "2027-01-06", employeeId: "bz-aw-3", hospitalId: "lkh-bregenz", type: "normal", start: "07:00", end: "15:30", note: "Feiertagsdienst AWR" }
  ];
  shifts.push(...preShifts);

  // Temporärer State zum KA-AZG-geprüften Auffüllen
  const draftState = { hospitals, rules, customHolidays, employees, slots, shifts, wishes: [] };
  let shCounter = 1;

  // Zählt vergebene Schichten pro Mitarbeiter für faire Rotation + bewusste freie Reststunden
  const empShiftCount = new Map(employees.map(e => [e.id, 0]));
  for (const s of shifts) {
    if (!["urlaub", "za", "krankenstand", "fortbildung"].includes(s.type)) {
      empShiftCount.set(s.employeeId, (empShiftCount.get(s.employeeId) || 0) + 1);
    }
  }

  // Diese Mitarbeiter halten wir leicht niedriger belegt, damit klar erkennbare offene Rest-Sollstunden bleiben
  const underUtilizedIds = new Set(["bz-oa-4", "bz-oa-5", "bz-fa-4", "bz-aa-4", "bz-dg-5", "bz-aw-3"]);

  function assignRoleShifts(dateStr, hospitalId, role, count, type, start, end, requiredSkill = "", note = "") {
    const pool = employees.filter(e => e.stammhausId === hospitalId && e.jobType === role);
    let assigned = 0;

    // Sortierung: niedrigere Schichtzahl zuerst (underUtilized nach hinten schieben!)
    const ordered = [...pool].sort((a, b) => {
      const aPen = underUtilizedIds.has(a.id) ? 8 : 0;
      const bPen = underUtilizedIds.has(b.id) ? 8 : 0;
      return (empShiftCount.get(a.id) + aPen) - (empShiftCount.get(b.id) + bPen);
    });

    for (const emp of ordered) {
      if (assigned >= count) break;
      const cand = {
        id: `sh-jan-${shCounter}`,
        date: dateStr,
        employeeId: emp.id,
        hospitalId,
        type,
        start,
        end,
        requiredSkill: requiredSkill || undefined,
        note,
        activations: []
      };
      const ev = evaluateShiftPlacement(draftState, cand);
      if (ev.hardErrors.length === 0) {
        shifts.push(cand);
        shCounter++;
        empShiftCount.set(emp.id, (empShiftCount.get(emp.id) || 0) + (type === "24h" ? 3 : 1));
        assigned++;
      }
    }
  }

  // Exakte Ziel-Anpassungen (3 Gaps & 5 Überschuss-Tage)
  const gapOverrides = {
    "2027-01-12|FA Anästhesie": 1,     // Gap 1: 1/2 (-1)
    "2027-01-19|DGKP Anästhesie": 2,   // Gap 2: 2/3 (-1)
    "2027-01-28|FA Anästhesie": 1      // Gap 3: 1/2 (-1)
  };
  const overOverrides = {
    "2027-01-08|OA Anästhesie": 2,     // Überschuss 1: 2/1 (+1)
    "2027-01-14|FA Anästhesie": 3,     // Überschuss 2: 3/2 (+1)
    "2027-01-15|DGKP Anästhesie": 4,   // Überschuss 3: 4/3 (+1)
    "2027-01-21|AA Anästhesie": 2,     // Überschuss 4: 2/1 (+1)
    "2027-01-26|DGKP Anästhesie": 4    // Überschuss 5: 4/3 (+1)
  };

  const monthDates = getMonthDates(ym);
  for (const dateStr of monthDates) {
    const wd = parseLocalDate(dateStr).getDay();
    const isWeekend = wd === 0 || wd === 6;
    const isHol = getHolidayInfo(dateStr, customHolidays).isHoliday;

    if (isWeekend) {
      assignRoleShifts(dateStr, "lkh-bregenz", "OA Anästhesie", 1, "24h", "08:00", "08:00", "Notarzt", "24h-WE-Notarztdienst");
      assignRoleShifts(dateStr, "lkh-bregenz", "DGKP Anästhesie", 1, "normal", "07:00", "15:30", "", "WE-Tagdienst Pflege");
      assignRoleShifts(dateStr, "lkh-bregenz", "DGKP Aufwachraum / Intensiv", 1, "normal", "07:00", "15:30", "", "WE-AWR / Intensiv");
    } else if (!isHol) {
      const rolesCfg = [
        { role: "OA Anästhesie", base: 1, start: "08:00", end: "16:30" },
        { role: "FA Anästhesie", base: 2, start: "07:30", end: "16:00" },
        { role: "AA Anästhesie", base: 1, start: "07:30", end: "16:00" },
        { role: "DGKP Anästhesie", base: 3, start: "07:00", end: "15:30" },
        { role: "DGKP Aufwachraum / Intensiv", base: 1, start: "07:00", end: "15:30" }
      ];
      for (const cfg of rolesCfg) {
        const key = `${dateStr}|${cfg.role}`;
        const needed = gapOverrides[key] ?? overOverrides[key] ?? cfg.base;
        const note = gapOverrides[key]
          ? ""
          : overOverrides[key]
          ? "Überschuss-Reserve (Ausleih-Potenzial)"
          : "";
        assignRoleShifts(dateStr, "lkh-bregenz", cfg.role, needed, "normal", cfg.start, cfg.end, "", note);
      }

      // Partner-Spitäler (für anonyme Verbund-Matrix: zeigt mal ±0, mal +1, mal freie Ressourcen)
      if (dateStr === "2027-01-12" || dateStr === "2027-01-19" || dateStr === "2027-01-20") {
        // KH Dornbirn hat am 12.01. einen OA-Dienst (frei oder besetzt)
        assignRoleShifts(dateStr, "kh-dornbirn", "OA Anästhesie", 1, "normal", "07:30", "16:00", "", "OP-Leitung Dornbirn");
      }
      if (dateStr !== "2027-01-28" && dateStr !== "2027-01-12") {
        assignRoleShifts(dateStr, "lkh-hohenems", "FA Anästhesie", 1, "normal", "07:30", "16:00", "", "Tagesklinik Hohenems");
      }
    }
  }

  // Besonderheiten: 1 Soll-/Ist-Abweichung & 1 Rufbereitschaft mit Realeinsatz & 1 Verleihung
  const sampleMod = shifts.find(s => s.date === "2027-01-07" && s.employeeId.startsWith("bz-fa-"));
  if (sampleMod) {
    sampleMod.actual = {
      modified: true,
      cancelled: false,
      start: "07:30",
      end: "17:30",
      extraMinutes: 0,
      reason: "Akut-Verlängerung Saal 3 (+1,5 h)"
    };
    sampleMod.note = "Soll/Ist-Abgleich: Akut-OP";
  }

  // Rufbereitschaft mit Realeinsatz für einen KA-AZG-konform freien OA
  for (const candDate of ["2027-01-25", "2027-01-27", "2027-01-22", "2027-01-13"]) {
    let placedRb = false;
    for (const emp of bregenzEmployees.filter(e => e.jobType === "OA Anästhesie")) {
      const rbCand = {
        id: "sh-rb-1",
        date: candDate,
        employeeId: emp.id,
        hospitalId: "lkh-bregenz",
        type: "rufbereitschaft",
        start: "16:00",
        end: "23:00",
        note: "Rufbereitschaft mit Notfall-Einsatz",
        activations: [{ id: "act-jan-1", date: candDate, start: "19:30", end: "21:30", note: "Notfall-Sectio" }]
      };
      if (evaluateShiftPlacement(draftState, rbCand).hardErrors.length === 0) {
        shifts.push(rbCand);
        placedRb = true;
        break;
      }
    }
    if (placedRb) break;
  }

  // 2 Verleihungen zwischen Spitälern (an Tagen ohne Überlappung)
  shifts.push(
    {
      id: "sh-loan-1",
      date: "2027-01-27",
      employeeId: "do-dg-1",
      hospitalId: "lkh-bregenz",
      type: "normal",
      start: "07:00",
      end: "15:30",
      note: "Verleihung KH Dornbirn → LKH Bregenz"
    },
    {
      id: "sh-loan-2",
      date: "2027-01-29",
      employeeId: "he-dg-1",
      hospitalId: "lkh-bregenz",
      type: "normal",
      start: "07:00",
      end: "15:30",
      note: "Verleihung LKH Hohenems → LKH Bregenz"
    }
  );
  // Korrektur: Auf 27.01. und 29.01. ist dadurch nicht unbeabsichtigt 4/3 → je 1 Bregenz-DGKP entfernen, damit exakt 3 Gaps & 5 Überschuss bleiben!
  for (const d of ["2027-01-27", "2027-01-29"]) {
    const idx = shifts.findIndex(s => s.date === d && s.hospitalId === "lkh-bregenz" && s.employeeId.startsWith("bz-dg-"));
    if (idx !== -1) shifts.splice(idx, 1);
  }

  // 3 Ressourcen-Anfragen im Spital-Verbund
  const resourceRequests = [
    {
      id: "req-1",
      createdAt: "2026-12-20T09:15:00.000Z",
      requestingHospitalId: "lkh-bregenz",
      targetHospitalId: "kh-dornbirn",
      date: "2027-01-12",
      slotName: "OP-Tagdienst FA",
      shiftType: "normal",
      start: "07:30",
      end: "16:00",
      role: "FA Anästhesie",
      requiredSkill: "",
      status: "offen",
      note: "Deckung FA-Gap am Dienstag wegen Ausfall.",
      assignedEmployeeId: null,
      responseNote: ""
    },
    {
      id: "req-2",
      createdAt: "2026-12-20T10:05:00.000Z",
      requestingHospitalId: "lkh-bregenz",
      targetHospitalId: "lkh-hohenems",
      date: "2027-01-28",
      slotName: "OP-Tagdienst FA",
      shiftType: "normal",
      start: "07:30",
      end: "16:00",
      role: "FA Anästhesie",
      requiredSkill: "",
      status: "offen",
      note: "Kurzfristiger Krankenstand – Anfrage für FA-Vertretung.",
      assignedEmployeeId: null,
      responseNote: ""
    },
    {
      id: "req-3",
      createdAt: "2026-12-19T14:30:00.000Z",
      requestingHospitalId: "kh-dornbirn",
      targetHospitalId: "lkh-bregenz",
      date: "2027-01-15",
      slotName: "Anästhesiepflege OP",
      shiftType: "normal",
      start: "07:00",
      end: "15:30",
      role: "DGKP Anästhesie",
      requiredSkill: "Anästhesie-Sonderausbildung",
      status: "offen",
      note: "Anonyme Matrix zeigt +1 Überschuss in Bregenz – Unterstützung Saal 2 erbeten.",
      assignedEmployeeId: null,
      responseNote: ""
    }
  ];

  return {
    version: "2.3",
    env: "test",
    activeAdminHospitalId: "lkh-bregenz",
    hospitals,
    rules,
    customHolidays,
    employees,
    slots,
    shifts,
    wishes,
    resourceRequests,
    auditLog: [
      {
        id: uid("aud"),
        timestamp: new Date().toISOString(),
        category: "System",
        action: "Testdaten Jänner 2027 geladen",
        details: `LKH Bregenz Anästhesie: 23 Mitarbeiter (+ 6 Partner-MA), Urlaube & ZA aus Dez 2026, 3 Gaps (12./19./28.01.), 5 Überschuss-Tage (08./14./15./21./26.01.) und 3 Ressourcen-Anfragen.`
      }
    ]
  };
}

/**
 * Normalisiert und migriert ältere v0.1/v2.0-Zustände oder Backups sauber auf v2.1.
 */
export function validateAndNormalizeBackup(parsed, targetEnv = "live") {
  if (!parsed || typeof parsed !== "object") {
    throw new Error("Die JSON-Datei enthält kein gültiges Objekt.");
  }
  if (!Array.isArray(parsed.hospitals) || !Array.isArray(parsed.employees) || !parsed.rules) {
    throw new Error("Pflichtfelder fehlen (hospitals, employees oder rules).");
  }

  const defRules = createDefaultRules();
  const r = parsed.rules || {};
  const legacySpecial = Number(r.factorSpecial) || 1.5;

  const normalizedRules = {
    ...defRules,
    ...r,
    singleMaxWeekHoursRegular: Number(r.singleMaxWeekHoursRegular) || 60,
    singleMaxWeekHoursExtended: Number(r.singleMaxWeekHoursExtended || r.singleMaxWeekHours) || 72,
    optOutMaxWeekHours: Number(r.optOutMaxWeekHours) || 55,
    maxConsecutiveWeekends: Number(r.maxConsecutiveWeekends) || 2,
    overtimeThresholdHours: Number.isFinite(Number(r.overtimeThresholdHours)) ? Number(r.overtimeThresholdHours) : 10,
    weeklyFullTimeHours: Number(r.weeklyFullTimeHours) || 40,
    fullTimeMonthlyHours: Number(r.fullTimeMonthlyHours) || 173,
    targetHoursMode: ["calendar", "fixed_minus_holidays", "fixed_raw"].includes(r.targetHoursMode)
      ? r.targetHoursMode
      : "calendar",
    fractionalCoverageMode: r.fractionalCoverageMode === "headcount" ? "headcount" : "time_ratio",
    factors: {
      normal: Number(r.factors?.normal) || 1.0,
      night: Number(r.factors?.night) || legacySpecial,
      weekend: Number(r.factors?.weekend) || legacySpecial,
      holiday: Number(r.factors?.holiday) || 2.0,
      overtime: Number(r.factors?.overtime) || 1.5
    },
    breaksByType: {
      ...defRules.breaksByType,
      ...(r.breaksByType || {})
    }
  };

  const hospitals = parsed.hospitals.map(h => ({
    id: h.id || uid("hosp"),
    name: String(h.name || "Spital"),
    department: String(h.department || "")
  }));

  const defaultAdminHosp = hospitals.some(h => h.id === parsed.activeAdminHospitalId)
    ? parsed.activeAdminHospitalId
    : hospitals[0]?.id || "lkh-bregenz";

  const customHolidays = Array.isArray(parsed.customHolidays)
    ? parsed.customHolidays.map(ch => ({
        ...ch,
        reducesTargetHours: ch.reducesTargetHours !== false,
        reductionWeight: ch.reductionWeight !== undefined && ch.reductionWeight !== null ? Number(ch.reductionWeight) : 1.0
      }))
    : structuredClone(DEFAULT_CUSTOM_HOLIDAYS);

  return {
    version: "2.3",
    env: targetEnv,
    activeAdminHospitalId: defaultAdminHosp,
    hospitals,
    rules: normalizedRules,
    customHolidays,
    employees: parsed.employees.map(e => ({
      id: e.id || uid("emp"),
      name: String(e.name || "Unbekannt"),
      short: String(e.short || "??").toUpperCase(),
      stammhausId: e.stammhausId || hospitals[0]?.id || "lkh-bregenz",
      jobType: String(e.jobType || "Facharzt"),
      skills: Array.isArray(e.skills) ? e.skills.filter(Boolean) : [],
      springerHospitalIds: Array.isArray(e.springerHospitalIds)
        ? e.springerHospitalIds.filter(id => id && id !== (e.stammhausId || hospitals[0]?.id))
        : [],
      percent: Number(e.percent) || 100,
      monthlyHours: Number(e.monthlyHours) || 173,
      monthlyHoursManual: Boolean(e.monthlyHoursManual),
      initialZaHours: Number(e.initialZaHours) || 0,
      optOut: Boolean(e.optOut),
      archived: Boolean(e.archived)
    })),
    slots: Array.isArray(parsed.slots)
      ? parsed.slots.map(sl => ({
          id: sl.id || uid("sl"),
          hospitalId: sl.hospitalId,
          weekday: Number(sl.weekday),
          name: String(sl.name || "Dienst"),
          start: String(sl.start || "07:30"),
          end: String(sl.end || "16:00"),
          jobType: String(sl.jobType || "Facharzt"),
          requiredSkill: String(sl.requiredSkill || ""),
          target: Math.max(0.25, Number(sl.target) || 1),
          isStandby: Boolean(sl.isStandby),
          skipOnHolidays: Boolean(sl.skipOnHolidays)
        }))
      : [],
    shifts: Array.isArray(parsed.shifts)
      ? parsed.shifts.map(s => ({
          ...s,
          id: s.id || uid("sh"),
          note: String(s.note || ""),
          activations: Array.isArray(s.activations) ? s.activations : []
        }))
      : [],
    wishes: Array.isArray(parsed.wishes) ? parsed.wishes : [],
    resourceRequests: Array.isArray(parsed.resourceRequests) ? parsed.resourceRequests : [],
    auditLog: Array.isArray(parsed.auditLog) ? parsed.auditLog : []
  };
}

class StateStore {
  constructor() {
    this.env = this._readEnv();
    this.theme = this._readTheme();
    this.state = this._loadEnvState(this.env);
  }

  _readEnv() {
    try {
      const saved = localStorage.getItem(ENV_STORAGE_KEY);
      return saved === "test" ? "test" : "live";
    } catch {
      return "live";
    }
  }

  _readTheme() {
    try {
      const saved = localStorage.getItem(THEME_STORAGE_KEY);
      if (saved === "dark" || saved === "light") return saved;
      return "light";
    } catch {
      return "light";
    }
  }

  _getStorageKey(env) {
    return env === "test" ? TEST_STORAGE_KEY : LIVE_STORAGE_KEY;
  }

  _loadEnvState(env) {
    const key = this._getStorageKey(env);
    try {
      const raw = localStorage.getItem(key);
      if (!raw) {
        const fresh = env === "test" ? createTestSeedState(DEFAULT_TEST_MONTH) : createCleanLiveState();
        localStorage.setItem(key, JSON.stringify(fresh));
        return fresh;
      }
      const parsed = JSON.parse(raw);
      return validateAndNormalizeBackup(parsed, env);
    } catch {
      const fresh = env === "test" ? createTestSeedState(DEFAULT_TEST_MONTH) : createCleanLiveState();
      try {
        localStorage.setItem(key, JSON.stringify(fresh));
      } catch {
        // Storage quota / private mode
      }
      return fresh;
    }
  }

  save() {
    this.state.env = this.env;
    const key = this._getStorageKey(this.env);
    localStorage.setItem(key, JSON.stringify(this.state));
  }

  setEnv(newEnv) {
    const normalized = newEnv === "test" ? "test" : "live";
    if (normalized === this.env) return this.state;
    this.env = normalized;
    localStorage.setItem(ENV_STORAGE_KEY, normalized);
    this.state = this._loadEnvState(normalized);
    return this.state;
  }

  setTheme(newTheme) {
    const normalized = newTheme === "dark" ? "dark" : "light";
    this.theme = normalized;
    localStorage.setItem(THEME_STORAGE_KEY, normalized);
    return this.theme;
  }

  setAdminHospital(hospitalId) {
    if (!this.state.hospitals.some(h => h.id === hospitalId)) return;
    this.state.activeAdminHospitalId = hospitalId;
    this.save();
  }

  resetTestEnvironment(targetYm = DEFAULT_TEST_MONTH) {
    const fresh = createTestSeedState(targetYm);
    localStorage.setItem(TEST_STORAGE_KEY, JSON.stringify(fresh));
    if (this.env === "test") {
      this.state = fresh;
    }
    return fresh;
  }

  replaceCurrentState(normalizedState, reason = "JSON-Backup importiert") {
    this.state = {
      ...normalizedState,
      env: this.env
    };
    this.logAudit(
      "Backup",
      reason,
      `Datenbestand in ${this.env.toUpperCase()}-Umgebung übernommen (${this.state.employees.length} MA, ${this.state.shifts.length} Dienste, ${this.state.resourceRequests.length} Anfragen).`,
      false
    );
    this.save();
  }

  logAudit(category, action, details, autoSave = false) {
    if (!Array.isArray(this.state.auditLog)) this.state.auditLog = [];
    this.state.auditLog.unshift({
      id: uid("aud"),
      timestamp: new Date().toISOString(),
      category: String(category || "Plan"),
      action: String(action || "Änderung"),
      details: String(details || "")
    });
    if (this.state.auditLog.length > 400) {
      this.state.auditLog.length = 400;
    }
    if (autoSave) this.save();
  }
}

export const store = new StateStore();
