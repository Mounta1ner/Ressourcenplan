/**
 * js/ui.js
 * Vollständiger UI-Controller für Ressourcenplan Vorarlberg v2.1.
 * Enthält u. a. Übersicht & Gap, anonyme Fremdspital-Datenschutzansicht,
 * Ressourcen-Anfragen, Drag & Drop, Verschieben/Tauschen, Serien-Erstellung/Kopieren,
 * Feiertags-Sollreduktion und offene Reststunden-Übersicht.
 */

import { generateAutoScheduleProposal } from "./autoscheduler.js";
import {
  downloadEmployeeImportTemplate,
  exportElementAsPng,
  exportEmployeeIcs,
  exportJsonBackup,
  exportWorkbookXlsx,
  parseBackupFile,
  parseEmployeeImportFile
} from "./exports.js";
import {
  computeEmployeeMonthlyTarget,
  computeMonthlyHolidayTargetSummary,
  getHolidayInfo,
  getHolidaysForYear
} from "./holidays.js";
import {
  buildSickRescuePlan,
  computeCrossHospitalAvailability,
  computeEmployeeMonthlyReport,
  computeLoanReport,
  computeSlotCoverage,
  evaluateScheduleConflicts,
  evaluateShiftMove,
  evaluateShiftPlacement,
  evaluateShiftSwap,
  findInternalCandidatesForRequest,
  findReplacements
} from "./ka-azg.js";
import { DEFAULT_TEST_MONTH, LIVE_STORAGE_KEY, TEST_STORAGE_KEY, store } from "./state.js";
import { calculateShiftValuation } from "./timeslices.js";
import {
  ABSENCE_TYPES,
  SHIFT_TYPES,
  WEEKDAYS_LONG,
  WEEKDAYS_SHORT,
  addDays,
  escapeHtml,
  formatDateDE,
  formatDateShortDE,
  formatHours,
  formatSignedHours,
  formatTimestampDE,
  getCalendarWeeksForMonth,
  getCurrentYearMonth,
  getEffectiveShiftMeta,
  getMonthDates,
  getMonthLabelDE,
  getMonthSelectOptions,
  getMonthWeeks,
  getWeekLabel,
  parseLocalDate,
  round2,
  shiftYearMonth,
  uid
} from "./utils.js";

// UI-Sitzungszustand
let activeTab = "plan";
let selectedMonth = store.env === "test" ? DEFAULT_TEST_MONTH : getCurrentYearMonth();
let planViewMode = "month"; // "matrix" | "calendar_weeks" | "month" | "week"
let planFilter = "all"; // "all" | "gaps" | "over" | "conflicts"
let planRoleFilter = "";
let matrixPaintBrush = "inspect"; // "inspect" | "normal" | "24h" | "nacht" | "rufbereitschaft" | "urlaub" | "za" | "seminar" | "krankenstand" | "delete"
let lastAutoProposal = null;
let lastSickRescue = null;
let activeDetailShiftId = null;
let activeRequestId = null;
let pendingImportPayload = null;
let expandedReportEmpIds = new Set();
let lastSwapCheck = null;
let lastMoveCheck = null;
let finderIgnoreShiftIds = [];
let draggingShiftId = null;

// ---------- Helfer ----------
const $ = id => document.getElementById(id);

function getAdminHospitalId() {
  const id = store.state.activeAdminHospitalId;
  if (store.state.hospitals.some(h => h.id === id)) return id;
  return store.state.hospitals[0]?.id || "";
}

function getHospitalName(id) {
  return store.state.hospitals.find(h => h.id === id)?.name || "Unbekannt";
}

function getEmployeeById(id) {
  return store.state.employees.find(e => e.id === id) || null;
}

function showToast(message, type = "ok") {
  const container = $("toastContainer");
  if (!container) return;
  const el = document.createElement("div");
  el.className = `toast toast-${type}`;
  el.textContent = message;
  container.appendChild(el);
  setTimeout(() => el.remove(), 4000);
}

function openModal(id) {
  $(id)?.classList.add("open");
}

function closeModal(id) {
  $(id)?.classList.remove("open");
}

function parseSkillsInput(raw) {
  return String(raw || "")
    .split(",")
    .map(s => s.trim())
    .filter(Boolean);
}

function getCheckedWeekdays(selector) {
  return Array.from(document.querySelectorAll(selector))
    .filter(cb => cb.checked)
    .map(cb => Number(cb.value));
}

function setCheckedWeekdays(selector, values) {
  const set = new Set(values.map(Number));
  document.querySelectorAll(selector).forEach(cb => {
    cb.checked = set.has(Number(cb.value));
  });
}

function applyWeekdayPreset(target, preset) {
  const sel = target === "slot" ? ".slot-wd-cb" : target === "copy" ? ".copy-wd-cb" : ".shift-wd-cb";
  if (preset === "mofr") setCheckedWeekdays(sel, [1, 2, 3, 4, 5]);
  else if (preset === "saso") setCheckedWeekdays(sel, [6, 0]);
  else setCheckedWeekdays(sel, [1, 2, 3, 4, 5, 6, 0]);
}

function enumerateDatesByWeekdays(startYmd, endYmd, weekdays, skipHolidays = true) {
  if (!startYmd) return [];
  const finalEnd = endYmd && endYmd >= startYmd ? endYmd : startYmd;
  const isSingle = finalEnd === startYmd;
  const allowed = new Set(weekdays.length ? weekdays.map(Number) : [0, 1, 2, 3, 4, 5, 6]);
  const dates = [];
  let cur = startYmd;
  let guard = 0;
  while (cur <= finalEnd && guard < 370) {
    guard++;
    const wd = parseLocalDate(cur).getDay();
    const hol = getHolidayInfo(cur, store.state.customHolidays || []);
    if (isSingle || (allowed.has(wd) && (!skipHolidays || !hol.isHoliday))) {
      dates.push(cur);
    }
    cur = addDays(cur, 1);
  }
  return dates;
}

function applyTheme(theme) {
  const t = theme === "dark" ? "dark" : "light";
  document.documentElement.setAttribute("data-theme", t);
  $("btnThemeLight")?.classList.toggle("active", t === "light");
  $("btnThemeDark")?.classList.toggle("active", t === "dark");
}

function applyEnvChrome(env) {
  const e = env === "test" ? "test" : "live";
  const label = e.toUpperCase();
  document.body.setAttribute("data-env", e);
  $("btnEnvLive")?.classList.toggle("active", e === "live");
  $("btnEnvTest")?.classList.toggle("active", e === "test");
  if ($("topbarEnvBadge")) $("topbarEnvBadge").textContent = label;
  if ($("backupEnvLabel")) $("backupEnvLabel").textContent = label;
  if ($("backupStorageKey")) $("backupStorageKey").textContent = e === "test" ? TEST_STORAGE_KEY : LIVE_STORAGE_KEY;
  if ($("auditEnvLabel")) $("auditEnvLabel").textContent = label;
  if ($("footerEnvInfo")) {
    $("footerEnvInfo").textContent =
      e === "test"
        ? "Aktive Umgebung: TEST (LKH Bregenz Anästhesie, Jänner 2027, getrennt von Live)"
        : "Aktive Umgebung: LIVE (Produktiver Plan)";
  }
}

function switchTab(tabName) {
  activeTab = tabName;
  document.querySelectorAll(".tab").forEach(btn => {
    btn.classList.toggle("active", btn.dataset.tab === tabName);
  });
  document.querySelectorAll(".tab-panel").forEach(panel => {
    panel.classList.toggle("active", panel.id === `tab-${tabName}`);
  });
  renderAll();
}

function populateMonthSelects(ym) {
  const centerYm = getCurrentYearMonth();
  const options = getMonthSelectOptions(centerYm, ym);
  const optsHtml = options
    .map(o => `<option value="${escapeHtml(o.value)}">${escapeHtml(o.label)}${o.isCurrent ? " (aktuell)" : ""}</option>`)
    .join("");

  ["planMonthInput", "reportMonthInput", "reqMonthInput", "autoPlanMonth"].forEach(id => {
    const el = $(id);
    if (!el) return;
    el.innerHTML = optsHtml;
    el.value = id === "autoPlanMonth" ? shiftYearMonth(ym, 1) : ym;
  });

  if ($("planMonthDisplay")) $("planMonthDisplay").textContent = getMonthLabelDE(ym);
}

function syncMonthInputs(ym) {
  selectedMonth = ym;
  populateMonthSelects(ym);
  if ($("shiftDate") && (!$("shiftDate").value || !$("shiftDate").value.startsWith(ym))) $("shiftDate").value = `${ym}-01`;
  if ($("wishDate") && (!$("wishDate").value || !$("wishDate").value.startsWith(ym))) $("wishDate").value = `${ym}-01`;
  if ($("reqDate") && (!$("reqDate").value || !$("reqDate").value.startsWith(ym))) $("reqDate").value = `${ym}-01`;
}

function renderSpringerCheckboxes(selectedIds = []) {
  const container = $("empSpringerHospitals");
  if (!container) return;
  const stammId = $("empHospital").value;
  const selSet = new Set(selectedIds);
  const others = store.state.hospitals.filter(h => h.id !== stammId);
  if (!others.length) {
    container.innerHTML = `<span class="muted" style="font-size:0.78rem;">Keine weiteren Spitäler angelegt.</span>`;
    return;
  }
  container.innerHTML = others
    .map(h => `<label class="wd-pill"><input type="checkbox" class="emp-springer-cb" value="${escapeHtml(h.id)}" ${selSet.has(h.id) ? "checked" : ""} /> ${escapeHtml(h.name)}</label>`)
    .join("");
}

function getSelectedSpringerIds() {
  return Array.from(document.querySelectorAll(".emp-springer-cb"))
    .filter(cb => cb.checked)
    .map(cb => cb.value);
}

function getShiftColorClass(type) {
  if (type === "normal") return "type-normal";
  if (type === "nacht") return "type-nacht";
  if (type === "24h" || type === "25h") return "type-24h";
  if (type === "rufbereitschaft") return "type-rb";
  if (type === "urlaub") return "type-urlaub";
  if (type === "za") return "type-za";
  if (type === "krankenstand") return "type-krank";
  if (type === "seminar" || type === "fortbildung" || type === "bildungsurlaub") return "type-seminar";
  return "type-other";
}

function getKnownRoles() {
  const set = new Set();
  for (const e of store.state.employees || []) {
    if (e.jobType) set.add(e.jobType);
  }
  for (const sl of store.state.slots || []) {
    if (sl.jobType) set.add(sl.jobType);
  }
  if (set.size === 0) {
    ["OA Anästhesie", "FA Anästhesie", "AA Anästhesie", "DGKP Anästhesie", "DGKP Aufwachraum / Intensiv"].forEach(r => set.add(r));
  }
  return Array.from(set).sort((a, b) => a.localeCompare(b));
}

function renderSlotRoleMatrix(prefillMap = {}) {
  const container = $("slotRoleMatrix");
  if (!container) return;
  const roles = new Set([...getKnownRoles(), ...Object.keys(prefillMap || {})]);
  container.innerHTML = Array.from(roles)
    .sort((a, b) => a.localeCompare(b))
    .map(role => {
      const val = prefillMap[role] !== undefined && prefillMap[role] !== null ? prefillMap[role] : "";
      return `
        <div class="slot-role-item">
          <label>
            <span>${escapeHtml(role)}</span>
            <input type="number" class="slot-role-target-input" data-role="${escapeHtml(role)}" min="0" max="50" step="0.25" value="${escapeHtml(val)}" placeholder="0" />
          </label>
        </div>
      `;
    })
    .join("");
}

function renderPlanRoleFilterBar(roles) {
  const bar = $("planRoleFilterBar");
  if (!bar) return;
  if (!roles.length) { bar.innerHTML = ""; return; }
  bar.innerHTML = `
    <span class="muted" style="font-size:0.75rem;font-weight:700;margin-right:0.2rem;">Rolle:</span>
    <button type="button" class="role-pill ${planRoleFilter === "" ? "active" : ""}" data-role-filter="">Alle (${roles.length})</button>
    ${roles.map(r => `<button type="button" class="role-pill ${planRoleFilter === r ? "active" : ""}" data-role-filter="${escapeHtml(r)}">${escapeHtml(r)}</button>`).join("")}
  `;
}

function renderMatrixPaintBar() {
  const bar = $("matrixPaintBar");
  if (!bar) return;
  const brushes = [
    { id: "inspect", label: "👆 Details", cls: "" },
    { id: "normal", label: "T Tag", cls: "type-normal" },
    { id: "24h", label: "24 24h", cls: "type-24h" },
    { id: "nacht", label: "N Nacht", cls: "type-nacht" },
    { id: "rufbereitschaft", label: "RB Rufb.", cls: "type-rb" },
    { id: "urlaub", label: "U Urlaub", cls: "type-urlaub" },
    { id: "za", label: "ZA", cls: "type-za" },
    { id: "seminar", label: "Sem", cls: "type-seminar" },
    { id: "krankenstand", label: "KS Krank", cls: "type-krank" },
    { id: "delete", label: "🗑 Löschen", cls: "" }
  ];
  bar.innerHTML = `
    <strong style="color:var(--petrol);margin-right:0.2rem;">Quick-Paint:</strong>
    ${brushes.map(b => `<button type="button" class="paint-btn ${b.cls} ${matrixPaintBrush === b.id ? "active" : ""}" data-paint-brush="${b.id}">${b.label}</button>`).join("")}
  `;
}

// ---------- Initialisierung ----------
export function initApp() {
  applyTheme(store.theme);
  applyEnvChrome(store.env);

  const initYm = store.env === "test" ? DEFAULT_TEST_MONTH : getCurrentYearMonth();
  syncMonthInputs(initYm);
  if ($("holidayPreviewYear")) $("holidayPreviewYear").value = initYm.slice(0, 4);

  bindGlobalEvents();
  renderAll();
  updateShiftFormFieldVisibility();
  updateShiftLivePreview();
}

// ---------- Event-Binding ----------
function bindGlobalEvents() {
  // Admin-Haus-Perspektive
  $("adminHospitalSelect").addEventListener("change", () => {
    store.setAdminHospital($("adminHospitalSelect").value);
    $("planHospitalSelect").value = getAdminHospitalId();
    $("shiftHospital").value = getAdminHospitalId();
    renderAll();
    updateShiftLivePreview();
    showToast(`Admin-Perspektive: ${getHospitalName(getAdminHospitalId())}`, "ok");
  });

  $("btnSwitchToOwnHospital").addEventListener("click", () => {
    $("planHospitalSelect").value = getAdminHospitalId();
    renderPlan();
  });

  // Topbar: Live / Test Toggle
  $("btnEnvLive").addEventListener("click", () => switchEnvironment("live"));
  $("btnEnvTest").addEventListener("click", () => switchEnvironment("test"));
  $("btnSwitchToLiveQuick").addEventListener("click", () => switchEnvironment("live"));
  $("btnGoToTestFromEmpty").addEventListener("click", () => switchEnvironment("test"));
  $("btnGoToEmployeesFromEmpty").addEventListener("click", () => switchTab("employees"));
  $("btnGoToOverviewFromEmpty").addEventListener("click", () => switchTab("overview"));

  // Übersicht & Gap Schnellbuttons
  $("btnOverviewOpenTest").addEventListener("click", () => {
    switchEnvironment("test");
    switchTab("plan");
  });
  $("btnOverviewOpenPlan").addEventListener("click", () => switchTab("plan"));
  $("btnOverviewOpenRequests").addEventListener("click", () => switchTab("requests"));

  // Testdaten zurücksetzen (betrifft AUSSCHLIESSLICH Test)
  $("btnResetTestData").addEventListener("click", () => {
    if (!confirm("Test-Umgebung auf den frischen Jänner-2027-Anästhesie-Plan (LKH Bregenz, 23 MA) zurücksetzen? Die LIVE-Umgebung bleibt unberührt.")) {
      return;
    }
    store.resetTestEnvironment(DEFAULT_TEST_MONTH);
    syncMonthInputs(DEFAULT_TEST_MONTH);
    renderAll();
    updateShiftLivePreview();
    showToast("Testdaten Jänner 2027 wurden zurückgesetzt (Live unverändert).", "warn");
  });

  // Hell / Dunkel Toggle
  $("btnThemeLight").addEventListener("click", () => {
    store.setTheme("light");
    applyTheme("light");
  });
  $("btnThemeDark").addEventListener("click", () => {
    store.setTheme("dark");
    applyTheme("dark");
  });

  // Navigation Tabs
  document.querySelectorAll(".tab").forEach(btn => {
    btn.addEventListener("click", () => switchTab(btn.dataset.tab));
  });

  // Wochentags-Presets & Tab-Schnellsprünge (Event-Delegation)
  document.addEventListener("click", e => {
    const jumpBtn = e.target.closest("[data-jump-tab]");
    if (jumpBtn) {
      switchTab(jumpBtn.dataset.jumpTab);
      window.scrollTo({ top: 0, behavior: "smooth" });
      return;
    }
    const presetBtn = e.target.closest("[data-wd-preset]");
    if (presetBtn) {
      const [target, preset] = presetBtn.dataset.wdPreset.split(":");
      applyWeekdayPreset(target, preset);
      if (target === "shift") updateShiftLivePreview();
    }
  });

  // Modal schließen
  document.querySelectorAll("[data-close-modal]").forEach(btn => {
    btn.addEventListener("click", () => closeModal(btn.dataset.closeModal));
  });
  document.querySelectorAll(".modal-backdrop").forEach(bd => {
    bd.addEventListener("click", e => {
      if (e.target === bd) bd.classList.remove("open");
    });
  });

  // Plan-Toolbar
  $("planHospitalSelect").addEventListener("change", () => {
    renderPlan();
    updateShiftLivePreview();
  });

  const handleMonthChange = sourceId => {
    const val = $(sourceId).value;
    if (!val) return;
    syncMonthInputs(val);
    if ($("holidayPreviewYear")) $("holidayPreviewYear").value = val.slice(0, 4);
    populateWeekSelect();
    renderAll();
    updateShiftLivePreview();
  };
  $("planMonthInput").addEventListener("change", () => handleMonthChange("planMonthInput"));
  $("reportMonthInput").addEventListener("change", () => handleMonthChange("reportMonthInput"));
  $("reqMonthInput").addEventListener("change", () => handleMonthChange("reqMonthInput"));

  $("reqRoleFilter").addEventListener("change", renderRequestsTab);

  // Ansichts-Umschalter (Kalenderwochen / Tagesliste / Einzelwoche – synchron in Toolbar & Plan-Kopf)
  document.addEventListener("click", e => {
    const viewBtn = e.target.closest("[data-plan-view]");
    if (!viewBtn) return;
    planViewMode = viewBtn.dataset.planView;
    document.querySelectorAll("[data-plan-view]").forEach(b => {
      b.classList.toggle("active", b.dataset.planView === planViewMode);
    });
    const isWeek = planViewMode === "week";
    $("planWeekWrap").hidden = !isWeek;
    if (isWeek) populateWeekSelect();
    renderPlan();
  });
  $("planWeekSelect").addEventListener("change", renderPlan);

  // Monats-Stepper direkt vor dem Dienstplan
  $("btnPlanPrevMonth").addEventListener("click", () => {
    const prev = shiftYearMonth(selectedMonth, -1);
    syncMonthInputs(prev);
    if ($("holidayPreviewYear")) $("holidayPreviewYear").value = prev.slice(0, 4);
    populateWeekSelect();
    renderAll();
    updateShiftLivePreview();
  });
  $("btnPlanNextMonth").addEventListener("click", () => {
    const next = shiftYearMonth(selectedMonth, 1);
    syncMonthInputs(next);
    if ($("holidayPreviewYear")) $("holidayPreviewYear").value = next.slice(0, 4);
    populateWeekSelect();
    renderAll();
    updateShiftLivePreview();
  });

  // Klickbare KPI-Filter (Gaps / Überschuss / Konflikte)
  $("planKpiGrid").addEventListener("click", e => {
    const card = e.target.closest("[data-kpi-filter]");
    if (!card) return;
    const f = card.dataset.kpiFilter;
    planFilter = planFilter === f ? "all" : f;
    renderPlan();
  });
  $("btnClearPlanFilter").addEventListener("click", () => {
    planFilter = "all";
    renderPlan();
  });

  // Auto-Vorschlag Modal
  $("btnOpenAutoPlan").addEventListener("click", () => {
    const adminHosp = getAdminHospitalId();
    $("autoPlanHospitalDisplay").value = getHospitalName(adminHosp);
    populateMonthSelects(selectedMonth);
    $("autoPlanMonth").value = shiftYearMonth(selectedMonth, 1);
    $("autoPlanResult").innerHTML = `<div class="alert alert-info">Klicken Sie auf <strong>„Vorschlag berechnen“</strong>, um einen KA-AZG-geprüften Planvorschlag inkl. Vormonats-Ruhezeiten, Urlauben, Seminaren und Ausgleichs-Iterationen zu erzeugen.</div>`;
    $("btnApplyAutoPlan").disabled = true;
    lastAutoProposal = null;
    openModal("modalAutoPlan");
  });

  $("autoPlanForm").addEventListener("submit", e => {
    e.preventDefault();
    const targetYm = $("autoPlanMonth").value;
    const adminHosp = getAdminHospitalId();
    const proposal = generateAutoScheduleProposal(store.state, adminHosp, targetYm, {
      replaceExistingAuto: $("autoPlanReplaceOld").checked,
      respectWishes: $("autoPlanRespectWishes").checked,
      capAtMonthlyTarget: $("autoPlanCapTarget").checked,
      maxRebalanceIterations: Number($("autoPlanIterations").value) || 3
    });
    lastAutoProposal = proposal;

    const st = proposal.stats;
    $("autoPlanResult").innerHTML = `
      <div class="auto-plan-stats">
        <div class="kpi-card kpi-ok">
          <span class="kpi-label">Vorgeschlagene Dienste</span>
          <span class="kpi-value">${st.createdCount}</span>
          <span class="kpi-sub">für ${escapeHtml(getMonthLabelDE(targetYm))}</span>
        </div>
        <div class="kpi-card">
          <span class="kpi-label">Ziel-Abdeckung</span>
          <span class="kpi-value">${st.filledSlots}/${st.totalRequiredSlots}</span>
          <span class="kpi-sub">${st.partialSlots} teilbesetzt</span>
        </div>
        <div class="kpi-card ${st.zeroCoveredSlots === 0 ? "kpi-ok" : "kpi-warn"}">
          <span class="kpi-label">Komplett unbesetzt (0)</span>
          <span class="kpi-value">${st.zeroCoveredSlots}</span>
          <span class="kpi-sub">${st.rebalanceMoves}× umverteilt</span>
        </div>
        <div class="kpi-card ${st.hardConflictsInProposal === 0 ? "kpi-ok" : "kpi-danger"}">
          <span class="kpi-label">KA-AZG-Verstöße</span>
          <span class="kpi-value">${st.hardConflictsInProposal}</span>
          <span class="kpi-sub">${st.prevMonthShiftsConsidered} Vormonat geprüft</span>
        </div>
      </div>
      <div class="alert alert-info">
        ${proposal.notes.map(n => `<span>• ${escapeHtml(n)}</span>`).join("")}
      </div>
      <h3 class="mt-2">Auslastung je Mitarbeiter im Vorschlag (${escapeHtml(getMonthLabelDE(targetYm))})</h3>
      <div class="table-wrap">
        <table>
          <thead><tr><th>Mitarbeiter</th><th>Rolle</th><th>Eff. Soll</th><th>Dienste (neu)</th><th>Wertung gesamt</th><th>Offen</th></tr></thead>
          <tbody>
            ${proposal.employeeSummary
              .map(row => `
                <tr>
                  <td><strong>${escapeHtml(row.employee.short)}</strong> ${escapeHtml(row.employee.name)}</td>
                  <td>${escapeHtml(row.employee.jobType)}</td>
                  <td>${formatHours(row.effectiveTarget)}</td>
                  <td>${row.proposedCount}</td>
                  <td><strong>${formatHours(row.plannedWeighted)}</strong></td>
                  <td>${row.remaining > 0 ? formatHours(row.remaining) : "–"}</td>
                </tr>
              `)
              .join("")}
          </tbody>
        </table>
      </div>
    `;
    $("btnApplyAutoPlan").disabled = proposal.proposedShifts.length === 0;
  });

  $("btnApplyAutoPlan").addEventListener("click", () => {
    if (!lastAutoProposal) return;
    const { targetYm, hospitalId, proposedShifts, stats } = lastAutoProposal;
    if ($("autoPlanReplaceOld").checked) {
      store.state.shifts = store.state.shifts.filter(
        s => !(s.hospitalId === hospitalId && s.date.startsWith(targetYm) && s.autoGenerated)
      );
    }
    store.state.shifts.push(...proposedShifts);
    store.logAudit(
      "Dienstplan",
      "Auto-Vorschlag übernommen",
      `${getHospitalName(hospitalId)} · ${getMonthLabelDE(targetYm)} · ${stats.createdCount} Dienste (Abdeckung ${stats.filledSlots}/${stats.totalRequiredSlots}, ${stats.rebalanceMoves}× Ausgleich, ${stats.hardConflictsInProposal} Hard-Konflikte)`
    );
    store.save();
    closeModal("modalAutoPlan");
    syncMonthInputs(targetYm);
    $("planHospitalSelect").value = hospitalId;
    renderAll();
    showToast(`Auto-Vorschlag für ${getMonthLabelDE(targetYm)} übernommen (${stats.createdCount} Dienste).`);
    lastAutoProposal = null;
  });

  // Offene Reststunden: Klick wählt Mitarbeiter im Formular aus
  $("openHoursList").addEventListener("click", e => {
    const btn = e.target.closest("[data-pick-emp]");
    if (!btn) return;
    $("shiftEmployee").value = btn.dataset.pickEmp;
    $("shiftEntryAccordion").open = true;
    $("shiftEntryAccordion").scrollIntoView({ behavior: "smooth", block: "center" });
    updateShiftLivePreview();
  });

  // Drucken & Exporte
  $("btnPrintPlan").addEventListener("click", () => window.print());

  const handleJsonExport = () => {
    const name = exportJsonBackup(store.state, store.env);
    store.logAudit("Backup", "JSON-Export erstellt", `Datei: ${name}`, true);
    showToast(`JSON-Backup gespeichert: ${name}`);
    renderAudit();
  };
  $("btnExportJson").addEventListener("click", handleJsonExport);
  $("btnExportJson2").addEventListener("click", handleJsonExport);

  const handleJsonImportPick = async e => {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file) return;
    try {
      const result = await parseBackupFile(file, store.env);
      pendingImportPayload = result;
      const envName = store.env === "test" ? "TEST-UMGEBUNG (Beispieldaten)" : "LIVE-UMGEBUNG (Produktivdaten)";
      const envColor = store.env === "test" ? "alert-warn" : "alert-danger";
      $("importConfirmBody").innerHTML = `
        <div class="alert ${envColor}">
          <strong>Achtung – Zielumgebung: ${escapeHtml(envName)}</strong>
          <span>Der aktuelle Datenstand in <code>${escapeHtml(store.env === "test" ? TEST_STORAGE_KEY : LIVE_STORAGE_KEY)}</code> wird vollständig überschrieben. Die jeweils andere Umgebung bleibt unangetastet.</span>
        </div>
        <div class="mt-2">
          <p><strong>Datei:</strong> ${escapeHtml(file.name)}</p>
          <p><strong>Quell-Umgebung:</strong> ${escapeHtml(String(result.sourceEnv).toUpperCase())} (Version ${escapeHtml(result.sourceVersion)})</p>
          <p><strong>Inhalt:</strong> ${result.normalized.hospitals.length} Spitäler, ${result.normalized.employees.length} Mitarbeiter, ${result.normalized.slots.length} Zeitfenster, ${result.normalized.shifts.length} Dienste, ${(result.normalized.resourceRequests || []).length} Anfragen.</p>
          ${result.exportedAt ? `<p><strong>Exportiert am:</strong> ${escapeHtml(formatTimestampDE(result.exportedAt))}</p>` : ""}
        </div>
      `;
      openModal("modalImportConfirm");
    } catch (err) {
      showToast(`Import fehlgeschlagen: ${err.message}`, "danger");
    }
  };
  $("inputImportJson").addEventListener("change", handleJsonImportPick);
  $("inputImportJson2").addEventListener("change", handleJsonImportPick);

  $("btnConfirmImport").addEventListener("click", () => {
    if (!pendingImportPayload) return;
    store.replaceCurrentState(pendingImportPayload.normalized);
    pendingImportPayload = null;
    closeModal("modalImportConfirm");
    renderAll();
    updateShiftLivePreview();
    showToast(`Backup erfolgreich in ${store.env.toUpperCase()} importiert.`);
  });

  $("btnExportPng").addEventListener("click", async () => {
    try {
      const hosp = getHospitalName($("planHospitalSelect").value).replace(/\s+/g, "_");
      const name = await exportElementAsPng($("planExportArea"), `dienstplan-${hosp}-${selectedMonth}`, store.env);
      showToast(`Bild-Export gespeichert: ${name}`);
    } catch (err) {
      showToast(err.message, "danger");
    }
  });

  $("btnExportEmpPng").addEventListener("click", async () => {
    try {
      const name = await exportElementAsPng($("empReportExportArea"), `mitarbeiter-uebersicht-${selectedMonth}`, store.env);
      showToast(`Übersicht als Bild gespeichert: ${name}`);
    } catch (err) {
      showToast(err.message, "danger");
    }
  });

  const handleXlsxExport = () => {
    try {
      const name = exportWorkbookXlsx(store.state, selectedMonth, store.env);
      showToast(`Excel-Export (3 Blätter) gespeichert: ${name}`);
    } catch (err) {
      showToast(err.message, "danger");
    }
  };
  $("btnExportXlsx").addEventListener("click", handleXlsxExport);
  $("btnExportXlsx2").addEventListener("click", handleXlsxExport);

  // Dienst-Formular & Live-Vorschau (inkl. Serie / Wochentage)
  ["shiftDate", "shiftDateEnd", "shiftEmployee", "shiftHospital", "shiftType", "shiftStart", "shiftEnd", "shiftZaHours", "shiftRequiredSkill", "shiftSkipHolidays"].forEach(id => {
    $(id).addEventListener("change", () => {
      if (id === "shiftType") {
        const def = SHIFT_TYPES[$("shiftType").value];
        if (def) {
          $("shiftStart").value = def.defaultStart;
          $("shiftEnd").value = def.defaultEnd;
        }
        updateShiftFormFieldVisibility();
      }
      updateShiftLivePreview();
    });
    $(id).addEventListener("input", updateShiftLivePreview);
  });

  $("shiftForm").addEventListener("submit", e => {
    e.preventDefault();
    if (!store.state.employees.length) {
      showToast("Bitte zuerst mindestens einen Mitarbeiter anlegen.", "warn");
      return;
    }

    const startDate = $("shiftDate").value;
    const endDate = $("shiftDateEnd").value;
    const isSeries = Boolean(endDate && endDate > startDate);
    const weekdays = getCheckedWeekdays(".shift-wd-cb");
    const skipHolidays = $("shiftSkipHolidays").checked;
    const targetDates = isSeries
      ? enumerateDatesByWeekdays(startDate, endDate, weekdays, skipHolidays)
      : [startDate];

    if (!targetDates.length) {
      showToast("Kein passender Arbeitstag im gewählten Zeitraum / Wochentags-Filter.", "warn");
      return;
    }

    const type = $("shiftType").value;
    const force = $("shiftForceOverride").checked;
    let created = 0;
    let skipped = 0;

    for (const date of targetDates) {
      const shift = {
        id: uid("sh"),
        date,
        employeeId: $("shiftEmployee").value,
        hospitalId: $("shiftHospital").value,
        type,
        start: $("shiftStart").value,
        end: $("shiftEnd").value,
        requiredSkill: $("shiftRequiredSkill").value.trim() || undefined,
        note: $("shiftNote").value.trim(),
        activations: []
      };
      if (type === "za" && $("shiftZaHours").value) {
        shift.zaHours = Number($("shiftZaHours").value);
      }

      const ev = evaluateShiftPlacement(store.state, shift);
      if (ev.hardErrors.length > 0 && !force) {
        skipped++;
        continue;
      }

      store.state.shifts.push(shift);
      created++;
    }

    if (created === 0 && skipped > 0) {
      showToast("Speichern blockiert: Harte KA-AZG-/Konflikthinweise vorhanden.", "danger");
      updateShiftLivePreview();
      return;
    }

    const emp = getEmployeeById($("shiftEmployee").value);
    store.logAudit(
      "Dienstplan",
      isSeries ? `Dienstserie erstellt (${created}×)` : "Dienst eingetragen",
      `${emp?.short || "?"} (${emp?.name || ""}) · ${SHIFT_TYPES[type]?.label || type} · ${formatDateDE(startDate)}${isSeries ? `–${formatDateDE(endDate)}` : ""} · ${getHospitalName($("shiftHospital").value)}${skipped ? ` · ${skipped} übersprungen` : ""}${force ? " [OVERRIDE]" : ""}`
    );
    store.save();

    $("shiftNote").value = "";
    $("shiftDateEnd").value = "";
    $("shiftForceOverride").checked = false;
    $("shiftZaHours").value = "";

    renderAll();
    updateShiftLivePreview();
    showToast(
      skipped > 0
        ? `${created} Dienst(e) gespeichert, ${skipped} wegen Konflikt übersprungen.`
        : `${created} Dienst(e) eingetragen.`,
      skipped > 0 ? "warn" : "ok"
    );
  });

  // Dienstplan-Tabelle: Klicks & Drag-and-Drop
  $("planTableBody").addEventListener("click", e => {
    const detailBtn = e.target.closest("[data-open-shift]");
    if (detailBtn) {
      openShiftDetailModal(detailBtn.dataset.openShift);
      return;
    }
    const moveBtn = e.target.closest("[data-move-shift]");
    if (moveBtn) {
      openMoveSwapModal("move", moveBtn.dataset.moveShift);
      return;
    }
    const delBtn = e.target.closest("[data-delete-shift]");
    if (delBtn) {
      deleteShiftById(delBtn.dataset.deleteShift);
      return;
    }
    const finderBtn = e.target.closest("[data-slot-finder]");
    if (finderBtn) {
      const { date, hospital, slotId } = finderBtn.dataset;
      const slot = store.state.slots.find(sl => sl.id === slotId);
      openFinderModal({
        date,
        hospitalId: hospital,
        type: slot?.isStandby ? "rufbereitschaft" : "normal",
        start: slot?.start || "07:30",
        end: slot?.end || "16:00",
        jobType: slot?.jobType || "",
        requiredSkill: slot?.requiredSkill || ""
      });
      return;
    }
    const reqBtn = e.target.closest("[data-slot-request]");
    if (reqBtn) {
      const { date, slotId } = reqBtn.dataset;
      const slot = store.state.slots.find(sl => sl.id === slotId);
      prefillResourceRequest({
        date,
        slotName: slot?.name || "Dienst",
        shiftType: slot?.isStandby ? "rufbereitschaft" : "normal",
        start: slot?.start || "07:30",
        end: slot?.end || "16:00",
        role: slot?.jobType || "",
        requiredSkill: slot?.requiredSkill || ""
      });
      switchTab("requests");
      return;
    }
    const foreignReqBtn = e.target.closest("[data-foreign-request]");
    if (foreignReqBtn) {
      const { targetHospital, date, role, slotName, start, end, skill } = foreignReqBtn.dataset;
      prefillResourceRequest({
        targetHospitalId: targetHospital,
        date,
        role,
        slotName,
        start,
        end,
        requiredSkill: skill || ""
      });
      switchTab("requests");
      return;
    }
    const sickBtn = e.target.closest("[data-sick-shift]");
    if (sickBtn) {
      const sh = store.state.shifts.find(s => s.id === sickBtn.dataset.sickShift);
      if (sh) openSickRescueModal(sh.employeeId, sh.date, sh.date);
      return;
    }
    const mxCell = e.target.closest("[data-mx-cell]");
    if (mxCell) {
      handleMatrixCellClick(mxCell.dataset.empId, mxCell.dataset.date);
    }
  });

  // Rollen-Filter-Pills über dem Plan
  $("planRoleFilterBar").addEventListener("click", e => {
    const btn = e.target.closest("[data-role-filter]");
    if (!btn) return;
    planRoleFilter = btn.dataset.roleFilter;
    renderPlan();
  });

  // Quick-Paint-Leiste
  $("matrixPaintBar").addEventListener("click", e => {
    const btn = e.target.closest("[data-paint-brush]");
    if (!btn) return;
    matrixPaintBrush = btn.dataset.paintBrush;
    renderMatrixPaintBar();
  });

  // 1-Klick Krankenstands-Assistent
  $("btnDetailSickRescue").addEventListener("click", () => {
    const sh = store.state.shifts.find(s => s.id === activeDetailShiftId);
    if (!sh) return;
    closeModal("modalShiftDetail");
    openSickRescueModal(sh.employeeId, sh.date, sh.date);
  });

  $("sickRescueForm").addEventListener("submit", e => {
    e.preventDefault();
    const empId = $("sickEmpId").value;
    const start = $("sickStartDate").value;
    const end = $("sickEndDate").value;
    const note = $("sickNote").value.trim() || "Kurzfristiger Krankenstand";
    const emp = getEmployeeById(empId);
    if (!emp || !start || !end || end < start) {
      showToast("Bitte gültigen Zeitraum wählen.", "warn");
      return;
    }

    // 1. Erst Rettungsplan berechnen (bevor wir die Schichten stornieren)
    const rescue = buildSickRescuePlan(store.state, empId, start, end);
    lastSickRescue = rescue;

    // 2. Bestehende Dienste im Zeitraum im Ist-Stand auf Ausfall setzen (Originalplan bleibt erhalten!)
    let cancelledCount = 0;
    for (const item of rescue.items) {
      const sh = store.state.shifts.find(x => x.id === item.shift.id);
      if (sh) {
        sh.actual = {
          modified: true,
          cancelled: true,
          start: sh.start,
          end: sh.end,
          extraMinutes: 0,
          reason: `Krankenstand (${note})`
        };
        cancelledCount++;
      }
    }

    // 3. Krankenstand-Einträge anlegen (nur an Tagen ohne bereits bestehenden Krankenstand)
    let cur = start;
    let addedDays = 0;
    let guard = 0;
    while (cur <= end && guard < 90) {
      guard++;
      const exists = store.state.shifts.some(s => s.employeeId === empId && s.date === cur && s.type === "krankenstand");
      if (!exists) {
        store.state.shifts.push({
          id: uid("sh"),
          date: cur,
          employeeId: empId,
          hospitalId: emp.stammhausId,
          type: "krankenstand",
          start: "00:00",
          end: "23:59",
          note,
          activations: []
        });
        addedDays++;
      }
      cur = addDays(cur, 1);
    }

    store.logAudit(
      "Soll/Ist",
      "Krankenstand via Assistent erfasst",
      `${emp.name} (${formatDateDE(start)}–${formatDateDE(end)}) · ${addedDays} KS-Tag(e), ${cancelledCount} Dienst(e) auf Ausfall gesetzt`
    );
    store.save();
    renderAll();
    renderSickRescueResults(rescue);
    showToast(`Krankenstand erfasst (${cancelledCount} betroffene Dienst(e) zur Nachbesetzung bereit).`, "warn");
  });

  $("sickRescueResults").addEventListener("click", e => {
    const assignBtn = e.target.closest("[data-rescue-assign]");
    if (assignBtn) {
      const { shiftId, empId } = assignBtn.dataset;
      const origItem = lastSickRescue?.items.find(i => i.shift.id === shiftId);
      const repEmp = getEmployeeById(empId);
      if (!origItem || !repEmp) return;
      store.state.shifts.push({
        id: uid("sh"),
        date: origItem.shift.date,
        employeeId: empId,
        hospitalId: origItem.shift.hospitalId,
        type: origItem.shift.type,
        start: origItem.shift.start,
        end: origItem.shift.end,
        requiredSkill: origItem.shift.requiredSkill,
        note: `Ersatz für Krankenstand (${lastSickRescue.employee?.short || "?"})`,
        activations: []
      });
      store.logAudit("Dienstplan", "Krankenstands-Ersatz eingeteilt", `${formatDateDE(origItem.shift.date)} · ${repEmp.name} übernimmt für ${lastSickRescue.employee?.short || "?"}`);
      store.save();
      origItem.replacedBy = repEmp.name;
      renderAll();
      renderSickRescueResults(lastSickRescue);
      showToast(`${repEmp.short} als Ersatz eingeteilt!`);
      return;
    }
    const reqBtn = e.target.closest("[data-rescue-request]");
    if (reqBtn) {
      const { targetHospital, date, role, slotName, start, end, skill } = reqBtn.dataset;
      closeModal("modalSickRescue");
      prefillResourceRequest({ targetHospitalId: targetHospital, date, role, slotName, start, end, requiredSkill: skill || "" });
      switchTab("requests");
    }
  });

  // Schnelle Mehrtages-Abwesenheit je Mitarbeiter
  $("quickAbsForm").addEventListener("submit", e => {
    e.preventDefault();
    const empId = $("quickAbsEmpId").value;
    const emp = getEmployeeById(empId);
    const type = $("quickAbsType").value;
    const start = $("quickAbsStart").value;
    const end = $("quickAbsEnd").value;
    const note = $("quickAbsNote").value.trim();
    const skipWe = $("quickAbsSkipWeekends").checked;
    if (!emp || !start || !end || end < start) {
      showToast("Bitte gültigen Zeitraum wählen.", "warn");
      return;
    }
    const dates = enumerateDatesByWeekdays(start, end, skipWe ? [1, 2, 3, 4, 5] : [0, 1, 2, 3, 4, 5, 6], skipWe);
    let created = 0;
    const def = SHIFT_TYPES[type];
    for (const d of dates) {
      const exists = store.state.shifts.some(s => s.employeeId === empId && s.date === d && s.type === type);
      if (exists) continue;
      store.state.shifts.push({
        id: uid("sh"),
        date: d,
        employeeId: empId,
        hospitalId: emp.stammhausId,
        type,
        start: def?.defaultStart || "00:00",
        end: def?.defaultEnd || "23:59",
        note,
        activations: []
      });
      created++;
    }
    store.logAudit("Mitarbeiter", `Abwesenheit erfasst (${def?.label || type})`, `${emp.name} · ${formatDateDE(start)}–${formatDateDE(end)} (${created} Tag(e))`);
    store.save();
    closeModal("modalQuickAbsence");
    renderAll();
    showToast(`${created} Tag(e) ${def?.label || type} für ${emp.short} eingetragen.`);
  });

  // Mitarbeiter Suche / Filter / CSV-Vorlage & Import
  ["empSearch", "empRoleFilter", "empAttrFilter"].forEach(id => {
    $(id).addEventListener("input", renderEmployees);
    $(id).addEventListener("change", renderEmployees);
  });

  $("btnDownloadEmpCsvTemplate").addEventListener("click", () => {
    const fn = downloadEmployeeImportTemplate();
    showToast(`Vorlage heruntergeladen: ${fn}`);
  });

  $("inputImportEmployees").addEventListener("change", async e => {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file) return;
    try {
      const adminHospId = getAdminHospitalId();
      const imported = await parseEmployeeImportFile(file, adminHospId, store.state.rules.fullTimeMonthlyHours || 173);
      if (!imported.length) {
        showToast("Keine gültigen Mitarbeiterzeilen in der Datei gefunden.", "warn");
        return;
      }
      if (!confirm(`${imported.length} Mitarbeiter in "${getHospitalName(adminHospId)}" importieren?`)) return;
      store.state.employees.push(...imported);
      store.logAudit("Mitarbeiter", "Mitarbeiter-Import", `${imported.length} Mitarbeiter aus "${file.name}" nach ${getHospitalName(adminHospId)} importiert.`);
      store.save();
      renderAll();
      showToast(`${imported.length} Mitarbeiter erfolgreich importiert.`);
    } catch (err) {
      showToast(`Import fehlgeschlagen: ${err.message}`, "danger");
    }
  });

  // Drag & Drop auf Tage (sowohl Tageslisten-Zeilen als auch Kalenderwochen-Zellen)
  $("planTableBody").addEventListener("dragstart", e => {
    const chip = e.target.closest("[data-drag-shift]");
    if (!chip) return;
    draggingShiftId = chip.dataset.dragShift;
    e.dataTransfer.setData("text/plain", draggingShiftId);
    e.dataTransfer.effectAllowed = "move";
  });
  $("planTableBody").addEventListener("dragend", () => {
    draggingShiftId = null;
    document.querySelectorAll(".drag-over").forEach(el => el.classList.remove("drag-over"));
  });
  $("planTableBody").addEventListener("dragover", e => {
    const target = e.target.closest("[data-plan-date]");
    if (!target || !draggingShiftId) return;
    e.preventDefault();
    e.dataTransfer.dropEffect = "move";
    document.querySelectorAll(".drag-over").forEach(x => {
      if (x !== target) x.classList.remove("drag-over");
    });
    target.classList.add("drag-over");
  });
  $("planTableBody").addEventListener("dragleave", e => {
    const target = e.target.closest("[data-plan-date]");
    if (target && !target.contains(e.relatedTarget)) target.classList.remove("drag-over");
  });
  $("planTableBody").addEventListener("drop", e => {
    const target = e.target.closest("[data-plan-date]");
    if (!target) return;
    e.preventDefault();
    target.classList.remove("drag-over");
    const shiftId = e.dataTransfer.getData("text/plain") || draggingShiftId;
    draggingShiftId = null;
    const targetDate = target.dataset.planDate;
    if (!shiftId || !targetDate) return;

    const shift = store.state.shifts.find(s => s.id === shiftId);
    if (!shift || shift.date === targetDate) return;

    const evMove = evaluateShiftMove(store.state, shiftId, shift.employeeId, targetDate, shift.hospitalId);
    if (!evMove.valid) {
      openMoveSwapModal("move", shiftId, targetDate);
      runMoveCheck();
      showToast("Direktes Verschieben blockiert (KA-AZG/Konflikt) – bitte im Dialog prüfen.", "danger");
      return;
    }

    const oldDate = shift.date;
    shift.date = targetDate;
    store.logAudit(
      "Dienstplan",
      "Dienst per Drag & Drop verschoben",
      `${evMove.fromEmp?.short || "?"} · ${formatDateDE(oldDate)} → ${formatDateDE(targetDate)}`
    );
    store.save();
    renderAll();
    updateShiftLivePreview();
    showToast(`Dienst verschoben auf ${formatDateDE(targetDate)}.`, evMove.hasWarnings ? "warn" : "ok");
  });

  // Detail-Modal Footer Buttons
  $("btnDetailDeleteShift").addEventListener("click", () => {
    if (!activeDetailShiftId) return;
    deleteShiftById(activeDetailShiftId);
    closeModal("modalShiftDetail");
    activeDetailShiftId = null;
  });

  $("btnDetailMoveSwap").addEventListener("click", () => {
    const sid = activeDetailShiftId;
    closeModal("modalShiftDetail");
    if (sid) openMoveSwapModal("move", sid);
  });

  $("btnDetailFindReplacement").addEventListener("click", () => {
    const shift = store.state.shifts.find(s => s.id === activeDetailShiftId);
    if (!shift) return;
    const emp = getEmployeeById(shift.employeeId);
    closeModal("modalShiftDetail");
    openFinderModal({
      date: shift.date,
      hospitalId: shift.hospitalId,
      type: ABSENCE_TYPES.includes(shift.type) ? "normal" : shift.type,
      start: ABSENCE_TYPES.includes(shift.type) ? "07:30" : shift.start,
      end: ABSENCE_TYPES.includes(shift.type) ? "16:00" : shift.end,
      jobType: emp?.jobType || "",
      requiredSkill: shift.requiredSkill || "",
      excludeEmployeeId: shift.employeeId,
      ignoreShiftIds: [shift.id]
    });
  });

  // Einspring-Finder
  $("btnOpenFinderQuick").addEventListener("click", () => {
    openFinderModal({
      date: $("shiftDate").value || `${selectedMonth}-01`,
      hospitalId: getAdminHospitalId(),
      type: "normal",
      start: "07:30",
      end: "16:00",
      jobType: "",
      requiredSkill: ""
    });
  });

  $("finderForm").addEventListener("submit", e => {
    e.preventDefault();
    runFinderSearch();
  });

  $("finderResults").addEventListener("click", e => {
    const assignBtn = e.target.closest("[data-assign-emp]");
    if (!assignBtn) return;
    const empId = assignBtn.dataset.assignEmp;
    const shift = {
      id: uid("sh"),
      date: $("finderDate").value,
      employeeId: empId,
      hospitalId: $("finderHospital").value,
      type: $("finderType").value,
      start: $("finderStart").value,
      end: $("finderEnd").value,
      requiredSkill: $("finderSkill").value.trim() || undefined,
      note: "Über Einspring-Finder zugewiesen",
      activations: []
    };
    const emp = getEmployeeById(empId);
    store.state.shifts.push(shift);
    store.logAudit(
      "Dienstplan",
      "Einspringer zugewiesen",
      `${formatDateDE(shift.date)} · ${emp?.name || empId} → ${getHospitalName(shift.hospitalId)}`
    );
    store.save();
    closeModal("modalFinder");
    renderAll();
    updateShiftLivePreview();
    showToast(`${emp?.short || "MA"} erfolgreich als Einspringer eingeteilt.`);
  });

  // Verschieben / Tauschen Modal
  $("btnOpenSwapModal").addEventListener("click", () => openMoveSwapModal("move"));
  document.querySelectorAll("[data-swap-mode]").forEach(btn => {
    btn.addEventListener("click", () => setMoveSwapMode(btn.dataset.swapMode));
  });
  $("btnCheckMove").addEventListener("click", runMoveCheck);
  $("btnExecuteMove").addEventListener("click", executeMove);
  $("moveShiftSelect").addEventListener("change", () => {
    const sh = store.state.shifts.find(s => s.id === $("moveShiftSelect").value);
    if (sh) $("moveTargetDate").value = sh.date;
    $("moveResult").innerHTML = "";
    $("btnExecuteMove").disabled = true;
    lastMoveCheck = null;
  });
  $("btnCheckSwap").addEventListener("click", runSwapCheck);
  $("btnExecuteSwap").addEventListener("click", executeSwap);

  // Ressourcen-Anfragen Tab
  $("crossHospitalMatrixBody").addEventListener("click", e => {
    const cellBtn = e.target.closest("[data-matrix-req]");
    if (!cellBtn) return;
    const { targetHospital, date, role, slotName, start, end, skill } = cellBtn.dataset;
    prefillResourceRequest({ targetHospitalId: targetHospital, date, role, slotName, start, end, requiredSkill: skill || "" });
    $("resourceRequestForm").scrollIntoView({ behavior: "smooth", block: "center" });
  });

  $("resourceRequestForm").addEventListener("submit", e => {
    e.preventDefault();
    const fromHosp = getAdminHospitalId();
    const targetHosp = $("reqTargetHospital").value;
    if (!targetHosp || targetHosp === fromHosp) {
      showToast("Bitte ein anderes Partner-Spital als Ziel wählen.", "warn");
      return;
    }
    if (!Array.isArray(store.state.resourceRequests)) store.state.resourceRequests = [];
    const req = {
      id: uid("req"),
      createdAt: new Date().toISOString(),
      requestingHospitalId: fromHosp,
      targetHospitalId: targetHosp,
      date: $("reqDate").value,
      slotName: $("reqSlotName").value.trim(),
      shiftType: $("reqShiftType").value,
      start: $("reqStart").value,
      end: $("reqEnd").value,
      role: $("reqRole").value.trim(),
      requiredSkill: $("reqSkill").value.trim(),
      status: "offen",
      note: $("reqNote").value.trim(),
      assignedEmployeeId: null,
      responseNote: ""
    };
    store.state.resourceRequests.unshift(req);
    store.logAudit(
      "Ressourcen-Anfrage",
      "Anfrage gesendet",
      `${getHospitalName(fromHosp)} → ${getHospitalName(targetHosp)} · ${formatDateDE(req.date)} · ${req.role} (${req.slotName})`
    );
    store.save();
    $("reqNote").value = "";
    renderAll();
    showToast(`Anfrage an ${getHospitalName(targetHosp)} gesendet.`);
  });

  $("incomingRequestsList").addEventListener("click", e => {
    const openBtn = e.target.closest("[data-open-req]");
    if (openBtn) openFulfillRequestModal(openBtn.dataset.openReq);
  });

  $("outgoingRequestsList").addEventListener("click", e => {
    const cancelBtn = e.target.closest("[data-cancel-req]");
    if (!cancelBtn) return;
    const req = (store.state.resourceRequests || []).find(r => r.id === cancelBtn.dataset.cancelReq);
    if (!req) return;
    store.state.resourceRequests = store.state.resourceRequests.filter(r => r.id !== req.id);
    store.logAudit("Ressourcen-Anfrage", "Ausgehende Anfrage zurückgezogen", `${formatDateDE(req.date)} · ${req.role}`);
    store.save();
    renderAll();
    showToast("Anfrage zurückgezogen.", "warn");
  });

  $("btnRejectRequest").addEventListener("click", () => {
    const req = (store.state.resourceRequests || []).find(r => r.id === activeRequestId);
    if (!req) return;
    const reason = $("reqResponseNote")?.value.trim() || "Keine Kapazität verfügbar";
    req.status = "abgelehnt";
    req.responseNote = reason;
    store.logAudit(
      "Ressourcen-Anfrage",
      "Anfrage abgelehnt",
      `${getHospitalName(req.targetHospitalId)} lehnte Anfrage von ${getHospitalName(req.requestingHospitalId)} (${formatDateDE(req.date)}, ${req.role}) ab: ${reason}`
    );
    store.save();
    closeModal("modalFulfillRequest");
    renderAll();
    showToast("Anfrage abgelehnt.", "warn");
  });

  $("fulfillReqBody").addEventListener("click", e => {
    const approveBtn = e.target.closest("[data-approve-emp]");
    if (!approveBtn) return;
    const req = (store.state.resourceRequests || []).find(r => r.id === activeRequestId);
    if (!req) return;
    const empId = approveBtn.dataset.approveEmp;
    const emp = getEmployeeById(empId);
    if (!emp) return;

    const note = $("reqResponseNote")?.value.trim() || "";
    req.status = "genehmigt";
    req.assignedEmployeeId = empId;
    req.responseNote = note || `Verleih-Ressource aus ${getHospitalName(req.targetHospitalId)} freigegeben.`;

    // Automatisch Verleih-Dienst im anfragenden Spital eintragen!
    store.state.shifts.push({
      id: uid("sh"),
      date: req.date,
      employeeId: empId,
      hospitalId: req.requestingHospitalId,
      type: req.shiftType || "normal",
      start: req.start || "07:30",
      end: req.end || "16:00",
      requiredSkill: req.requiredSkill || undefined,
      note: `Verleihung über Anfrage (${getHospitalName(req.targetHospitalId)} → ${getHospitalName(req.requestingHospitalId)})`,
      activations: []
    });

    store.logAudit(
      "Ressourcen-Anfrage",
      "Anfrage genehmigt & Verleih gebucht",
      `${getHospitalName(req.targetHospitalId)} stellt ${emp.name} (${emp.short}) für ${getHospitalName(req.requestingHospitalId)} am ${formatDateDE(req.date)} (${req.role}).`
    );
    store.save();
    closeModal("modalFulfillRequest");
    renderAll();
    showToast(`Genehmigt! Verleih-Dienst für ${emp.short} automatisch eingetragen.`);
  });

  // Mitarbeiter-Formular (inkl. Springer-Spitäler)
  $("empHospital").addEventListener("change", () => {
    renderSpringerCheckboxes(getSelectedSpringerIds());
  });

  $("empPercent").addEventListener("input", () => {
    if ($("empManualHours").checked) return;
    const full = Number(store.state.rules.fullTimeMonthlyHours) || 173;
    const pct = Number($("empPercent").value) || 0;
    $("empMonthlyHours").value = round2((full * pct) / 100);
  });

  $("empManualHours").addEventListener("change", () => {
    if (!$("empManualHours").checked) {
      const full = Number(store.state.rules.fullTimeMonthlyHours) || 173;
      const pct = Number($("empPercent").value) || 0;
      $("empMonthlyHours").value = round2((full * pct) / 100);
    }
  });

  $("employeeForm").addEventListener("submit", e => {
    e.preventDefault();
    const id = $("empId").value;
    const existing = id ? getEmployeeById(id) : null;
    const payload = {
      id: id || uid("emp"),
      name: $("empName").value.trim(),
      short: $("empShort").value.trim().toUpperCase(),
      stammhausId: $("empHospital").value,
      jobType: $("empJob").value.trim(),
      skills: parseSkillsInput($("empSkills").value),
      springerHospitalIds: getSelectedSpringerIds().filter(hid => hid !== $("empHospital").value),
      percent: Number($("empPercent").value) || 100,
      monthlyHours: Number($("empMonthlyHours").value) || 0,
      monthlyHoursManual: $("empManualHours").checked,
      initialZaHours: Number($("empInitialZa").value) || 0,
      optOut: $("empOptOut").checked,
      archived: existing ? Boolean(existing.archived) : false
    };

    if (id) {
      store.state.employees = store.state.employees.map(emp => (emp.id === id ? payload : emp));
      store.logAudit("Mitarbeiter", "Stammdaten geändert", `${payload.name} (${payload.short}, ${payload.percent}%, ${payload.jobType})`);
    } else {
      store.state.employees.push(payload);
      store.logAudit("Mitarbeiter", "Mitarbeiter angelegt", `${payload.name} (${payload.short}, ${getHospitalName(payload.stammhausId)}, ${payload.jobType})`);
    }
    store.save();
    resetEmployeeForm();
    renderAll();
    updateShiftLivePreview();
    showToast(id ? "Mitarbeiter aktualisiert." : "Mitarbeiter angelegt.");
  });

  $("btnResetEmpForm").addEventListener("click", resetEmployeeForm);
  $("showArchivedEmployees").addEventListener("change", renderEmployees);

  $("employeeTableBody").addEventListener("change", e => {
    const pctInput = e.target.closest("[data-inline-pct]");
    if (pctInput) {
      const emp = getEmployeeById(pctInput.dataset.inlinePct);
      if (!emp) return;
      const pct = Math.max(10, Math.min(100, Number(pctInput.value) || 100));
      emp.percent = pct;
      if (!emp.monthlyHoursManual) {
        emp.monthlyHours = round2(((Number(store.state.rules.fullTimeMonthlyHours) || 173) * pct) / 100);
      }
      store.logAudit("Mitarbeiter", "Anstellung (%) geändert", `${emp.name}: ${pct} %`);
      store.save();
      renderAll();
      return;
    }
    const optCb = e.target.closest("[data-inline-optout]");
    if (optCb) {
      const emp = getEmployeeById(optCb.dataset.inlineOptout);
      if (!emp) return;
      emp.optOut = optCb.checked;
      store.logAudit("Mitarbeiter", "Opt-Out umgeschaltet", `${emp.name}: ${emp.optOut ? "Ja" : "Nein"}`);
      store.save();
      renderAll();
    }
  });

  $("employeeTableBody").addEventListener("click", e => {
    const absBtn = e.target.closest("[data-quick-abs-emp]");
    if (absBtn) {
      const emp = getEmployeeById(absBtn.dataset.quickAbsEmp);
      if (!emp) return;
      $("quickAbsEmpId").value = emp.id;
      $("quickAbsEmpName").value = `${emp.name} (${emp.short})`;
      $("quickAbsStart").value = `${selectedMonth}-01`;
      $("quickAbsEnd").value = `${selectedMonth}-01`;
      $("quickAbsNote").value = "";
      openModal("modalQuickAbsence");
      return;
    }
    const editBtn = e.target.closest("[data-edit-emp]");
    if (editBtn) { editEmployee(editBtn.dataset.editEmp); return; }
    const archBtn = e.target.closest("[data-archive-emp]");
    if (archBtn) {
      const emp = getEmployeeById(archBtn.dataset.archiveEmp);
      if (!emp) return;
      emp.archived = !emp.archived;
      store.logAudit("Mitarbeiter", emp.archived ? "Mitarbeiter archiviert" : "Mitarbeiter reaktiviert", emp.name);
      store.save();
      renderAll();
      return;
    }
    const icsBtn = e.target.closest("[data-ics-emp]");
    if (icsBtn) {
      try {
        const fn = exportEmployeeIcs(store.state, icsBtn.dataset.icsEmp, selectedMonth, store.env);
        showToast(`Kalenderexport (.ics) erstellt: ${fn}`);
      } catch (err) {
        showToast(err.message, "danger");
      }
      return;
    }
    const delBtn = e.target.closest("[data-del-emp]");
    if (delBtn) {
      const emp = getEmployeeById(delBtn.dataset.delEmp);
      if (!emp) return;
      if (!confirm(`Mitarbeiter "${emp.name}" wirklich endgültig löschen?`)) return;
      store.state.employees = store.state.employees.filter(x => x.id !== emp.id);
      store.state.shifts = store.state.shifts.filter(s => s.employeeId !== emp.id);
      store.state.wishes = (store.state.wishes || []).filter(w => w.employeeId !== emp.id);
      store.logAudit("Mitarbeiter", "Mitarbeiter gelöscht", `${emp.name} (${emp.short})`);
      store.save();
      renderAll();
      updateShiftLivePreview();
      showToast("Mitarbeiter gelöscht.", "warn");
    }
  });

  // Wunschdienstplan
  $("wishForm").addEventListener("submit", e => {
    e.preventDefault();
    if (!store.state.employees.length) {
      showToast("Bitte zuerst Mitarbeiter anlegen.", "warn");
      return;
    }
    const wish = {
      id: uid("wi"),
      employeeId: $("wishEmployee").value,
      date: $("wishDate").value,
      type: $("wishType").value,
      note: $("wishNote").value.trim()
    };
    if (!Array.isArray(store.state.wishes)) store.state.wishes = [];
    store.state.wishes.push(wish);
    const emp = getEmployeeById(wish.employeeId);
    store.logAudit("Mitarbeiter", "Wunsch erfasst", `${emp?.name || ""} · ${formatDateDE(wish.date)} · ${wish.type === "wunsch_frei" ? "Wunsch-Frei" : "Wunsch-Dienst"}`);
    store.save();
    $("wishNote").value = "";
    renderWishes();
    renderPlan();
    updateShiftLivePreview();
    showToast("Wunsch gespeichert.");
  });

  $("wishTableBody").addEventListener("click", e => {
    const delBtn = e.target.closest("[data-del-wish]");
    if (!delBtn) return;
    store.state.wishes = (store.state.wishes || []).filter(w => w.id !== delBtn.dataset.delWish);
    store.save();
    renderWishes();
    renderPlan();
    updateShiftLivePreview();
  });

  // Admin: Regeln
  $("rulesForm").addEventListener("submit", e => {
    e.preventDefault();
    store.state.rules = {
      avgMaxWeekHours: Number($("ruleAvgMax").value) || 48,
      optOutMaxWeekHours: Number($("ruleOptOutMax").value) || 55,
      singleMaxWeekHoursRegular: Number($("ruleSingleReg").value) || 60,
      singleMaxWeekHoursExtended: Number($("ruleSingleExt").value) || 72,
      calcPeriodWeeks: Number($("ruleCalcWeeks").value) || 17,
      weekStartDay: Number($("ruleWeekStart").value),
      dailyRestHours: Number($("ruleDailyRest").value) || 11,
      post24hRestHours: Number($("rulePost24Rest").value) || 24,
      weeklyRestHours: Number($("ruleWeeklyRest").value) || 36,
      maxConsecutiveWeekends: Number($("ruleMaxConsecWe").value) || 2,
      weeklyFullTimeHours: Number($("ruleWeeklyFullTime").value) || 40,
      fullTimeMonthlyHours: Number($("ruleFullTimeHours").value) || 173,
      targetHoursMode: $("ruleTargetHoursMode").value || "calendar",
      fractionalCoverageMode: $("ruleFractionalMode").value === "headcount" ? "headcount" : "time_ratio",
      overtimeThresholdHours: Number($("ruleOvertimeThreshold").value) || 10,
      nightStart: $("ruleNightStart").value || "22:00",
      nightEnd: $("ruleNightEnd").value || "06:00",
      factors: {
        normal: Number($("ruleFactorNormal").value) || 1.0,
        night: Number($("ruleFactorNight").value) || 1.5,
        weekend: Number($("ruleFactorWeekend").value) || 1.5,
        holiday: Number($("ruleFactorHoliday").value) || 2.0,
        overtime: Number($("ruleFactorOvertime").value) || 1.5
      },
      breaksByType: {
        normal: { thresholdHours: Number($("breakNormalThr").value) || 6, breakMinutes: Number($("breakNormalMin").value) || 0 },
        nacht: { thresholdHours: Number($("breakNightThr").value) || 6, breakMinutes: Number($("breakNightMin").value) || 0 },
        "24h": { thresholdHours: 6, breakMinutes: Number($("break24Min").value) || 0 },
        "25h": { thresholdHours: 6, breakMinutes: Number($("break25Min").value) || 0 },
        rufbereitschaft: { thresholdHours: 6, breakMinutes: Number($("breakRbMin").value) || 0 }
      }
    };
    store.logAudit("Admin", "KA-AZG & Soll-Regeln gespeichert", `Soll-Modus: ${store.state.rules.targetHoursMode}, Wochenbasis: ${store.state.rules.weeklyFullTimeHours}h, Ø ${store.state.rules.avgMaxWeekHours}h`);
    store.save();
    renderAll();
    updateShiftLivePreview();
    showToast("KA-AZG-Regeln & Feiertags-Sollmodus gespeichert.");
  });

  // Admin: Schichten & Ziel-Belegung je Stellentyp (inkl. Kommazahlen)
  $("slotForm").addEventListener("submit", e => {
    e.preventDefault();
    const editId = $("slotId").value;
    const weekdays = getCheckedWeekdays(".slot-wd-cb");
    if (!weekdays.length) {
      showToast("Bitte mindestens einen gültigen Wochentag wählen.", "warn");
      return;
    }

    const roleEntries = [];
    document.querySelectorAll(".slot-role-target-input").forEach(inp => {
      const val = Number(String(inp.value || "").replace(",", "."));
      if (Number.isFinite(val) && val > 0) {
        roleEntries.push({ jobType: inp.dataset.role, target: round2(val) });
      }
    });
    const extraRole = $("slotExtraRole").value.trim();
    const extraTarget = Number(String($("slotExtraTarget").value || "").replace(",", "."));
    if (extraRole && Number.isFinite(extraTarget) && extraTarget > 0) {
      roleEntries.push({ jobType: extraRole, target: round2(extraTarget) });
    }
    if (!roleEntries.length) {
      showToast("Bitte bei mindestens einem Stellentyp ein Soll > 0 eingeben.", "warn");
      return;
    }

    const baseMeta = {
      hospitalId: $("slotHospital").value,
      name: $("slotName").value.trim(),
      start: $("slotStart").value,
      end: $("slotEnd").value,
      requiredSkill: $("slotSkill").value.trim(),
      isStandby: $("slotIsStandby").checked,
      skipOnHolidays: $("slotSkipHolidays").checked
    };

    if (editId) {
      // Ersten Eintrag aktualisieren, ggf. weitere Rollen/Tage neu anlegen
      const firstRole = roleEntries[0];
      const updated = { ...baseMeta, id: editId, weekday: weekdays[0], jobType: firstRole.jobType, target: firstRole.target };
      store.state.slots = store.state.slots.map(sl => (sl.id === editId ? updated : sl));
      for (const wd of weekdays) {
        for (const re of roleEntries) {
          if (wd === weekdays[0] && re.jobType === firstRole.jobType) continue;
          store.state.slots.push({ ...baseMeta, id: uid("sl"), weekday: wd, jobType: re.jobType, target: re.target });
        }
      }
      store.logAudit("Admin", "Schicht / Ziel-Belegung aktualisiert", `${getHospitalName(baseMeta.hospitalId)} · ${baseMeta.name} (${roleEntries.map(r => `${r.jobType}:${r.target}`).join(", ")})`);
    } else {
      let created = 0;
      for (const wd of weekdays) {
        for (const re of roleEntries) {
          store.state.slots.push({ ...baseMeta, id: uid("sl"), weekday: wd, jobType: re.jobType, target: re.target });
          created++;
        }
      }
      store.logAudit("Admin", "Schicht mit Stellentyp-Matrix angelegt", `${getHospitalName(baseMeta.hospitalId)} · ${baseMeta.name} (${created} Zeitfenster: ${roleEntries.map(r => `${r.jobType}:${r.target}`).join(", ")})`);
    }

    store.save();
    resetSlotForm();
    renderSlots();
    renderPlan();
    renderRequestsTab();
    updateShiftLivePreview();
    showToast("Schicht & Ziel-Belegungen gespeichert.");
  });

  $("btnResetSlotForm").addEventListener("click", resetSlotForm);
  $("slotFilterHospital").addEventListener("change", renderSlots);

  $("slotTableBody").addEventListener("click", e => {
    const editBtn = e.target.closest("[data-edit-slot]");
    if (editBtn) {
      const sl = store.state.slots.find(x => x.id === editBtn.dataset.editSlot);
      if (!sl) return;
      $("slotId").value = sl.id;
      $("slotHospital").value = sl.hospitalId;
      $("slotName").value = sl.name;
      $("slotStart").value = sl.start;
      $("slotEnd").value = sl.end;
      $("slotSkill").value = sl.requiredSkill || "";
      $("slotIsStandby").checked = Boolean(sl.isStandby);
      $("slotSkipHolidays").checked = Boolean(sl.skipOnHolidays);
      setCheckedWeekdays(".slot-wd-cb", [sl.weekday]);
      renderSlotRoleMatrix({ [sl.jobType]: sl.target });
      $("slotSubmitBtn").textContent = "Änderung speichern";
      $("slotForm").scrollIntoView({ behavior: "smooth", block: "center" });
      return;
    }
    const copyBtn = e.target.closest("[data-copy-slot]");
    if (copyBtn) {
      const sl = store.state.slots.find(x => x.id === copyBtn.dataset.copySlot);
      if (!sl) return;
      $("slotId").value = "";
      $("slotHospital").value = sl.hospitalId;
      $("slotName").value = sl.name;
      $("slotStart").value = sl.start;
      $("slotEnd").value = sl.end;
      $("slotSkill").value = sl.requiredSkill || "";
      $("slotIsStandby").checked = Boolean(sl.isStandby);
      $("slotSkipHolidays").checked = Boolean(sl.skipOnHolidays);
      setCheckedWeekdays(".slot-wd-cb", [1, 2, 3, 4, 5].filter(w => w !== sl.weekday));
      renderSlotRoleMatrix({ [sl.jobType]: sl.target });
      $("slotSubmitBtn").textContent = "Kopien anlegen";
      $("slotForm").scrollIntoView({ behavior: "smooth", block: "center" });
      showToast("Vorlage geladen – gewünschte Wochentage/Rollen wählen und speichern.", "ok");
      return;
    }
    const delBtn = e.target.closest("[data-del-slot]");
    if (delBtn) {
      const sl = store.state.slots.find(x => x.id === delBtn.dataset.delSlot);
      store.state.slots = store.state.slots.filter(x => x.id !== delBtn.dataset.delSlot);
      if (sl) store.logAudit("Admin", "Zeitfenster gelöscht", `${getHospitalName(sl.hospitalId)} · ${sl.name}`);
      store.save();
      renderSlots();
      renderPlan();
      showToast("Zeitfenster gelöscht.", "warn");
    }
  });

  // Admin: Spitäler CRUD
  $("hospitalForm").addEventListener("submit", e => {
    e.preventDefault();
    const id = $("hospitalId").value;
    const name = $("hospitalName").value.trim();
    const department = $("hospitalDept").value.trim();
    if (!name) return;

    if (id) {
      store.state.hospitals = store.state.hospitals.map(h => (h.id === id ? { ...h, name, department } : h));
      store.logAudit("Admin", "Spital aktualisiert", `${name}${department ? ` (${department})` : ""}`);
    } else {
      store.state.hospitals.push({ id: uid("hosp"), name, department });
      store.logAudit("Admin", "Spital hinzugefügt", `${name}${department ? ` (${department})` : ""}`);
    }
    store.save();
    resetHospitalForm();
    renderAll();
    showToast("Spital gespeichert.");
  });
  $("btnResetHospitalForm").addEventListener("click", resetHospitalForm);

  $("hospitalList").addEventListener("click", e => {
    const editBtn = e.target.closest("[data-edit-hosp]");
    if (editBtn) {
      const h = store.state.hospitals.find(x => x.id === editBtn.dataset.editHosp);
      if (!h) return;
      $("hospitalId").value = h.id;
      $("hospitalName").value = h.name;
      $("hospitalDept").value = h.department || "";
      return;
    }
    const delBtn = e.target.closest("[data-del-hosp]");
    if (delBtn) {
      const h = store.state.hospitals.find(x => x.id === delBtn.dataset.delHosp);
      if (!h) return;
      if (store.state.hospitals.length <= 1) {
        showToast("Mindestens ein Spital muss bestehen bleiben.", "warn");
        return;
      }
      const hasRefs =
        store.state.employees.some(emp => emp.stammhausId === h.id) ||
        store.state.shifts.some(s => s.hospitalId === h.id);
      if (hasRefs) {
        showToast("Spital wird noch von Mitarbeitern oder Diensten referenziert.", "warn");
        return;
      }
      if (!confirm(`Spital "${h.name}" löschen?`)) return;
      store.state.hospitals = store.state.hospitals.filter(x => x.id !== h.id);
      store.state.slots = store.state.slots.filter(sl => sl.hospitalId !== h.id);
      if (store.state.activeAdminHospitalId === h.id) {
        store.state.activeAdminHospitalId = store.state.hospitals[0].id;
      }
      store.logAudit("Admin", "Spital gelöscht", h.name);
      store.save();
      renderAll();
      showToast("Spital gelöscht.", "warn");
    }
  });

  // Admin: Feiertage (inkl. Soll-Reduktion)
  $("holidayPreviewYear").addEventListener("change", renderHolidays);
  $("customHolidayForm").addEventListener("submit", e => {
    e.preventDefault();
    const rawDate = $("chDate").value.trim();
    const name = $("chName").value.trim();
    const factorOverride = $("chFactor").value ? Number($("chFactor").value) : null;
    const recurring = $("chRecurring").checked;
    const reducesTargetHours = $("chReducesTarget").checked;
    const reductionWeight = Number($("chReductionWeight").value);
    if (!/^\d{2}-\d{2}$/.test(rawDate) && !/^\d{4}-\d{2}-\d{2}$/.test(rawDate)) {
      showToast("Bitte Datum im Format MM-TT (z. B. 03-19) oder JJJJ-MM-TT angeben.", "warn");
      return;
    }
    if (!Array.isArray(store.state.customHolidays)) store.state.customHolidays = [];
    store.state.customHolidays.push({
      id: uid("ch"),
      monthDay: rawDate,
      name,
      factorOverride,
      recurring,
      reducesTargetHours,
      reductionWeight: Number.isFinite(reductionWeight) ? reductionWeight : 1.0
    });
    store.logAudit("Admin", "Sonderfeiertag angelegt", `${rawDate} – ${name} (Soll-Abzug: ${reducesTargetHours ? `${reductionWeight} Tag` : "Nein"})`);
    store.save();
    e.target.reset();
    $("chRecurring").checked = true;
    $("chReducesTarget").checked = true;
    $("chReductionWeight").value = "1";
    renderAll();
    showToast("Sonderfeiertag gespeichert.");
  });

  $("customHolidayBody").addEventListener("click", e => {
    const delBtn = e.target.closest("[data-del-ch]");
    if (!delBtn) return;
    store.state.customHolidays = (store.state.customHolidays || []).filter(c => c.id !== delBtn.dataset.delCh);
    store.save();
    renderAll();
  });

  // Auswertung: Details & .ics
  $("reportEmpBody").addEventListener("click", e => {
    const toggleBtn = e.target.closest("[data-toggle-emp-detail]");
    if (toggleBtn) {
      const id = toggleBtn.dataset.toggleEmpDetail;
      if (expandedReportEmpIds.has(id)) expandedReportEmpIds.delete(id);
      else expandedReportEmpIds.add(id);
      renderReports();
      return;
    }
    const icsBtn = e.target.closest("[data-ics-emp]");
    if (icsBtn) {
      try {
        const fn = exportEmployeeIcs(store.state, icsBtn.dataset.icsEmp, selectedMonth, store.env);
        showToast(`Kalenderexport (.ics) erstellt: ${fn}`);
      } catch (err) {
        showToast(err.message, "danger");
      }
    }
  });

  // Audit Filter
  $("auditCategoryFilter").addEventListener("change", renderAudit);
  $("auditSearch").addEventListener("input", renderAudit);
}

// ---------- Umgebungswechsel ----------
function switchEnvironment(newEnv) {
  if (store.env === newEnv) return;
  store.setEnv(newEnv);
  applyEnvChrome(newEnv);
  planFilter = "all";
  const nextYm = newEnv === "test" ? DEFAULT_TEST_MONTH : getCurrentYearMonth();
  syncMonthInputs(nextYm);
  if ($("holidayPreviewYear")) $("holidayPreviewYear").value = nextYm.slice(0, 4);
  expandedReportEmpIds.clear();
  resetEmployeeForm();
  resetSlotForm();
  resetHospitalForm();
  renderAll();
  updateShiftLivePreview();
  showToast(
    newEnv === "test"
      ? "Test-Umgebung aktiv: LKH Bregenz Anästhesie (23 MA, Jänner 2027)."
      : "Live-Umgebung aktiv (sauber & getrennt von Test).",
    newEnv === "test" ? "warn" : "ok"
  );
}

// ---------- Form Reset Helpers ----------
function resetEmployeeForm() {
  $("employeeForm").reset();
  $("empId").value = "";
  $("empPercent").value = 100;
  $("empMonthlyHours").value = store.state.rules.fullTimeMonthlyHours || 173;
  $("empInitialZa").value = 0;
  $("empOptOut").checked = false;
  $("empManualHours").checked = false;
  $("empFormTitle").textContent = "Mitarbeiter anlegen / bearbeiten";
  renderSpringerCheckboxes([]);
}

function editEmployee(id) {
  const emp = getEmployeeById(id);
  if (!emp) return;
  $("empId").value = emp.id;
  $("empName").value = emp.name;
  $("empShort").value = emp.short;
  $("empHospital").value = emp.stammhausId;
  $("empJob").value = emp.jobType;
  $("empSkills").value = (emp.skills || []).join(", ");
  renderSpringerCheckboxes(emp.springerHospitalIds || []);
  $("empPercent").value = emp.percent;
  $("empMonthlyHours").value = emp.monthlyHours;
  $("empInitialZa").value = emp.initialZaHours || 0;
  $("empOptOut").checked = Boolean(emp.optOut);
  $("empManualHours").checked = Boolean(emp.monthlyHoursManual);
  $("empFormTitle").textContent = `Mitarbeiter bearbeiten: ${emp.name}`;
  $("employeeForm").scrollIntoView({ behavior: "smooth", block: "center" });
}

function resetSlotForm() {
  $("slotForm").reset();
  $("slotId").value = "";
  $("slotStart").value = "07:30";
  $("slotEnd").value = "16:00";
  $("slotIsStandby").checked = false;
  $("slotSkipHolidays").checked = false;
  setCheckedWeekdays(".slot-wd-cb", [1, 2, 3, 4, 5]);
  renderSlotRoleMatrix({});
  $("slotSubmitBtn").textContent = "Schicht / Ziel-Belegung speichern";
}

function resetHospitalForm() {
  $("hospitalForm").reset();
  $("hospitalId").value = "";
}

function updateShiftFormFieldVisibility() {
  const type = $("shiftType").value;
  const isAbsence = ABSENCE_TYPES.includes(type);
  const isExtended = type === "24h" || type === "25h";
  $("shiftStartWrap").hidden = isAbsence;
  $("shiftEndWrap").hidden = isAbsence || isExtended;
  $("shiftStart").required = !isAbsence;
  $("shiftEnd").required = !isAbsence && !isExtended;
  $("shiftZaHoursWrap").hidden = type !== "za";
}

function updateShiftLivePreview() {
  const box = $("shiftLivePreview");
  const overrideWrap = $("shiftOverrideWrap");
  if (!box) return;

  if (!store.state.employees.length) {
    box.innerHTML = `<div class="alert alert-info">Noch keine Mitarbeiter angelegt – bitte zuerst im Tab <strong>Mitarbeiter &amp; Wünsche</strong> Personal erfassen.</div>`;
    overrideWrap.hidden = true;
    return;
  }

  const empId = $("shiftEmployee").value;
  const date = $("shiftDate").value;
  if (!empId || !date) {
    box.innerHTML = "";
    overrideWrap.hidden = true;
    return;
  }

  const endDate = $("shiftDateEnd").value;
  const isSeries = Boolean(endDate && endDate > date);
  const type = $("shiftType").value;

  const candidate = {
    id: "__live_preview__",
    date,
    employeeId: empId,
    hospitalId: $("shiftHospital").value,
    type,
    start: $("shiftStart").value || "07:30",
    end: $("shiftEnd").value || "16:00",
    zaHours: type === "za" && $("shiftZaHours").value ? Number($("shiftZaHours").value) : undefined,
    requiredSkill: $("shiftRequiredSkill").value.trim() || undefined
  };

  const emp = getEmployeeById(empId);
  const val = calculateShiftValuation(candidate, store.state.rules, store.state.customHolidays, emp);
  const ev = evaluateShiftPlacement(store.state, candidate);

  let html = "";

  if (isSeries) {
    const dates = enumerateDatesByWeekdays(date, endDate, getCheckedWeekdays(".shift-wd-cb"), $("shiftSkipHolidays").checked);
    html += `<div class="alert alert-info"><strong>Serien-Vorschau:</strong> Es werden <strong>${dates.length} Tag(e)</strong> zwischen ${escapeHtml(formatDateDE(date))} und ${escapeHtml(formatDateDE(endDate))} erstellt (Vorschau prüft den ersten Tag).</div>`;
  }

  if (!ABSENCE_TYPES.includes(type)) {
    const slicesText = val.slices
      .map(sl => `<span class="pill pill-muted">${escapeHtml(sl.label)}: ${formatHours(sl.hours)} × ${sl.factor.toFixed(1).replace(".", ",")}</span>`)
      .join("");
    const holidayInfo = getHolidayInfo(date, store.state.customHolidays);
    html += `
      <div class="slice-preview">
        <strong>Vorschau:</strong>
        <span class="pill pill-info">KA-AZG (1,0x): ${formatHours(val.kaAzgHours)}</span>
        <span class="pill pill-ok">Wertung: ${formatHours(val.weightedHours)}</span>
        ${val.breakHours > 0 ? `<span class="pill pill-muted">Pause: −${formatHours(val.breakHours)}</span>` : ""}
        ${type === "rufbereitschaft" ? `<span class="pill pill-info">Bereitschaft: ${formatHours(val.standbyHours)} (zählt erst bei Einsatz!)</span>` : ""}
        ${emp && emp.stammhausId !== candidate.hospitalId ? `<span class="pill pill-loan">Verleih: ${escapeHtml(getHospitalName(emp.stammhausId))} → ${escapeHtml(getHospitalName(candidate.hospitalId))}</span>` : ""}
        ${holidayInfo.isHoliday ? `<span class="pill pill-loan">Feiertag: ${escapeHtml(holidayInfo.name)}</span>` : ""}
        ${slicesText}
      </div>
    `;
  } else if (type === "za") {
    html += `<div class="slice-preview"><strong>ZA-Vorschau:</strong> <span class="pill pill-info">Abzug vom Wertungsstunden-Konto: −${formatHours(val.zaDeductHours)}</span></div>`;
  }

  if (ev.hardErrors.length > 0) {
    html += `<div class="alert alert-danger"><strong>Harte Konflikte (${ev.hardErrors.length}):</strong>${ev.hardErrors.map(e => `<span>• ${escapeHtml(e.message)}</span>`).join("")}</div>`;
    overrideWrap.hidden = false;
  } else {
    overrideWrap.hidden = true;
    $("shiftForceOverride").checked = false;
  }

  if (ev.softWarnings.length > 0) {
    html += `<div class="alert alert-warn"><strong>Hinweise (${ev.softWarnings.length}):</strong>${ev.softWarnings.map(w => `<span>• ${escapeHtml(w.message)}</span>`).join("")}</div>`;
  }

  if (ev.hardErrors.length === 0 && ev.softWarnings.length === 0 && !ABSENCE_TYPES.includes(type)) {
    html += `<div class="alert alert-ok">✓ Keine KA-AZG- oder Planungskonflikte erkannt.</div>`;
  }

  box.innerHTML = html;
}

function deleteShiftById(shiftId) {
  const s = store.state.shifts.find(x => x.id === shiftId);
  if (!s) return;
  const emp = getEmployeeById(s.employeeId);
  store.state.shifts = store.state.shifts.filter(x => x.id !== shiftId);
  store.logAudit("Dienstplan", "Dienst gelöscht", `${formatDateDE(s.date)} · ${emp?.short || "?"} · ${SHIFT_TYPES[s.type]?.label || s.type} (${getHospitalName(s.hospitalId)})`);
  store.save();
  renderAll();
  updateShiftLivePreview();
  showToast("Dienst entfernt.", "warn");
}

function prefillResourceRequest(data = {}) {
  const fromHosp = getAdminHospitalId();
  $("reqFromHospitalDisplay").value = getHospitalName(fromHosp);
  if (data.targetHospitalId && data.targetHospitalId !== fromHosp) {
    $("reqTargetHospital").value = data.targetHospitalId;
  }
  if (data.date) $("reqDate").value = data.date;
  if (data.slotName) $("reqSlotName").value = data.slotName;
  if (data.shiftType) $("reqShiftType").value = data.shiftType;
  if (data.start) $("reqStart").value = data.start;
  if (data.end) $("reqEnd").value = data.end;
  if (data.role) $("reqRole").value = data.role;
  if (data.requiredSkill !== undefined) $("reqSkill").value = data.requiredSkill;
}

// ---------- Render All ----------
function renderAll() {
  renderSelects();
  populateWeekSelect();
  renderOverview();
  renderPlan();
  renderRequestsTab();
  renderEmployees();
  renderWishes();
  renderRulesForm();
  renderSlots();
  renderHospitals();
  renderHolidays();
  renderReports();
  renderAudit();
}

function renderSelects() {
  const hospitals = store.state.hospitals;
  const adminHospId = getAdminHospitalId();
  const hospOptions = hospitals
    .map(h => `<option value="${escapeHtml(h.id)}">${escapeHtml(h.name)}</option>`)
    .join("");

  // Admin-Haus Picker
  const adminSel = $("adminHospitalSelect");
  adminSel.innerHTML = hospOptions;
  adminSel.value = adminHospId;

  ["planHospitalSelect", "shiftHospital", "empHospital", "slotHospital", "finderHospital"].forEach(id => {
    const el = $(id);
    if (!el) return;
    const prev = el.value;
    el.innerHTML = hospOptions;
    if (hospitals.some(h => h.id === prev)) el.value = prev;
    else el.value = adminHospId;
  });

  // Ziel-Spital für Anfragen (ohne eigenes Admin-Haus)
  const partnerOptions = hospitals
    .filter(h => h.id !== adminHospId)
    .map(h => `<option value="${escapeHtml(h.id)}">${escapeHtml(h.name)}</option>`)
    .join("");
  if ($("reqTargetHospital")) {
    const prev = $("reqTargetHospital").value;
    $("reqTargetHospital").innerHTML = partnerOptions || `<option value="">Kein Partner-Spital</option>`;
    if (hospitals.some(h => h.id === prev && h.id !== adminHospId)) $("reqTargetHospital").value = prev;
  }
  if ($("reqFromHospitalDisplay")) {
    $("reqFromHospitalDisplay").value = getHospitalName(adminHospId);
  }

  const filterEl = $("slotFilterHospital");
  if (filterEl) {
    const prev = filterEl.value;
    filterEl.innerHTML = `<option value="">Alle Spitäler</option>${hospOptions}`;
    if (prev && hospitals.some(h => h.id === prev)) filterEl.value = prev;
  }

  // In Dienst-/Wunsch-Dropdowns: eigenes Personal zuerst, dann markiert (Verleih)
  const activeEmps = store.state.employees
    .filter(e => !e.archived && e.stammhausId === adminHospId);
  const empOptions = activeEmps.length
    ? activeEmps
        .map(e => `<option value="${escapeHtml(e.id)}">${escapeHtml(e.short)} – ${escapeHtml(e.name)} (${escapeHtml(e.jobType)}, ${e.percent}%)</option>`)
        .join("")
    : `<option value="">– Keine eigenen Mitarbeiter im Haus –</option>`;

  ["shiftEmployee", "wishEmployee"].forEach(id => {
    const el = $(id);
    if (!el) return;
    const prev = el.value;
    el.innerHTML = empOptions;
    if (activeEmps.some(e => e.id === prev)) el.value = prev;
  });

  if ($("empSpringerHospitals") && !$("empId").value) {
    renderSpringerCheckboxes(getSelectedSpringerIds());
  }
  if ($("slotRoleMatrix") && !$("slotId").value) {
    renderSlotRoleMatrix({});
  }
  const empRoleFilter = $("empRoleFilter");
  if (empRoleFilter) {
    const prev = empRoleFilter.value;
    const roles = getKnownRoles();
    empRoleFilter.innerHTML = `<option value="">Alle Rollen</option>${roles.map(r => `<option value="${escapeHtml(r)}">${escapeHtml(r)}</option>`).join("")}`;
    if (roles.includes(prev)) empRoleFilter.value = prev;
  }
}

function populateWeekSelect() {
  const sel = $("planWeekSelect");
  if (!sel) return;
  const prev = sel.value;
  const weeks = getMonthWeeks(selectedMonth, store.state.rules.weekStartDay ?? 1);
  sel.innerHTML = weeks
    .map((w, idx) => `<option value="${escapeHtml(w.startYmd)}">Woche ${idx + 1}: ${escapeHtml(getWeekLabel(w))}</option>`)
    .join("");
  if (weeks.some(w => w.startYmd === prev)) sel.value = prev;
}

// ---------- Render Tab 0: Übersicht & Gap ----------
function renderOverview() {
  const adminHospId = getAdminHospitalId();
  const openIncoming = (store.state.resourceRequests || []).filter(
    r => r.targetHospitalId === adminHospId && r.status === "offen"
  ).length;
  const badge = $("tabRequestCount");
  if (badge) {
    badge.hidden = openIncoming === 0;
    badge.textContent = String(openIncoming);
  }

  const holSummary = computeMonthlyHolidayTargetSummary(selectedMonth, store.state.customHolidays || []);
  const ownEmps = store.state.employees.filter(e => !e.archived && e.stammhausId === adminHospId).length;
  const openReqsTotal = (store.state.resourceRequests || []).filter(r => r.status === "offen").length;

  $("overviewStatusKpis").innerHTML = `
    <div class="kpi-card">
      <span class="kpi-label">Aktive Umgebung</span>
      <span class="kpi-value">${store.env.toUpperCase()}</span>
      <span class="kpi-sub">${store.env === "test" ? "Getrennte Testdaten (2027-01)" : "Sauberer Produktivspeicher"}</span>
    </div>
    <div class="kpi-card">
      <span class="kpi-label">Eigenes Personal (${escapeHtml(getHospitalName(adminHospId))})</span>
      <span class="kpi-value">${ownEmps}</span>
      <span class="kpi-sub">${store.state.hospitals.length} Spitäler im Verbund</span>
    </div>
    <div class="kpi-card">
      <span class="kpi-label">Werktags-Feiertage (${escapeHtml(selectedMonth)})</span>
      <span class="kpi-value">${holSummary.holidayDayUnits} Tag(e)</span>
      <span class="kpi-sub">${holSummary.workdaysCount} Mo–Fr → ${holSummary.netWorkdays} Netto-Arbeitstage</span>
    </div>
    <div class="kpi-card ${openReqsTotal > 0 ? "kpi-loan" : "kpi-ok"}">
      <span class="kpi-label">Offene Ressourcen-Anfragen</span>
      <span class="kpi-value">${openReqsTotal}</span>
      <span class="kpi-sub">${openIncoming} eingehend für Ihr Haus</span>
    </div>
  `;
}

// ---------- Render Tab 1: Dienstplan ----------
function renderPlan() {
  const hospId = $("planHospitalSelect").value;
  const adminHospId = getAdminHospitalId();
  const isForeign = hospId !== adminHospId;
  const ym = selectedMonth;
  if (!hospId || !ym) return;

  const isCleanLive = store.env === "live" && store.state.employees.length === 0 && store.state.shifts.length === 0;
  $("liveEmptyHint").hidden = !isCleanLive;

  // Datenschutz-Banner & Formular-Sichtbarkeit bei Fremdspital
  $("foreignHospitalPrivacyBanner").hidden = !isForeign;
  if ($("privacyOwnHospName")) $("privacyOwnHospName").textContent = getHospitalName(adminHospId);
  $("shiftEntryAccordion").hidden = isForeign;
  $("openHoursCard").hidden = isForeign || isCleanLive;

  // Feiertags-Soll-Infoleiste
  const holSum = computeMonthlyHolidayTargetSummary(ym, store.state.customHolidays || []);
  const dailyFull = (Number(store.state.rules.weeklyFullTimeHours) || 40) / 5;
  const redFull = round2(holSum.holidayDayUnits * dailyFull);
  const modeLabel =
    store.state.rules.targetHoursMode === "fixed_raw"
      ? "Pauschal (ohne Feiertags-Abzug)"
      : store.state.rules.targetHoursMode === "fixed_minus_holidays"
      ? "Pauschal minus Feiertage"
      : "Kalenderbasiert (Werktage − Feiertage)";
  const holListStr = holSum.weekdayHolidays.length
    ? holSum.weekdayHolidays.map(h => `${formatDateShortDE(h.date)} ${escapeHtml(h.name)}${h.reductionWeight < 1 ? ` (${h.reductionWeight}×)` : ""}`).join(", ")
    : "Keine Werktags-Feiertage in diesem Monat";

  $("planHolidayTargetInfo").innerHTML = `
    <span>
      <strong>Feiertags-Sollreduktion ${escapeHtml(getMonthLabelDE(ym))}:</strong>
      ${holSum.workdaysCount} Werktage (Mo–Fr) − <strong>${holSum.holidayDayUnits} Feiertagseinheit(en)</strong> = <strong>${holSum.netWorkdays} Netto-Arbeitstage</strong>
      (${formatHours(holSum.netWorkdays * dailyFull)} bei 100 % · Reduktion: −${formatHours(redFull)}) ·
      <em>${holListStr}</em>
    </span>
    <span class="pill pill-info">${escapeHtml(modeLabel)}</span>
  `;

  const viewMode = planViewMode;
  const isWeekView = viewMode === "week";
  const isCalWeekView = viewMode === "calendar_weeks";
  const isMatrixView = viewMode === "matrix";
  let dates = getMonthDates(ym);
  if (isWeekView) {
    const weeks = getMonthWeeks(ym, store.state.rules.weekStartDay ?? 1);
    const chosen = weeks.find(w => w.startYmd === $("planWeekSelect").value) || weeks[0];
    dates = chosen.dates;
  }

  const hospName = getHospitalName(hospId);
  const envBadge = store.env === "test" ? " [TEST]" : "";
  if ($("planMonthDisplay")) $("planMonthDisplay").textContent = getMonthLabelDE(ym);
  const planTableEl = $("planTable");
  planTableEl.classList.toggle("cal-grid-table", isCalWeekView);
  planTableEl.classList.toggle("mx-table", isMatrixView && !isForeign);

  renderPlanRoleFilterBar(getKnownRoles());
  $("matrixPaintBar").hidden = !(isMatrixView && !isForeign);
  if (isMatrixView && !isForeign) renderMatrixPaintBar();

  $("planTitle").textContent = `${isMatrixView ? "Dienstplan-Matrix" : isWeekView ? "Einzelwoche" : isCalWeekView ? "Kalenderwochenplan" : "Monatsplan"} ${getMonthLabelDE(ym)} – ${hospName}${envBadge}`;
  $("planSubtitle").textContent = isForeign
    ? `Anonymisierte Verbund-Ansicht für fremdes Spital – nur Ressourcen-Salden je Rolle (+ / ±0 / −), keine Personendaten`
    : `Physisch verfügbares Personal inkl. Verleihungen · Klick auf KPI-Karten filtert Gaps / Überschuss / Konflikte`;

  // Wenn Fremdspital: Datenschutz-Ansicht rendern (inkl. Kalenderwochen-Raster!)
  if (isForeign) {
    const avail = computeCrossHospitalAvailability(store.state, ym, adminHospId);
    const hospAvail = avail.hospitals.find(h => h.hospitalId === hospId);
    const dayByDate = new Map((hospAvail?.days || []).map(d => [d.date, d]));
    const dateSet = new Set(dates);
    const visibleDays = (hospAvail?.days || []).filter(d => dateSet.has(d.date));

    let foreignUnder = 0, foreignOver = 0;
    for (const d of visibleDays) {
      if (d.slots.some(s => s.status === "under")) foreignUnder++;
      if (d.slots.some(s => s.status === "over")) foreignOver++;
    }
    const foreignMatches = d => {
      if (!d) return false;
      if (planFilter === "gaps") return d.slots.some(s => s.status === "under");
      if (planFilter === "over") return d.slots.some(s => s.status === "over");
      return true;
    };
    const filteredDays = visibleDays.filter(foreignMatches);
    const filterLabel = planFilter === "gaps" ? "Bedarf / Gaps (−)" : planFilter === "over" ? "Überschuss (+)" : "";
    $("planActiveFilterBar").hidden = !filterLabel;
    if (filterLabel) $("planActiveFilterText").textContent = `Aktiver Filter: ${filterLabel} (${filteredDays.length} Tag(e))`;

    $("planKpiGrid").innerHTML = `
      <div class="kpi-card">
        <span class="kpi-label">Ansichtsmodus</span>
        <span class="kpi-value">Anonym</span>
        <span class="kpi-sub">Fremdspital (keine Namen)</span>
      </div>
      <div class="kpi-card kpi-ok kpi-clickable ${planFilter === "over" ? "kpi-active" : ""}" data-kpi-filter="over" title="Klicken zum Filtern">
        <span class="kpi-label">Tage mit Überschuss (+)</span>
        <span class="kpi-value">${foreignOver}</span>
        <span class="kpi-sub">klicken zum Filtern</span>
      </div>
      <div class="kpi-card ${foreignUnder > 0 ? "kpi-warn" : "kpi-ok"} kpi-clickable ${planFilter === "gaps" ? "kpi-active" : ""}" data-kpi-filter="gaps" title="Klicken zum Filtern">
        <span class="kpi-label">Tage mit Bedarf (−)</span>
        <span class="kpi-value">${foreignUnder}</span>
        <span class="kpi-sub">klicken zum Filtern</span>
      </div>
    `;

    if (isCalWeekView) {
      const calWeeks = getCalendarWeeksForMonth(ym);
      $("planTableHead").innerHTML = `
        <tr>
          <th style="width:82px;">KW</th>
          <th>Mo</th><th>Di</th><th>Mi</th><th>Do</th><th>Fr</th><th>Sa</th><th>So</th>
        </tr>
      `;
      $("planTableBody").innerHTML = calWeeks
        .map(cw => {
          const tds = cw.dates
            .map(dateStr => {
              const isOutside = !dateStr.startsWith(ym);
              const wd = parseLocalDate(dateStr).getDay();
              const isWe = wd === 0 || wd === 6;
              const hol = getHolidayInfo(dateStr, store.state.customHolidays || []);
              const d = dayByDate.get(dateStr);
              const cls = ["cal-cell"];
              if (isOutside) cls.push("cal-outside");
              else if (hol.isHoliday) cls.push("cal-holiday");
              else if (isWe) cls.push("cal-weekend");
              if (planFilter !== "all" && !isOutside) cls.push(foreignMatches(d) ? "cal-match" : "cal-dimmed");

              const badges = (d?.slots || [])
                .map(sl => {
                  const diffStr = sl.diff > 0 ? `+${sl.diff}` : sl.diff < 0 ? `${sl.diff}` : "±0";
                  const pCls = sl.status === "over" ? "pill-over" : sl.status === "under" ? "pill-warn" : "pill-ok";
                  return `<span class="pill ${pCls}" title="${escapeHtml(sl.role)}: ${diffStr}, Springer frei: ${sl.freePoolCount}">${escapeHtml(sl.role.split(" ")[0])} <strong>${diffStr}</strong> (P:${sl.freePoolCount})</span>`;
                })
                .join("");

              return `
                <td class="${cls.join(" ")}">
                  <div class="cal-day-head">
                    <strong>${escapeHtml(formatDateShortDE(dateStr))}</strong>
                    ${hol.isHoliday ? `<span class="holiday-badge" style="margin:0;">FT</span>` : ""}
                  </div>
                  <div class="cal-slots">${badges || `<span class="muted" style="font-size:0.7rem;">–</span>`}</div>
                </td>
              `;
            })
            .join("");
          return `<tr><td class="cal-kw-cell">KW ${cw.isoWeek}<span class="cal-kw-sub">${escapeHtml(formatDateShortDE(cw.startYmd))}–${escapeHtml(formatDateShortDE(cw.endYmd))}</span></td>${tds}</tr>`;
        })
        .join("");
      return;
    }

    $("planTableHead").innerHTML = `
      <tr>
        <th style="width:132px;">Datum</th>
        <th style="width:52px;">Tag</th>
        <th>Anonymisierte Ressourcen-Salden je Schicht &amp; Rolle (keine Personendaten!)</th>
        <th style="width:200px;">Aktion</th>
      </tr>
    `;

    $("planTableBody").innerHTML = filteredDays.length
      ? filteredDays
          .map(d => {
            const wd = parseLocalDate(d.date).getDay();
            const isWe = wd === 0 || wd === 6;
            const hol = getHolidayInfo(d.date, store.state.customHolidays || []);

            const slotsHtml = d.slots.length
              ? d.slots
                  .map(sl => {
                    const diffStr = sl.diff > 0 ? `+${sl.diff}` : sl.diff < 0 ? `${sl.diff}` : "±0";
                    const cls = sl.status === "over" ? "pill-over" : sl.status === "under" ? "pill-warn" : "pill-ok";
                    return `<div class="slot-row">
                      <span class="pill ${cls}">
                        ${escapeHtml(sl.slotName)} (${escapeHtml(sl.start)}–${escapeHtml(sl.end)}, <strong>${escapeHtml(sl.role)}</strong>):
                        <strong>${diffStr}</strong> · Springer frei: <strong>${sl.freePoolCount}</strong>
                      </span>
                      <button type="button" class="btn btn-sm btn-soft" data-foreign-request="1"
                        data-target-hospital="${escapeHtml(hospId)}" data-date="${escapeHtml(d.date)}"
                        data-role="${escapeHtml(sl.role)}" data-slot-name="${escapeHtml(sl.slotName)}"
                        data-start="${escapeHtml(sl.start)}" data-end="${escapeHtml(sl.end)}"
                        data-skill="${escapeHtml(sl.requiredSkill || "")}">📨 Anfragen</button>
                    </div>`;
                  })
                  .join("")
              : `<span class="muted">Keine Zeitfenster veröffentlicht</span>`;

            const trCls = hol.isHoliday ? "holiday" : isWe ? "weekend" : "";
            return `
              <tr class="${trCls}">
                <td class="date-cell"><strong>${escapeHtml(formatDateDE(d.date))}</strong>${hol.isHoliday ? `<br><span class="holiday-badge">${escapeHtml(hol.name)}</span>` : ""}</td>
                <td><strong>${WEEKDAYS_SHORT[wd]}</strong></td>
                <td>${slotsHtml}</td>
                <td><span class="pill pill-muted">Datenschutz: anonymisiert</span></td>
              </tr>
            `;
          })
          .join("")
      : `<tr><td colspan="4" class="muted">Keine Tage entsprechen dem aktuellen Filter.</td></tr>`;
    return;
  }

  // Eigenes Admin-Haus: volle Klartext-Planung
  const conflictMap = evaluateScheduleConflicts(store.state, ym);

  let totalPhysicalShifts = 0;
  let totalLoanInShifts = 0;
  let totalLoanOutShifts = 0;
  let totalHardConflicts = 0;
  let totalSoftWarnings = 0;
  let underTargetSlots = 0;
  let overTargetSlots = 0;

  const monthDatesSet = new Set(getMonthDates(ym));
  for (const s of store.state.shifts) {
    if (!monthDatesSet.has(s.date)) continue;
    const emp = getEmployeeById(s.employeeId);
    const ev = conflictMap.get(s.id);
    if (ev && (s.hospitalId === hospId || emp?.stammhausId === hospId)) {
      totalHardConflicts += ev.hardErrors.length;
      totalSoftWarnings += ev.softWarnings.length;
    }
    if (ABSENCE_TYPES.includes(s.type)) continue;
    const val = calculateShiftValuation(s, store.state.rules, store.state.customHolidays, emp);
    if (val.isCancelled) continue;
    if (s.hospitalId === hospId) {
      totalPhysicalShifts++;
      if (emp && emp.stammhausId !== hospId) totalLoanInShifts++;
    } else if (emp && emp.stammhausId === hospId) {
      totalLoanOutShifts++;
    }
  }

  // Tag-Status für Filter (Gaps / Überschuss / Konflikte)
  const dayStatusMap = new Map();
  for (const d of dates) {
    const covs = computeSlotCoverage(store.state, hospId, d);
    const hasUnder = covs.some(c => c.status === "under");
    const hasOver = covs.some(c => c.status === "over");
    const dayShifts = store.state.shifts.filter(s => s.date === d && s.hospitalId === hospId);
    const hasConflict = dayShifts.some(s => (conflictMap.get(s.id)?.hardErrors.length || 0) > 0);
    dayStatusMap.set(d, { hasUnder, hasOver, hasConflict, covs });
    for (const c of covs) {
      if (c.status === "under") underTargetSlots++;
      if (c.status === "over") overTargetSlots++;
    }
  }

  const dateMatchesFilter = dateStr => {
    if (planFilter === "all") return true;
    const st = dayStatusMap.get(dateStr) || { hasUnder: false, hasOver: false, hasConflict: false };
    if (planFilter === "gaps") return st.hasUnder;
    if (planFilter === "over") return st.hasOver;
    if (planFilter === "conflicts") return st.hasConflict;
    return true;
  };

  // Konflikt-Badge auf Tab
  const tabBadge = $("tabConflictCount");
  if (tabBadge) {
    tabBadge.hidden = totalHardConflicts === 0;
    tabBadge.textContent = String(totalHardConflicts);
  }

  // Offene Reststunden im eigenen Haus berechnen
  const ownEmps = store.state.employees.filter(e => !e.archived && e.stammhausId === hospId);
  const openHourEmps = ownEmps
    .map(e => computeEmployeeMonthlyReport(store.state, e.id, ym))
    .filter(r => r && r.remainingHoursToPlan >= 0.5)
    .sort((a, b) => b.remainingHoursToPlan - a.remainingHoursToPlan);

  $("openHoursCount").textContent = String(openHourEmps.length);
  $("openHoursCard").hidden = isCleanLive || openHourEmps.length === 0;
  $("openHoursList").innerHTML = openHourEmps
    .map(r => `
      <div class="open-hours-chip">
        <span><strong>${escapeHtml(r.employee.short)}</strong> ${escapeHtml(r.employee.name)} <span class="muted">(${escapeHtml(r.employee.jobType)}, ${r.employee.percent}%)</span></span>
        <span class="pill pill-info">noch <strong>${formatHours(r.remainingHoursToPlan)}</strong> offen</span>
        <button type="button" class="btn btn-sm btn-soft" data-pick-emp="${escapeHtml(r.employee.id)}">Verplanen</button>
      </div>
    `)
    .join("");

  $("planKpiGrid").innerHTML = `
    <div class="kpi-card kpi-clickable ${planFilter === "all" ? "" : ""}" data-kpi-filter="all" title="Alle Tage anzeigen">
      <span class="kpi-label">Physische Dienste (${escapeHtml(hospName)})</span>
      <span class="kpi-value">${totalPhysicalShifts}</span>
      <span class="kpi-sub">${ownEmps.length} eigene Mitarbeiter im Haus</span>
    </div>
    <div class="kpi-card kpi-loan">
      <span class="kpi-label">Verleih-Bewegung</span>
      <span class="kpi-value">+${totalLoanInShifts} / −${totalLoanOutShifts}</span>
      <span class="kpi-sub">eingeliehen / ausgeliehen</span>
    </div>
    <div class="kpi-card ${underTargetSlots > 0 ? "kpi-warn" : "kpi-ok"} kpi-clickable ${planFilter === "gaps" ? "kpi-active" : ""}" data-kpi-filter="gaps" title="Klicken, um nur Gaps (Unterdeckung) anzuzeigen">
      <span class="kpi-label">Gaps (Unter Ziel −)</span>
      <span class="kpi-value">${underTargetSlots}</span>
      <span class="kpi-sub">${planFilter === "gaps" ? "Filter aktiv ✓" : "klicken zum Filtern"}</span>
    </div>
    <div class="kpi-card ${overTargetSlots > 0 ? "kpi-ok" : ""} kpi-clickable ${planFilter === "over" ? "kpi-active" : ""}" data-kpi-filter="over" title="Klicken, um nur Überschuss-Tage anzuzeigen">
      <span class="kpi-label">Überschuss (Über Ziel +)</span>
      <span class="kpi-value">${overTargetSlots}</span>
      <span class="kpi-sub">${planFilter === "over" ? "Filter aktiv ✓" : "klicken zum Filtern"}</span>
    </div>
    <div class="kpi-card ${totalHardConflicts > 0 ? "kpi-danger" : "kpi-ok"} kpi-clickable ${planFilter === "conflicts" ? "kpi-active" : ""}" data-kpi-filter="conflicts" title="Klicken, um nur Konflikt-Tage anzuzeigen">
      <span class="kpi-label">KA-AZG / Konflikte (Rot)</span>
      <span class="kpi-value">${totalHardConflicts}</span>
      <span class="kpi-sub">${planFilter === "conflicts" ? "Filter aktiv ✓" : `${totalSoftWarnings} Soft-Warnung(en)`}</span>
    </div>
  `;

  // Aktive Filter-Leiste
  const matchCount = dates.filter(dateMatchesFilter).length;
  const filterNames = { gaps: "Nur Gaps (Unter Ziel −)", over: "Nur Überschuss-Tage (Über Ziel +)", conflicts: "Nur KA-AZG / Konflikt-Tage" };
  $("planActiveFilterBar").hidden = planFilter === "all";
  if (planFilter !== "all") {
    $("planActiveFilterText").textContent = `Filter aktiv: ${filterNames[planFilter] || planFilter} (${matchCount} Tag(e) gefunden)`;
  }

  // Hilfsfunktion: Dienst-Chip HTML
  const renderShiftChipHtml = (s, compact = false) => {
    const emp = getEmployeeById(s.employeeId);
    const ev = conflictMap.get(s.id) || { hardErrors: [], softWarnings: [] };
    const meta = getEffectiveShiftMeta(s);
    const isAbsence = ABSENCE_TYPES.includes(s.type);
    const isStandby = s.type === "rufbereitschaft";
    const isLoan = !isAbsence && emp && emp.stammhausId !== hospId;
    const actCount = Array.isArray(s.activations) ? s.activations.length : 0;

    const classes = ["shift-chip", getShiftColorClass(s.type)];
    if (isAbsence) classes.push("is-absence");
    if (isStandby) classes.push("is-standby");
    if (isLoan) classes.push("is-loan");
    if (ev.hardErrors.length > 0) classes.push("has-hard");
    else if (ev.softWarnings.length > 0) classes.push("has-soft");
    if (meta.isCancelled) classes.push("is-cancelled");

    const typeShort = SHIFT_TYPES[s.type]?.short || s.type;
    const timeLabel = isAbsence || compact
      ? ""
      : s.type === "24h" || s.type === "25h"
      ? ` ab ${meta.start}`
      : ` ${meta.start}–${meta.end}`;

    const titleParts = [
      `${emp ? emp.name : "Unbekannt"} (${SHIFT_TYPES[s.type]?.label || s.type})`,
      isLoan ? `Verleih von ${getHospitalName(emp.stammhausId)}` : "",
      s.autoGenerated ? "Auto-Vorschlag" : "",
      meta.isModified ? `Soll/Ist angepasst` : "",
      ...ev.hardErrors.map(x => `ROT: ${x.message}`),
      ...ev.softWarnings.map(x => `GELB: ${x.message}`)
    ].filter(Boolean);

    return `
      <span class="${classes.join(" ")}" draggable="true" data-drag-shift="${escapeHtml(s.id)}" title="${escapeHtml(titleParts.join("\n"))}">
        <button type="button" class="shift-chip-main" data-open-shift="${escapeHtml(s.id)}">
          ${ev.hardErrors.length > 0 ? "⚠ " : ev.softWarnings.length > 0 ? "● " : ""}
          <strong>${escapeHtml(emp ? emp.short : "?")}</strong>
          <span>${escapeHtml(typeShort + timeLabel)}</span>
          ${isLoan && !compact ? `<span class="shift-chip-tag">Verleih</span>` : ""}
          ${s.autoGenerated && !compact ? `<span class="shift-chip-tag">Auto</span>` : ""}
          ${meta.isModified && !isStandby && !compact ? `<span class="shift-chip-tag">IST</span>` : ""}
          ${isStandby && actCount > 0 && !compact ? `<span class="shift-chip-tag">${actCount}× Eins.</span>` : ""}
        </button>
        <span class="nowrap" data-export-hide>
          ${!isAbsence && !compact ? `<button type="button" class="shift-chip-act" data-sick-shift="${escapeHtml(s.id)}" title="Ausfall / Krankenstands-Assistent">🤒</button>` : ""}
          <button type="button" class="shift-chip-act" data-move-shift="${escapeHtml(s.id)}" title="Verschieben / Tauschen">⇄</button>
          <button type="button" class="shift-chip-act del" data-delete-shift="${escapeHtml(s.id)}" title="Dienst löschen">×</button>
        </span>
      </span>
    `;
  };

  // --- ANSICHT 0: KLASSISCHE MATRIX (Mitarbeiter × Tage, gruppiert nach Rolle) ---
  if (isMatrixView) {
    const filteredEmps = ownEmps
      .filter(e => !planRoleFilter || e.jobType === planRoleFilter)
      .sort((a, b) => a.jobType.localeCompare(b.jobType) || a.name.localeCompare(b.name));

    const dayHeaders = dates
      .map(d => {
        const wd = parseLocalDate(d).getDay();
        const isWe = wd === 0 || wd === 6;
        const isHol = getHolidayInfo(d, store.state.customHolidays || []).isHoliday;
        return `<th class="${isHol ? "mx-hol" : isWe ? "mx-we" : ""}" title="${escapeHtml(formatDateDE(d))}">${Number(d.slice(8, 10))}<br><span style="font-weight:500;font-size:0.62rem;">${WEEKDAYS_SHORT[wd]}</span></th>`;
      })
      .join("");

    $("planTableHead").innerHTML = `<tr><th class="mx-sticky">Mitarbeiter (nach Rolle)</th>${dayHeaders}<th class="mx-sticky-right">Ist / Soll</th></tr>`;

    const groups = new Map();
    for (const emp of filteredEmps) {
      if (!groups.has(emp.jobType)) groups.set(emp.jobType, []);
      groups.get(emp.jobType).push(emp);
    }

    const bodyRows = [];
    for (const [role, emps] of groups.entries()) {
      bodyRows.push(`<tr class="mx-group-row"><td colspan="${dates.length + 2}">${escapeHtml(role)} (${emps.length})</td></tr>`);
      for (const emp of emps) {
        const rep = computeEmployeeMonthlyReport(store.state, emp.id, ym);
        const cells = dates
          .map(d => {
            const wd = parseLocalDate(d).getDay();
            const isWe = wd === 0 || wd === 6;
            const isHol = getHolidayInfo(d, store.state.customHolidays || []).isHoliday;
            const sh = store.state.shifts.find(s => s.employeeId === emp.id && s.date === d && !s.actual?.cancelled);
            const matches = dateMatchesFilter(d);
            const tdCls = ["mx-cell"];
            if (isHol) tdCls.push("mx-hol");
            else if (isWe) tdCls.push("mx-we");
            if (planFilter !== "all") tdCls.push(matches ? "mx-match" : "mx-dim");

            let inner = "";
            if (sh) {
              const ev = conflictMap.get(sh.id) || { hardErrors: [] };
              const isLoan = !ABSENCE_TYPES.includes(sh.type) && sh.hospitalId !== emp.stammhausId;
              const code =
                sh.type === "normal" ? "T" :
                sh.type === "nacht" ? "N" :
                sh.type === "24h" ? "24" :
                sh.type === "25h" ? "25" :
                SHIFT_TYPES[sh.type]?.short || sh.type.slice(0, 2);
              inner = `<span class="mx-pill ${getShiftColorClass(sh.type)} ${ev.hardErrors.length ? "has-hard" : ""} ${isLoan ? "is-loan" : ""}" title="${escapeHtml(`${emp.name} · ${formatDateDE(d)} · ${SHIFT_TYPES[sh.type]?.label || sh.type}`)}">${escapeHtml(code)}</span>`;
            }
            return `<td class="${tdCls.join(" ")}" data-mx-cell="1" data-emp-id="${escapeHtml(emp.id)}" data-date="${escapeHtml(d)}">${inner}</td>`;
          })
          .join("");
        const pct = rep.effectiveTargetHours > 0 ? Math.round((rep.weightedHours / rep.effectiveTargetHours) * 100) : 0;
        bodyRows.push(`
          <tr>
            <td class="mx-sticky" title="${escapeHtml(emp.name)} (${emp.percent}%)"><strong>${escapeHtml(emp.short)}</strong> ${escapeHtml(emp.name)}</td>
            ${cells}
            <td class="mx-sticky-right"><strong>${formatHours(rep.weightedHours, false)}</strong>/${formatHours(rep.effectiveTargetHours, false)}<br><span class="muted">${pct}%</span></td>
          </tr>
        `);
      }
      // Soll-/Ist-Ampel-Fußzeile pro Rolle
      const covCells = dates
        .map(d => {
          const covs = (dayStatusMap.get(d)?.covs || []).filter(c => c.slot.jobType === role);
          if (!covs.length) return `<td>–</td>`;
          const actualSum = round2(covs.reduce((s, c) => s + c.actual, 0));
          const targetSum = round2(covs.reduce((s, c) => s + c.target, 0));
          const diff = round2(actualSum - targetSum);
          const cls = diff < -0.001 ? "mx-cov-under" : diff > 0.001 ? "mx-cov-over" : "mx-cov-exact";
          return `<td class="${cls}" title="${escapeHtml(role)} ${formatDateDE(d)}: ${actualSum}/${targetSum}">${actualSum}/${targetSum}</td>`;
        })
        .join("");
      bodyRows.push(`<tr class="mx-foot-row"><td class="mx-sticky">Soll/Ist ${escapeHtml(role)}</td>${covCells}<td class="mx-sticky-right">Ampel</td></tr>`);
    }

    $("planTableBody").innerHTML = bodyRows.length
      ? bodyRows.join("")
      : `<tr><td colspan="${dates.length + 2}" class="muted">Keine Mitarbeiter im gewählten Rollen-Filter.</td></tr>`;
    return;
  }

  // --- ANSICHT B: KALENDERWOCHEN (1 Woche pro Zeile, Mo–So) ---
  if (isCalWeekView) {
    const calWeeks = getCalendarWeeksForMonth(ym);
    $("planTableHead").innerHTML = `
      <tr>
        <th style="width:82px;">KW</th>
        <th>Mo</th><th>Di</th><th>Mi</th><th>Do</th><th>Fr</th><th>Sa</th><th>So</th>
      </tr>
    `;

    $("planTableBody").innerHTML = calWeeks
      .map(cw => {
        const tds = cw.dates
          .map(dateStr => {
            const isOutside = !dateStr.startsWith(ym);
            const wd = parseLocalDate(dateStr).getDay();
            const isWe = wd === 0 || wd === 6;
            const hol = getHolidayInfo(dateStr, store.state.customHolidays || []);
            const dayShifts = store.state.shifts.filter(s => s.date === dateStr && s.hospitalId === hospId);
            const covs = computeSlotCoverage(store.state, hospId, dateStr);
            const matches = !isOutside && dateMatchesFilter(dateStr);

            const cls = ["cal-cell"];
            if (isOutside) cls.push("cal-outside");
            else if (hol.isHoliday) cls.push("cal-holiday");
            else if (isWe) cls.push("cal-weekend");
            if (planFilter !== "all") cls.push(matches ? "cal-match" : "cal-dimmed");

            const slotPills = covs
              .filter(c => planFilter === "all" || (planFilter === "gaps" && c.status === "under") || (planFilter === "over" && c.status === "over") || planFilter === "conflicts")
              .map(c => {
                const diffStr = c.diff > 0 ? `+${c.diff}` : c.diff < 0 ? `${c.diff}` : "±0";
                const pillCls = c.status === "under" ? "pill-warn" : c.status === "over" ? "pill-over" : "pill-ok";
                return `<span class="pill ${pillCls}" title="${escapeHtml(c.slot.name)} (${escapeHtml(c.slot.jobType)}): ${c.actual}/${c.target}">${escapeHtml(c.slot.jobType.split(" ")[0])} ${c.actual}/${c.target} (${diffStr})</span>`;
              })
              .join("");

            return `
              <td class="${cls.join(" ")}" data-plan-date="${escapeHtml(dateStr)}">
                <div class="cal-day-head">
                  <strong>${escapeHtml(formatDateShortDE(dateStr))}</strong>
                  ${hol.isHoliday ? `<span class="holiday-badge" style="margin:0;" title="${escapeHtml(hol.name)}">FT</span>` : ""}
                </div>
                <div class="cal-chips">${dayShifts.map(s => renderShiftChipHtml(s, true)).join("")}</div>
                ${slotPills ? `<div class="cal-slots">${slotPills}</div>` : ""}
              </td>
            `;
          })
          .join("");

        return `<tr><td class="cal-kw-cell">KW ${cw.isoWeek}<span class="cal-kw-sub">${escapeHtml(formatDateShortDE(cw.startYmd))}–${escapeHtml(formatDateShortDE(cw.endYmd))}</span></td>${tds}</tr>`;
      })
      .join("");
    return;
  }

  // --- ANSICHT A/C: TAGESLISTE (Monat oder Einzelwoche) ---
  $("planTableHead").innerHTML = `
    <tr>
      <th style="width:132px;">Datum</th>
      <th style="width:52px;">Tag</th>
      <th>Eingetragene Dienste &amp; Abwesenheiten (Drag &amp; Drop zum Verschieben)</th>
      <th style="width:390px;">Ziel-Belegung (Zeitfenster-Ampel)</th>
    </tr>
  `;

  const visibleDates = dates.filter(dateMatchesFilter);
  const tbody = $("planTableBody");
  tbody.innerHTML = visibleDates.length
    ? visibleDates
        .map(dateStr => {
          const dayObj = parseLocalDate(dateStr);
          const wd = dayObj.getDay();
          const isWeekend = wd === 0 || wd === 6;
          const holiday = getHolidayInfo(dateStr, store.state.customHolidays);

          const dayShifts = store.state.shifts.filter(s => {
            if (s.date !== dateStr || s.hospitalId !== hospId) return false;
            if (!planRoleFilter) return true;
            return getEmployeeById(s.employeeId)?.jobType === planRoleFilter;
          });
          const wishes = (store.state.wishes || []).filter(w => {
            const emp = getEmployeeById(w.employeeId);
            return w.date === dateStr && emp && emp.stammhausId === hospId && (!planRoleFilter || emp.jobType === planRoleFilter);
          });
          const covs = dayStatusMap.get(dateStr)?.covs || [];
          const shownCovs = covs.filter(c => {
            if (planRoleFilter && c.slot.jobType !== planRoleFilter) return false;
            if (planFilter === "gaps") return c.status === "under";
            if (planFilter === "over") return c.status === "over";
            return true;
          });

          const shiftsHtml = dayShifts.length
            ? dayShifts.map(s => renderShiftChipHtml(s, false)).join("")
            : `<span class="muted">–</span>`;

          const wishHtml = wishes.length
            ? `<div style="margin-top:0.22rem;">${wishes
                .map(w => {
                  const emp = getEmployeeById(w.employeeId);
                  if (!emp) return "";
                  const label = w.type === "wunsch_frei" ? "Wunsch-Frei" : "Wunsch-Dienst";
                  return `<span class="pill ${w.type === "wunsch_frei" ? "pill-muted" : "pill-info"}" style="font-size:0.68rem;">${escapeHtml(emp.short)}: ${label}</span>`;
                })
                .join("")}</div>`
            : "";

          const slotsHtml = shownCovs.length
            ? shownCovs
                .map(c => {
                  const diffStr = c.diff > 0 ? `+${c.diff}` : c.diff < 0 ? `${c.diff}` : "±0";
                  const cls = c.status === "under" ? "pill-warn" : c.status === "over" ? "pill-over" : "pill-ok";
                  const skillTag = c.slot.requiredSkill ? ` [${c.slot.requiredSkill}]` : "";
                  const rbTag = c.slot.isStandby ? " (RB)" : "";
                  return `
                    <div class="slot-row">
                      <span class="pill ${cls}">
                        ${escapeHtml(c.slot.name)}${escapeHtml(rbTag)} (${escapeHtml(c.slot.jobType)}${escapeHtml(skillTag)}):
                        <strong>${c.actual}/${c.target} (${diffStr})</strong>
                      </span>
                      ${
                        c.status === "under"
                          ? `<span class="nowrap" data-export-hide>
                              <button type="button" class="btn btn-sm btn-soft" data-slot-finder="1" data-date="${escapeHtml(dateStr)}" data-hospital="${escapeHtml(hospId)}" data-slot-id="${escapeHtml(c.slot.id)}" title="Internen Einspringer suchen">🔎</button>
                              <button type="button" class="btn btn-sm btn-secondary" data-slot-request="1" data-date="${escapeHtml(dateStr)}" data-slot-id="${escapeHtml(c.slot.id)}" title="Ressource bei Partner-Spital anfragen">📨</button>
                             </span>`
                          : ""
                      }
                    </div>
                  `;
                })
                .join("")
            : `<span class="muted" style="font-size:0.78rem;">${holiday.isHoliday ? "Feiertag (Regel-Slots ausgesetzt)" : "Kein Zeitfenster definiert"}</span>`;

          const trCls = holiday.isHoliday ? "holiday" : isWeekend ? "weekend" : "";
          return `
            <tr class="${trCls}" data-plan-date="${escapeHtml(dateStr)}">
              <td class="date-cell">
                <strong>${escapeHtml(formatDateDE(dateStr))}</strong>
                ${holiday.isHoliday ? `<br><span class="holiday-badge">${escapeHtml(holiday.name)}</span>` : ""}
              </td>
              <td><strong>${WEEKDAYS_SHORT[wd]}</strong></td>
              <td>${shiftsHtml}${wishHtml}</td>
              <td>${slotsHtml}</td>
            </tr>
          `;
        })
        .join("")
    : `<tr><td colspan="4" class="muted">Keine Tage entsprechen dem aktuellen Filter.</td></tr>`;
}

// ---------- Render Tab 2: Ressourcen-Anfragen & Anonyme Verbund-Matrix ----------
function renderRequestsTab() {
  const adminHospId = getAdminHospitalId();
  $("reqAdminInfo").textContent = `Admin-Haus: ${getHospitalName(adminHospId)}`;
  $("reqFromHospitalDisplay").value = getHospitalName(adminHospId);

  const filterRole = $("reqRoleFilter").value;
  const avail = computeCrossHospitalAvailability(store.state, selectedMonth, adminHospId, filterRole);

  // Rollen-Filter befüllen
  const prevRole = $("reqRoleFilter").value;
  $("reqRoleFilter").innerHTML = `<option value="">Alle Rollen</option>${avail.roles
    .map(r => `<option value="${escapeHtml(r)}">${escapeHtml(r)}</option>`)
    .join("")}`;
  if (avail.roles.includes(prevRole)) $("reqRoleFilter").value = prevRole;

  // Matrix: Zeilen = Tage, Spalten = Spitäler (fremde strikt anonym!)
  const dates = getMonthDates(selectedMonth);
  $("crossHospitalMatrixHead").innerHTML = `
    <tr>
      <th style="width:110px;">Datum</th>
      <th style="width:45px;">Tag</th>
      ${avail.hospitals
        .map(h => `<th>${escapeHtml(h.hospitalName)} ${h.isOwnHospital ? `<span class="pill pill-info" style="font-size:0.65rem;">Eigenes Haus</span>` : `<span class="pill pill-muted" style="font-size:0.65rem;">Anonym</span>`}</th>`)
        .join("")}
    </tr>
  `;

  $("crossHospitalMatrixBody").innerHTML = dates
    .map((dateStr, idx) => {
      const wd = parseLocalDate(dateStr).getDay();
      const isWe = wd === 0 || wd === 6;
      const hol = getHolidayInfo(dateStr, store.state.customHolidays || []);
      const cells = avail.hospitals
        .map(h => {
          const dayInfo = h.days[idx];
          if (!dayInfo || !dayInfo.slots.length) {
            return `<td class="matrix-cell"><span class="muted">–</span></td>`;
          }
          const badges = dayInfo.slots
            .map(sl => {
              const diffStr = sl.diff > 0 ? `+${sl.diff}` : sl.diff < 0 ? `${sl.diff}` : "±0";
              const cls = sl.status === "over" ? "matrix-over" : sl.status === "under" ? "matrix-under" : "matrix-exact";
              const btn = !h.isOwnHospital
                ? `<button type="button" class="btn-link" style="font-size:0.7rem;margin-left:0.25rem;" data-matrix-req="1"
                     data-target-hospital="${escapeHtml(h.hospitalId)}" data-date="${escapeHtml(dateStr)}"
                     data-role="${escapeHtml(sl.role)}" data-slot-name="${escapeHtml(sl.slotName)}"
                     data-start="${escapeHtml(sl.start)}" data-end="${escapeHtml(sl.end)}"
                     data-skill="${escapeHtml(sl.requiredSkill || "")}">Anfragen</button>`
                : "";
              return `<div style="margin:0.12rem 0;"><span class="matrix-badge ${cls}">${escapeHtml(sl.role)}: ${diffStr} (Pool: ${sl.freePoolCount})</span>${btn}</div>`;
            })
            .join("");
          return `<td class="matrix-cell" style="text-align:left;">${badges}</td>`;
        })
        .join("");

      return `<tr class="${hol.isHoliday ? "holiday" : isWe ? "weekend" : ""}">
        <td class="nowrap"><strong>${escapeHtml(formatDateShortDE(dateStr))}</strong>${hol.isHoliday ? ` <span class="holiday-badge" style="margin:0;">FT</span>` : ""}</td>
        <td>${WEEKDAYS_SHORT[wd]}</td>
        ${cells}
      </tr>`;
    })
    .join("");

  // Eingehende & ausgehende Anfragen
  const reqs = store.state.resourceRequests || [];
  const incoming = reqs.filter(r => r.targetHospitalId === adminHospId);
  const outgoing = reqs.filter(r => r.requestingHospitalId === adminHospId);

  const statusBadge = st =>
    st === "genehmigt"
      ? `<span class="pill pill-ok">Genehmigt</span>`
      : st === "abgelehnt"
      ? `<span class="pill pill-danger">Abgelehnt</span>`
      : `<span class="pill pill-warn">Offen</span>`;

  $("incomingRequestsList").innerHTML = incoming.length
    ? incoming
        .map(r => {
          const emp = r.assignedEmployeeId ? getEmployeeById(r.assignedEmployeeId) : null;
          return `
            <div class="request-card req-${r.status === "genehmigt" ? "approved" : r.status === "abgelehnt" ? "rejected" : "open"}">
              <div>
                <strong>${escapeHtml(formatDateDE(r.date))} · ${escapeHtml(r.role)}</strong> ${statusBadge(r.status)}<br>
                <span class="muted" style="font-size:0.78rem;">Von <strong>${escapeHtml(getHospitalName(r.requestingHospitalId))}</strong> · ${escapeHtml(r.slotName)} (${escapeHtml(r.start)}–${escapeHtml(r.end)})${r.requiredSkill ? ` · Skill: ${escapeHtml(r.requiredSkill)}` : ""}</span>
                ${r.note ? `<div style="font-size:0.78rem;margin-top:0.15rem;">${escapeHtml(r.note)}</div>` : ""}
                ${emp ? `<div style="font-size:0.78rem;color:var(--ok);margin-top:0.15rem;">Zugewiesen: <strong>${escapeHtml(emp.name)} (${escapeHtml(emp.short)})</strong></div>` : ""}
                ${r.status === "abgelehnt" && r.responseNote ? `<div style="font-size:0.78rem;color:var(--danger);margin-top:0.15rem;">Grund: ${escapeHtml(r.responseNote)}</div>` : ""}
              </div>
              <div>
                ${r.status === "offen" ? `<button type="button" class="btn btn-sm btn-primary" data-open-req="${escapeHtml(r.id)}">Prüfen / Antworten</button>` : ""}
              </div>
            </div>
          `;
        })
        .join("")
    : `<p class="muted">Keine eingehenden Ressourcen-Anfragen für ${escapeHtml(getHospitalName(adminHospId))}.</p>`;

  $("outgoingRequestsList").innerHTML = outgoing.length
    ? outgoing
        .map(r => {
          const emp = r.assignedEmployeeId ? getEmployeeById(r.assignedEmployeeId) : null;
          return `
            <div class="request-card req-${r.status === "genehmigt" ? "approved" : r.status === "abgelehnt" ? "rejected" : "open"}">
              <div>
                <strong>${escapeHtml(formatDateDE(r.date))} · ${escapeHtml(r.role)}</strong> ${statusBadge(r.status)}<br>
                <span class="muted" style="font-size:0.78rem;">An <strong>${escapeHtml(getHospitalName(r.targetHospitalId))}</strong> · ${escapeHtml(r.slotName)} (${escapeHtml(r.start)}–${escapeHtml(r.end)})</span>
                ${r.note ? `<div style="font-size:0.78rem;margin-top:0.15rem;">${escapeHtml(r.note)}</div>` : ""}
                ${emp ? `<div style="font-size:0.78rem;color:var(--ok);margin-top:0.15rem;">Freigegebene Verleih-Ressource: <strong>${escapeHtml(emp.name)}</strong> (im Dienstplan eingetragen)</div>` : ""}
                ${r.status === "abgelehnt" && r.responseNote ? `<div style="font-size:0.78rem;color:var(--danger);margin-top:0.15rem;">Antwort: ${escapeHtml(r.responseNote)}</div>` : ""}
              </div>
              <div>
                ${r.status === "offen" ? `<button type="button" class="btn btn-sm btn-danger" data-cancel-req="${escapeHtml(r.id)}">Zurückziehen</button>` : ""}
              </div>
            </div>
          `;
        })
        .join("")
    : `<p class="muted">Keine ausgehenden Ressourcen-Anfragen von ${escapeHtml(getHospitalName(adminHospId))}.</p>`;
}

function openFulfillRequestModal(reqId) {
  const req = (store.state.resourceRequests || []).find(r => r.id === reqId);
  if (!req) return;
  activeRequestId = reqId;
  const adminHospId = getAdminHospitalId();
  const candidates = findInternalCandidatesForRequest(store.state, req, adminHospId);

  $("fulfillReqTitle").textContent = `Anfrage prüfen: ${getHospitalName(req.requestingHospitalId)} (${formatDateDE(req.date)})`;
  $("fulfillReqBody").innerHTML = `
    <div class="alert alert-info">
      <strong>Gesuchte Ressource:</strong> ${escapeHtml(req.role)} · ${escapeHtml(req.slotName)} (${escapeHtml(req.start)}–${escapeHtml(req.end)})${req.requiredSkill ? ` · Pflicht-Skill: ${escapeHtml(req.requiredSkill)}` : ""}
      ${req.note ? `<span>Hinweis: ${escapeHtml(req.note)}</span>` : ""}
    </div>
    <label class="mt-1">
      Antwort-Notiz / Begründung (optional)
      <input type="text" id="reqResponseNote" placeholder="z. B. Genehmigt nach Rücksprache" />
    </label>
    <h3 class="mt-2">Eigene Mitarbeiter (${escapeHtml(getHospitalName(adminHospId))}) – KA-AZG- &amp; Skill-Prüfung</h3>
    ${
      candidates.length
        ? candidates
            .map(r => `
              <div class="candidate-card ${r.eligible ? "candidate-ok" : "candidate-bad"}">
                <div>
                  <strong>${escapeHtml(r.employee.name)} (${escapeHtml(r.employee.short)})</strong>
                  <span class="pill pill-muted">${escapeHtml(r.employee.jobType)}</span>
                  <div class="muted" style="font-size:0.78rem;">Monatsauslastung: ${formatHours(r.monthWeightedHours)} (${r.utilizationPct} %)</div>
                  ${r.hardErrors.map(e => `<div style="color:var(--danger);font-size:0.76rem;">✕ ${escapeHtml(e.message)}</div>`).join("")}
                  ${r.softWarnings.map(w => `<div style="color:var(--warn);font-size:0.76rem;">⚠ ${escapeHtml(w.message)}</div>`).join("")}
                </div>
                <div>
                  ${r.eligible ? `<button type="button" class="btn btn-sm btn-primary" data-approve-emp="${escapeHtml(r.employee.id)}">Freigeben &amp; buchen</button>` : `<span class="pill pill-danger">Blockiert</span>`}
                </div>
              </div>
            `)
            .join("")
        : `<p class="muted">Keine passenden eigenen Mitarbeiter im Stammhaus gefunden.</p>`
    }
  `;
  openModal("modalFulfillRequest");
}

// ---------- Render Tab 3: Mitarbeiter & Wünsche ----------
function renderEmployees() {
  const adminHospId = getAdminHospitalId();
  const showArchived = $("showArchivedEmployees").checked;
  const search = ($("empSearch")?.value || "").trim().toLowerCase();
  const roleFilter = $("empRoleFilter")?.value || "";
  const attrFilter = $("empAttrFilter")?.value || "";

  const ownList = store.state.employees.filter(e => {
    if (e.stammhausId !== adminHospId) return false;
    if (!showArchived && e.archived) return false;
    if (roleFilter && e.jobType !== roleFilter) return false;
    if (attrFilter === "fulltime" && Number(e.percent) < 100) return false;
    if (attrFilter === "parttime" && Number(e.percent) >= 100) return false;
    if (attrFilter === "springer" && !(e.springerHospitalIds || []).length) return false;
    if (attrFilter === "optout" && !e.optOut) return false;
    if (search) {
      const hay = `${e.name} ${e.short} ${e.jobType} ${(e.skills || []).join(" ")}`.toLowerCase();
      if (!hay.includes(search)) return false;
    }
    return true;
  });
  const foreignCount = store.state.employees.filter(e => e.stammhausId !== adminHospId && !e.archived).length;

  $("empAdminScopeLabel").textContent = getHospitalName(adminHospId);
  $("empTargetMonthTag").textContent = selectedMonth;

  const foreignBox = $("foreignEmployeesSummary");
  if (foreignCount > 0) {
    foreignBox.hidden = false;
    foreignBox.innerHTML = `<strong>Datenschutz-Trennung:</strong> In den Partner-Spitälern sind insgesamt <strong>${foreignCount} aktive Mitarbeiter</strong> hinterlegt. Personendaten sind nur für das jeweilige Admin-Haus sichtbar (oben über <em>Admin-Haus</em> umschaltbar).`;
  } else {
    foreignBox.hidden = true;
  }

  const tbody = $("employeeTableBody");
  if (!ownList.length) {
    tbody.innerHTML = `<tr><td colspan="8" class="muted">Keine passenden Mitarbeiter in ${escapeHtml(getHospitalName(adminHospId))}.</td></tr>`;
    return;
  }

  tbody.innerHTML = ownList
    .map(e => {
      const targetInfo = computeEmployeeMonthlyTarget(e, selectedMonth, store.state.rules, store.state.customHolidays);
      const skillsHtml = (e.skills || []).length
        ? e.skills.map(sk => `<span class="pill pill-skill">${escapeHtml(sk)}</span>`).join("")
        : `<span class="muted">–</span>`;
      const springerHtml = (e.springerHospitalIds || []).length
        ? `<div style="margin-top:0.18rem;">${e.springerHospitalIds.map(hid => `<span class="pill pill-loan" style="font-size:0.66rem;">Springer: ${escapeHtml(getHospitalName(hid))}</span>`).join("")}</div>`
        : "";
      return `
        <tr style="${e.archived ? "opacity:0.6;" : ""}">
          <td><strong>${escapeHtml(e.short)}</strong></td>
          <td>${escapeHtml(e.name)}${e.archived ? ` <span class="pill pill-muted">Archiv</span>` : ""}</td>
          <td>${escapeHtml(getHospitalName(e.stammhausId))}${springerHtml}</td>
          <td>${escapeHtml(e.jobType)}</td>
          <td>${skillsHtml}</td>
          <td>
            <input type="number" class="inline-pct" min="10" max="100" step="5" value="${escapeHtml(e.percent)}" data-inline-pct="${escapeHtml(e.id)}" title="Anstellung (%) direkt ändern" /> % · <strong>${formatHours(targetInfo.effectiveTarget)}</strong>
            ${targetInfo.holidayReductionHours > 0 ? `<br><span class="muted" style="font-size:0.72rem;">Basis ${formatHours(targetInfo.baseHours)} − ${formatHours(targetInfo.holidayReductionHours)} FT</span>` : ""}
          </td>
          <td>
            <label class="inline-check" style="padding:0;font-size:0.76rem;">
              <input type="checkbox" ${e.optOut ? "checked" : ""} data-inline-optout="${escapeHtml(e.id)}" />
              <span>Opt-Out</span>
            </label>
            <span class="pill pill-muted">ZA: ${formatSignedHours(e.initialZaHours || 0)}</span>
          </td>
          <td class="nowrap">
            <button type="button" class="btn btn-sm btn-soft" data-quick-abs-emp="${escapeHtml(e.id)}" title="Urlaub / Seminar / ZA / Krank erfassen">+ Abw.</button>
            <button type="button" class="btn btn-sm btn-secondary" data-edit-emp="${escapeHtml(e.id)}">Bearb.</button>
            <button type="button" class="btn btn-sm btn-soft" data-ics-emp="${escapeHtml(e.id)}">.ics</button>
            <button type="button" class="btn btn-sm btn-secondary" data-archive-emp="${escapeHtml(e.id)}">${e.archived ? "Reakt." : "Archiv"}</button>
            <button type="button" class="btn btn-sm btn-danger" data-del-emp="${escapeHtml(e.id)}">×</button>
          </td>
        </tr>
      `;
    })
    .join("");
}

function renderWishes() {
  const adminHospId = getAdminHospitalId();
  const wishes = [...(store.state.wishes || [])]
    .filter(w => getEmployeeById(w.employeeId)?.stammhausId === adminHospId)
    .sort((a, b) => a.date.localeCompare(b.date));
  const tbody = $("wishTableBody");
  if (!wishes.length) {
    tbody.innerHTML = `<tr><td colspan="5" class="muted">Keine Mitarbeiterwünsche für ${escapeHtml(getHospitalName(adminHospId))} erfasst.</td></tr>`;
    return;
  }
  tbody.innerHTML = wishes
    .map(w => {
      const emp = getEmployeeById(w.employeeId);
      const cls = w.type === "wunsch_frei" ? "pill-warn" : "pill-info";
      const label = w.type === "wunsch_frei" ? "Wunsch-Frei" : "Wunsch-Dienst";
      return `
        <tr>
          <td class="nowrap"><strong>${escapeHtml(formatDateDE(w.date))}</strong></td>
          <td>${escapeHtml(emp ? `${emp.short} – ${emp.name}` : "Unbekannt")}</td>
          <td><span class="pill ${cls}">${label}</span></td>
          <td>${escapeHtml(w.note || "–")}</td>
          <td><button type="button" class="btn btn-sm btn-danger" data-del-wish="${escapeHtml(w.id)}">Löschen</button></td>
        </tr>
      `;
    })
    .join("");
}

// ---------- Render Tab 4: Admin & Regeln ----------
function renderRulesForm() {
  const r = store.state.rules;
  $("ruleAvgMax").value = r.avgMaxWeekHours;
  $("ruleOptOutMax").value = r.optOutMaxWeekHours ?? 55;
  $("ruleSingleReg").value = r.singleMaxWeekHoursRegular ?? 60;
  $("ruleSingleExt").value = r.singleMaxWeekHoursExtended ?? 72;
  $("ruleCalcWeeks").value = r.calcPeriodWeeks;
  $("ruleWeekStart").value = String(r.weekStartDay ?? 1);
  $("ruleDailyRest").value = r.dailyRestHours;
  $("rulePost24Rest").value = r.post24hRestHours;
  $("ruleWeeklyRest").value = r.weeklyRestHours;
  $("ruleMaxConsecWe").value = r.maxConsecutiveWeekends ?? 2;
  $("ruleWeeklyFullTime").value = r.weeklyFullTimeHours ?? 40;
  $("ruleFullTimeHours").value = r.fullTimeMonthlyHours ?? 173;
  $("ruleTargetHoursMode").value = r.targetHoursMode || "calendar";
  if ($("ruleFractionalMode")) $("ruleFractionalMode").value = r.fractionalCoverageMode || "time_ratio";
  $("ruleOvertimeThreshold").value = r.overtimeThresholdHours ?? 10;

  $("ruleNightStart").value = r.nightStart || "22:00";
  $("ruleNightEnd").value = r.nightEnd || "06:00";
  $("ruleFactorNormal").value = r.factors?.normal ?? 1.0;
  $("ruleFactorNight").value = r.factors?.night ?? 1.5;
  $("ruleFactorWeekend").value = r.factors?.weekend ?? 1.5;
  $("ruleFactorHoliday").value = r.factors?.holiday ?? 2.0;
  $("ruleFactorOvertime").value = r.factors?.overtime ?? 1.5;

  const b = r.breaksByType || {};
  $("breakNormalThr").value = b.normal?.thresholdHours ?? 6;
  $("breakNormalMin").value = b.normal?.breakMinutes ?? 30;
  $("breakNightThr").value = b.nacht?.thresholdHours ?? 6;
  $("breakNightMin").value = b.nacht?.breakMinutes ?? 30;
  $("break24Min").value = b["24h"]?.breakMinutes ?? 0;
  $("break25Min").value = b["25h"]?.breakMinutes ?? 0;
  $("breakRbMin").value = b.rufbereitschaft?.breakMinutes ?? 30;
}

function renderSlots() {
  const filterHosp = $("slotFilterHospital").value;
  const order = { 1: 1, 2: 2, 3: 3, 4: 4, 5: 5, 6: 6, 0: 7 };
  const list = (store.state.slots || [])
    .filter(sl => !filterHosp || sl.hospitalId === filterHosp)
    .sort((a, b) => {
      const h = getHospitalName(a.hospitalId).localeCompare(getHospitalName(b.hospitalId));
      if (h !== 0) return h;
      const w = (order[a.weekday] || 9) - (order[b.weekday] || 9);
      if (w !== 0) return w;
      return a.name.localeCompare(b.name);
    });

  const tbody = $("slotTableBody");
  if (!list.length) {
    tbody.innerHTML = `<tr><td colspan="7" class="muted">Keine Zeitfenster angelegt.</td></tr>`;
    return;
  }

  tbody.innerHTML = list
    .map(sl => `
      <tr>
        <td>${escapeHtml(getHospitalName(sl.hospitalId))}</td>
        <td><strong>${WEEKDAYS_LONG[sl.weekday] || sl.weekday}</strong></td>
        <td>${escapeHtml(sl.name)} (${escapeHtml(sl.start)}–${escapeHtml(sl.end)})${sl.skipOnHolidays ? ` <span class="pill pill-muted" style="font-size:0.65rem;">ohne FT</span>` : ""}</td>
        <td>${escapeHtml(sl.jobType)}${sl.requiredSkill ? ` <span class="pill pill-skill">${escapeHtml(sl.requiredSkill)}</span>` : ""}</td>
        <td>${sl.isStandby ? `<span class="pill pill-info">Rufbereitschaft</span>` : `<span class="pill pill-muted">Präsenz</span>`}</td>
        <td><strong>${sl.target}</strong></td>
        <td class="nowrap">
          <button type="button" class="btn btn-sm btn-secondary" data-edit-slot="${escapeHtml(sl.id)}">Bearbeiten</button>
          <button type="button" class="btn btn-sm btn-soft" data-copy-slot="${escapeHtml(sl.id)}">Kopieren</button>
          <button type="button" class="btn btn-sm btn-danger" data-del-slot="${escapeHtml(sl.id)}">Löschen</button>
        </td>
      </tr>
    `)
    .join("");
}

function renderHospitals() {
  $("hospitalList").innerHTML = store.state.hospitals
    .map(h => `
      <div class="hospital-card">
        <div>
          <strong>${escapeHtml(h.name)}</strong>
          <small>${escapeHtml(h.department || "Keine Abteilung hinterlegt")}</small>
        </div>
        <div class="flex-row">
          <button type="button" class="btn btn-sm btn-secondary" data-edit-hosp="${escapeHtml(h.id)}">Bearbeiten</button>
          <button type="button" class="btn btn-sm btn-danger" data-del-hosp="${escapeHtml(h.id)}">×</button>
        </div>
      </div>
    `)
    .join("");
}

function renderHolidays() {
  const year = Number($("holidayPreviewYear").value) || new Date().getFullYear();
  const map = getHolidaysForYear(year, store.state.customHolidays || []);
  const entries = Array.from(map.values()).sort((a, b) => a.date.localeCompare(b.date));

  $("holidayPreviewBody").innerHTML = entries
    .map(h => `
      <tr>
        <td class="nowrap"><strong>${escapeHtml(formatDateDE(h.date))}</strong></td>
        <td>${escapeHtml(h.name)}</td>
        <td><span class="pill ${h.isCustom ? "pill-loan" : "pill-info"}">${h.isCustom ? "Land/Sonder" : "Gesetzl. AT"}</span></td>
        <td>${h.reducesTargetHours ? `−${h.reductionWeight} Tag` : "Kein Abzug"}</td>
      </tr>
    `)
    .join("");

  const customList = store.state.customHolidays || [];
  $("customHolidayBody").innerHTML = customList.length
    ? customList
        .map(ch => `
          <tr>
            <td class="nowrap">${escapeHtml(ch.monthDay)}${ch.recurring !== false ? " (jährl.)" : ""}</td>
            <td>${escapeHtml(ch.name)}</td>
            <td>${ch.factorOverride ? `${ch.factorOverride}x` : "Standard"}</td>
            <td>${ch.reducesTargetHours !== false ? `−${ch.reductionWeight ?? 1} Tag` : "0"}</td>
            <td><button type="button" class="btn btn-sm btn-danger" data-del-ch="${escapeHtml(ch.id)}">Löschen</button></td>
          </tr>
        `)
        .join("")
    : `<tr><td colspan="5" class="muted">Keine Sonderfeiertage definiert.</td></tr>`;
}

// ---------- Render Tab 5: Auswertung & Verrechnung ----------
function renderReports() {
  const ym = selectedMonth;
  const adminHospId = getAdminHospitalId();
  const envBadge = store.env === "test" ? " [TEST]" : "";
  $("empReportTitle").textContent = `Mitarbeiter-Monatsübersicht ${getMonthLabelDE(ym)} – ${getHospitalName(adminHospId)}${envBadge}`;

  const ownEmps = store.state.employees.filter(e => e.stammhausId === adminHospId);
  const empBody = $("reportEmpBody");
  if (!ownEmps.length) {
    empBody.innerHTML = `<tr><td colspan="10" class="muted">Keine eigenen Mitarbeiter in ${escapeHtml(getHospitalName(adminHospId))} vorhanden.</td></tr>`;
  } else {
    empBody.innerHTML = ownEmps
      .map(emp => {
        const rep = computeEmployeeMonthlyReport(store.state, emp.id, ym);
        const isOpen = expandedReportEmpIds.has(emp.id);
        const diffCls = rep.diffWeighted >= 0 ? "pill-ok" : "pill-warn";
        const avgCls = rep.avgOk ? "pill-ok" : "pill-danger";

        const mainRow = `
          <tr>
            <td><strong>${escapeHtml(emp.name)}</strong><br><span class="muted" style="font-size:0.75rem;">${escapeHtml(emp.short)} · ${escapeHtml(emp.jobType)} (${emp.percent}%)</span></td>
            <td>${escapeHtml(getHospitalName(emp.stammhausId))}</td>
            <td>
              <strong>${formatHours(rep.effectiveTargetHours)}</strong>
              ${rep.holidayReductionHours > 0 ? `<br><span class="muted" style="font-size:0.71rem;">${formatHours(rep.baseTargetHours)} − ${formatHours(rep.holidayReductionHours)} FT</span>` : ""}
            </td>
            <td><strong>${formatHours(rep.kaAzgHours)}</strong>${rep.breakHours > 0 ? `<br><span class="muted" style="font-size:0.72rem;">−${formatHours(rep.breakHours)} Pause</span>` : ""}</td>
            <td><span class="pill ${avgCls}">Ø ${formatHours(rep.avgWeekKaAzg)} / ${rep.avgLimit}h</span><br><span class="muted" style="font-size:0.7rem;">(${rep.calcWeeks} Wo.)</span></td>
            <td><strong>${formatHours(rep.weightedHours)}</strong><br><span class="muted" style="font-size:0.72rem;">N:${formatHours(rep.nightHours, false)} WE:${formatHours(rep.weekendHours, false)} FT:${formatHours(rep.holidayHours, false)}</span></td>
            <td>
              <span class="pill ${diffCls}">${formatSignedHours(rep.diffWeighted)}</span>
              ${rep.remainingHoursToPlan > 0 ? `<br><span class="muted" style="font-size:0.72rem;">Offen: <strong>${formatHours(rep.remainingHoursToPlan)}</strong></span>` : ""}
              <br><span class="muted" style="font-size:0.72rem;">ZA-Saldo: <strong>${formatSignedHours(rep.zaBalanceEnd)}</strong></span>
            </td>
            <td style="font-size:0.78rem;">${rep.urlaubDays} U · ${rep.zaDays} ZA<br>${rep.sickDays} KS · ${rep.trainingDays} FB/Sem${rep.otherAbsenceDays ? ` · ${rep.otherAbsenceDays} So.` : ""}</td>
            <td class="nowrap" style="font-size:0.78rem;">${rep.fairness.weekends} / ${rep.fairness.holidays} / ${rep.fairness.nights} / ${rep.fairness.shifts24h}</td>
            <td class="nowrap" data-export-hide>
              <button type="button" class="btn btn-sm btn-secondary" data-toggle-emp-detail="${escapeHtml(emp.id)}">${isOpen ? "Weniger" : "Wochen"}</button>
              <button type="button" class="btn btn-sm btn-soft" data-ics-emp="${escapeHtml(emp.id)}">.ics</button>
            </td>
          </tr>
        `;

        if (!isOpen) return mainRow;

        const weeksHtml = rep.weeks
          .map(w => `
            <div class="week-box ${w.ok ? "" : "week-bad"}">
              <strong>${escapeHtml(w.label)}</strong><br>
              KA-AZG: <strong>${formatHours(w.kaAzgHours)}</strong> / ${w.limit}h ${w.hasExtended ? "(24h)" : ""}<br>
              Längste Ruhezeit: <strong>${formatHours(w.maxRestHours)}</strong> / ${store.state.rules.weeklyRestHours}h<br>
              Wertung (Monat): ${formatHours(w.weightedMonthHours)}
            </div>
          `)
          .join("");

        return `${mainRow}
          <tr class="detail-row">
            <td colspan="10">
              <strong>Durchrechnungswochen für ${escapeHtml(emp.name)} (${escapeHtml(ym)})</strong>
              ${rep.standbyHours > 0 ? `<span class="pill pill-info" style="margin-left:0.5rem;">Rufbereitschaft: ${formatHours(rep.standbyHours)}</span>` : ""}
              ${rep.zaDeductHours > 0 ? `<span class="pill pill-warn" style="margin-left:0.5rem;">ZA-Abzug: −${formatHours(rep.zaDeductHours)}</span>` : ""}
              <div class="week-grid">${weeksHtml}</div>
            </td>
          </tr>
        `;
      })
      .join("");
  }

  // Verrechnungsbericht
  const loan = computeLoanReport(store.state, ym);
  $("loanTotalBadge").textContent = `Summe Verleih: ${formatHours(loan.totalKaAzg)} (KA-AZG) · ${formatHours(loan.totalWeighted)} (Verrechnung)`;

  $("reportLoanSummaryBody").innerHTML = loan.summaryPairs.length
    ? loan.summaryPairs
        .map(p => `
          <tr>
            <td><strong>${escapeHtml(p.fromHospitalName)}</strong></td>
            <td><strong>${escapeHtml(p.toHospitalName)}</strong></td>
            <td>${p.count}</td>
            <td>${formatHours(p.kaAzgHours)}</td>
            <td><span class="pill pill-loan">${formatHours(p.weightedHours)}</span></td>
          </tr>
        `)
        .join("")
    : `<tr><td colspan="5" class="muted">Keine spitalübergreifenden Verleihungen in ${escapeHtml(ym)}.</td></tr>`;

  $("reportLoanBody").innerHTML = loan.rows.length
    ? loan.rows
        .map(r => `
          <tr>
            <td class="nowrap">${escapeHtml(formatDateDE(r.shift.date))}</td>
            <td>${escapeHtml(r.employee.name)} (${escapeHtml(r.employee.short)})</td>
            <td>${escapeHtml(r.fromHospitalName)}</td>
            <td>${escapeHtml(r.toHospitalName)}</td>
            <td>${escapeHtml(SHIFT_TYPES[r.shift.type]?.label || r.shift.type)}</td>
            <td>${formatHours(r.kaAzgHours)}</td>
            <td><strong>${formatHours(r.weightedHours)}</strong></td>
          </tr>
        `)
        .join("")
    : `<tr><td colspan="7" class="muted">Keine Einzelnachweise vorhanden.</td></tr>`;
}

// ---------- Render Tab 6: Audit-Log ----------
function renderAudit() {
  const cat = $("auditCategoryFilter").value;
  const search = $("auditSearch").value.trim().toLowerCase();
  const list = (store.state.auditLog || []).filter(entry => {
    if (cat && entry.category !== cat) return false;
    if (search) {
      const hay = `${entry.category} ${entry.action} ${entry.details}`.toLowerCase();
      if (!hay.includes(search)) return false;
    }
    return true;
  });

  const tbody = $("auditTableBody");
  if (!list.length) {
    tbody.innerHTML = `<tr><td colspan="4" class="muted">Keine Einträge gefunden.</td></tr>`;
    return;
  }

  tbody.innerHTML = list
    .map(entry => `
      <tr>
        <td class="nowrap">${escapeHtml(formatTimestampDE(entry.timestamp))}</td>
        <td><span class="pill pill-muted">${escapeHtml(entry.category)}</span></td>
        <td><strong>${escapeHtml(entry.action)}</strong></td>
        <td>${escapeHtml(entry.details)}</td>
      </tr>
    `)
    .join("");
}

// ---------- MODAL 1: Dienst-Details, Kopieren, Zeitscheiben & Soll-/Ist ----------
function openShiftDetailModal(shiftId) {
  const shift = store.state.shifts.find(s => s.id === shiftId);
  if (!shift) return;
  activeDetailShiftId = shiftId;

  const emp = getEmployeeById(shift.employeeId);
  const val = calculateShiftValuation(shift, store.state.rules, store.state.customHolidays, emp);
  const ev = evaluateShiftPlacement(store.state, shift);
  const meta = getEffectiveShiftMeta(shift);
  const isAbsence = ABSENCE_TYPES.includes(shift.type);
  const isStandby = shift.type === "rufbereitschaft";
  const isLoan = !isAbsence && emp && emp.stammhausId !== shift.hospitalId;

  $("shiftDetailTitle").textContent = `${emp?.name || "Unbekannt"} · ${formatDateDE(shift.date)} · ${SHIFT_TYPES[shift.type]?.label || shift.type}`;

  const conflictHtml = [
    ...ev.hardErrors.map(e => `<div class="alert alert-danger"><strong>ROT (Hard):</strong> ${escapeHtml(e.message)}</div>`),
    ...ev.softWarnings.map(w => `<div class="alert alert-warn"><strong>GELB (Soft):</strong> ${escapeHtml(w.message)}</div>`)
  ].join("");

  const slicesHtml = val.slices.length
    ? val.slices
        .map(sl => `
          <tr>
            <td>${escapeHtml(sl.label)}</td>
            <td>${formatHours(sl.hours)}</td>
            <td>× ${sl.factor.toFixed(1).replace(".", ",")}</td>
            <td><strong>${formatHours(sl.weightedHours)}</strong></td>
          </tr>
        `)
        .join("")
    : `<tr><td colspan="4" class="muted">${isStandby ? "Keine tatsächliche Inanspruchnahme erfasst (0h KA-AZG)." : "Keine aktiven Zeitscheiben."}</td></tr>`;

  const activations = Array.isArray(shift.activations) ? shift.activations : [];
  const activationsHtml = isStandby
    ? `
      <div class="card mt-2 mb-0" style="background:var(--surface-2);">
        <h3>Rufbereitschaft – Tatsächliche Inanspruchnahmen</h3>
        <p class="sub-note">Erst eingetragene Einsätze zählen als KA-AZG-Arbeitszeit und lösen eine Ruhezeit-Neuberechnung aus.</p>
        <div id="activationList">
          ${
            activations.length
              ? activations
                  .map(a => `
                    <div class="activation-row">
                      <span><strong>${escapeHtml(a.date || shift.date)}</strong> · ${escapeHtml(a.start)}–${escapeHtml(a.end)} ${a.note ? `· ${escapeHtml(a.note)}` : ""}</span>
                      <button type="button" class="btn btn-sm btn-danger" data-del-activation="${escapeHtml(a.id)}">Entfernen</button>
                    </div>
                  `)
                  .join("")
              : `<p class="muted" style="font-size:0.82rem;">Noch kein Realeinsatz eingetragen.</p>`
          }
        </div>
        <form id="activationForm" class="form-grid mt-1">
          <label>Datum <input type="date" id="actDate" value="${escapeHtml(shift.date)}" required /></label>
          <label>Beginn <input type="time" id="actStart" value="20:00" required /></label>
          <label>Ende <input type="time" id="actEnd" value="22:00" required /></label>
          <label>Grund <input type="text" id="actNote" placeholder="z. B. Notfall-OP" /></label>
          <div class="form-actions">
            <button type="submit" class="btn btn-primary btn-sm">Einsatz hinzufügen</button>
          </div>
        </form>
      </div>
    `
    : "";

  const copyHtml = `
    <div class="card mt-2 mb-0" style="background:var(--surface-2);">
      <h3>Schicht auf andere Arbeitstage kopieren</h3>
      <form id="copyShiftForm">
        <div class="form-grid">
          <label>Von Datum <input type="date" id="copyStart" value="${escapeHtml(addDays(shift.date, 1))}" required /></label>
          <label>Bis Datum <input type="date" id="copyEnd" value="${escapeHtml(addDays(shift.date, 5))}" required /></label>
          <label class="inline-check">
            <input type="checkbox" id="copySkipHolidays" checked />
            <span>Feiertage aussparen</span>
          </label>
        </div>
        <div class="weekday-picker mt-1">
          <label class="wd-pill"><input type="checkbox" class="copy-wd-cb" value="1" checked /> Mo</label>
          <label class="wd-pill"><input type="checkbox" class="copy-wd-cb" value="2" checked /> Di</label>
          <label class="wd-pill"><input type="checkbox" class="copy-wd-cb" value="3" checked /> Mi</label>
          <label class="wd-pill"><input type="checkbox" class="copy-wd-cb" value="4" checked /> Do</label>
          <label class="wd-pill"><input type="checkbox" class="copy-wd-cb" value="5" checked /> Fr</label>
          <label class="wd-pill"><input type="checkbox" class="copy-wd-cb" value="6" /> Sa</label>
          <label class="wd-pill"><input type="checkbox" class="copy-wd-cb" value="0" /> So</label>
          <button type="submit" class="btn btn-primary btn-sm" style="margin-left:auto;">Kopien erstellen</button>
        </div>
      </form>
    </div>
  `;

  const actualHtml = !isAbsence
    ? `
      <div class="card mt-2 mb-0" style="background:var(--surface-2);">
        <h3>Soll-/Ist-Abgleich (Originalplan bleibt erhalten!)</h3>
        <p class="sub-note">Original-Planung: <strong>${escapeHtml(shift.start)}–${escapeHtml(shift.end)}</strong> (${formatHours(val.planned.kaAzgHours)} KA-AZG / ${formatHours(val.planned.weightedHours)} Wertung)</p>
        <form id="actualForm" class="form-grid">
          <label>Ist-Beginn <input type="time" id="actShiftStart" value="${escapeHtml(meta.start)}" /></label>
          <label>Ist-Ende <input type="time" id="actShiftEnd" value="${escapeHtml(meta.end)}" /></label>
          <label>Zusatz-Minuten <input type="number" id="actExtraMin" min="0" max="600" value="${escapeHtml(meta.extraMinutes)}" /></label>
          <label>Abweichungsgrund <input type="text" id="actReason" value="${escapeHtml(shift.actual?.reason || "")}" placeholder="z. B. Überzeit / Übergabe" /></label>
          <label class="inline-check">
            <input type="checkbox" id="actCancelled" ${meta.isCancelled ? "checked" : ""} />
            <span>Kurzfristiger Ausfall / storniert (0 h)</span>
          </label>
          <div class="form-actions">
            <button type="submit" class="btn btn-primary btn-sm">Ist-Stand speichern</button>
            ${shift.actual?.modified ? `<button type="button" id="btnResetActual" class="btn btn-secondary btn-sm">Auf Soll zurücksetzen</button>` : ""}
          </div>
        </form>
      </div>
    `
    : "";

  $("shiftDetailBody").innerHTML = `
    <div class="flex-row" style="margin-bottom:0.7rem;">
      <span class="pill pill-info">Einsatz: ${escapeHtml(getHospitalName(shift.hospitalId))}</span>
      <span class="pill pill-muted">Stammhaus: ${escapeHtml(emp ? getHospitalName(emp.stammhausId) : "-")}</span>
      ${isLoan ? `<span class="pill pill-loan">Verleihung aktiv</span>` : ""}
      ${shift.requiredSkill ? `<span class="pill pill-skill">Pflicht-Skill: ${escapeHtml(shift.requiredSkill)}</span>` : ""}
      ${shift.note ? `<span class="pill pill-muted">Notiz: ${escapeHtml(shift.note)}</span>` : ""}
    </div>

    <div class="validation-box" style="margin-top:0;margin-bottom:0.8rem;">${conflictHtml}</div>

    <div class="kpi-grid">
      <div class="kpi-card">
        <span class="kpi-label">KA-AZG Schutzzeit (1,0x)</span>
        <span class="kpi-value">${formatHours(val.kaAzgHours)}</span>
        <span class="kpi-sub">${val.breakHours > 0 ? `inkl. −${formatHours(val.breakHours)} Pause` : "netto"}</span>
      </div>
      <div class="kpi-card kpi-ok">
        <span class="kpi-label">Wertungszeit (Konto)</span>
        <span class="kpi-value">${formatHours(val.weightedHours)}</span>
        <span class="kpi-sub">N:${formatHours(val.nightHours, false)} WE:${formatHours(val.weekendHours, false)} FT:${formatHours(val.holidayHours, false)}</span>
      </div>
      ${isStandby ? `<div class="kpi-card"><span class="kpi-label">Rufbereitschaft</span><span class="kpi-value">${formatHours(val.standbyHours)}</span><span class="kpi-sub">${activations.length} Realeinsatz/-sätze</span></div>` : ""}
    </div>

    ${
      !isAbsence
        ? `<h3>Automatische Zeitscheiben-Aufschlüsselung</h3>
           <div class="table-wrap">
             <table>
               <thead><tr><th>Zeitscheibe</th><th>Stunden (1,0x)</th><th>Faktor</th><th>Wertung</th></tr></thead>
               <tbody>${slicesHtml}</tbody>
             </table>
           </div>`
        : `<p class="muted">Abwesenheitstyp: ${escapeHtml(SHIFT_TYPES[shift.type]?.label || shift.type)}${shift.type === "za" ? ` · ZA-Abzug: −${formatHours(val.zaDeductHours)}` : ""}</p>`
    }

    ${copyHtml}
    ${activationsHtml}
    ${actualHtml}
  `;

  // Listener: Schicht kopieren
  $("copyShiftForm")?.addEventListener("submit", e => {
    e.preventDefault();
    const dates = enumerateDatesByWeekdays(
      $("copyStart").value,
      $("copyEnd").value,
      getCheckedWeekdays(".copy-wd-cb"),
      $("copySkipHolidays").checked
    );
    let created = 0, skipped = 0;
    for (const d of dates) {
      const clone = {
        id: uid("sh"),
        date: d,
        employeeId: shift.employeeId,
        hospitalId: shift.hospitalId,
        type: shift.type,
        start: shift.start,
        end: shift.end,
        requiredSkill: shift.requiredSkill,
        note: shift.note ? `${shift.note} (Kopie)` : "Kopie",
        activations: []
      };
      const check = evaluateShiftPlacement(store.state, clone);
      if (check.hardErrors.length === 0) {
        store.state.shifts.push(clone);
        created++;
      } else {
        skipped++;
      }
    }
    store.logAudit("Dienstplan", "Schicht kopiert", `${emp?.short || "?"} · ${created} Kopie(n) erstellt${skipped ? `, ${skipped} wegen KA-AZG/Konflikt übersprungen` : ""}`);
    store.save();
    renderAll();
    showToast(`${created} Kopie(n) erstellt${skipped ? ` (${skipped} übersprungen)` : ""}.`, skipped ? "warn" : "ok");
  });

  // Listener: Rufbereitschafts-Einsätze
  if ($("activationForm")) {
    $("activationForm").addEventListener("submit", e => {
      e.preventDefault();
      if (!Array.isArray(shift.activations)) shift.activations = [];
      shift.activations.push({
        id: uid("act"),
        date: $("actDate").value,
        start: $("actStart").value,
        end: $("actEnd").value,
        note: $("actNote").value.trim()
      });
      store.logAudit("Soll/Ist", "Rufbereitschafts-Einsatz erfasst", `${emp?.name || ""} · ${formatDateDE($("actDate").value)} ${$("actStart").value}–${$("actEnd").value}`);
      store.save();
      renderAll();
      openShiftDetailModal(shift.id);
      showToast("Einsatz gespeichert – Ruhezeiten neu berechnet.");
    });

    $("activationList").addEventListener("click", e => {
      const btn = e.target.closest("[data-del-activation]");
      if (!btn) return;
      shift.activations = (shift.activations || []).filter(a => a.id !== btn.dataset.delActivation);
      store.logAudit("Soll/Ist", "Rufbereitschafts-Einsatz entfernt", `${emp?.name || ""} · ${formatDateDE(shift.date)}`);
      store.save();
      renderAll();
      openShiftDetailModal(shift.id);
    });
  }

  // Listener: Soll-/Ist-Abgleich
  if ($("actualForm")) {
    $("actualForm").addEventListener("submit", e => {
      e.preventDefault();
      shift.actual = {
        modified: true,
        start: $("actShiftStart").value || shift.start,
        end: $("actShiftEnd").value || shift.end,
        extraMinutes: Math.max(0, Number($("actExtraMin").value) || 0),
        cancelled: $("actCancelled").checked,
        reason: $("actReason").value.trim()
      };
      store.logAudit(
        "Soll/Ist",
        shift.actual.cancelled ? "Dienst als Ausfall markiert" : "Ist-Zeiten angepasst",
        `${emp?.name || ""} · ${formatDateDE(shift.date)}`
      );
      store.save();
      renderAll();
      openShiftDetailModal(shift.id);
      showToast("Ist-Stand gespeichert (Originalplan erhalten).");
    });

    $("btnResetActual")?.addEventListener("click", () => {
      delete shift.actual;
      store.logAudit("Soll/Ist", "Soll-/Ist-Korrektur zurückgesetzt", `${emp?.name || ""} · ${formatDateDE(shift.date)}`);
      store.save();
      renderAll();
      openShiftDetailModal(shift.id);
      showToast("Auf Original-Planung zurückgesetzt.");
    });
  }

  openModal("modalShiftDetail");
}

// ---------- MODAL 2: Einspring-Finder ----------
function openFinderModal(prefill = {}) {
  finderIgnoreShiftIds = prefill.ignoreShiftIds || [];
  $("finderDate").value = prefill.date || `${selectedMonth}-01`;
  if (prefill.hospitalId) $("finderHospital").value = prefill.hospitalId;
  $("finderType").value = prefill.type || "normal";
  $("finderStart").value = prefill.start || "07:30";
  $("finderEnd").value = prefill.end || "16:00";
  $("finderJobType").value = prefill.jobType || "";
  $("finderSkill").value = prefill.requiredSkill || "";
  $("finderResults").dataset.excludeEmp = prefill.excludeEmployeeId || "";
  openModal("modalFinder");
  runFinderSearch();
}

function runFinderSearch() {
  const adminHospId = getAdminHospitalId();
  // Datenschutz: zeigt eigene Mitarbeiter im Detail; fremde nur falls bereits angefragt/nicht im Fremd-Klartext
  const results = findReplacements(store.state, {
    date: $("finderDate").value,
    hospitalId: $("finderHospital").value,
    type: $("finderType").value,
    start: $("finderStart").value,
    end: $("finderEnd").value,
    jobType: $("finderJobType").value.trim(),
    requiredSkill: $("finderSkill").value.trim(),
    excludeEmployeeId: $("finderResults").dataset.excludeEmp || null,
    ignoreShiftIds: finderIgnoreShiftIds
  }).filter(r => r.employee.stammhausId === adminHospId);

  const foreignPool = store.state.employees.filter(
    e => !e.archived && e.stammhausId !== adminHospId && (!$("finderJobType").value.trim() || e.jobType.toLowerCase() === $("finderJobType").value.trim().toLowerCase())
  ).length;

  const eligible = results.filter(r => r.eligible);
  const blocked = results.filter(r => !r.eligible);

  const renderCard = r => `
    <div class="candidate-card ${r.eligible ? "candidate-ok" : "candidate-bad"}">
      <div>
        <strong>${escapeHtml(r.employee.name)} (${escapeHtml(r.employee.short)})</strong>
        <span class="pill pill-muted">${escapeHtml(r.employee.jobType)}</span>
        <span class="pill pill-ok">Eigenes Haus</span>
        <div class="muted" style="font-size:0.78rem;margin-top:0.2rem;">
          Monatsauslastung: ${formatHours(r.monthWeightedHours)} (${r.utilizationPct} %)
          ${(r.employee.skills || []).length ? ` · Skills: ${escapeHtml(r.employee.skills.join(", "))}` : ""}
        </div>
        ${r.hardErrors.map(e => `<div style="color:var(--danger);font-size:0.77rem;">✕ ${escapeHtml(e.message)}</div>`).join("")}
        ${r.softWarnings.map(w => `<div style="color:var(--warn);font-size:0.77rem;">⚠ ${escapeHtml(w.message)}</div>`).join("")}
      </div>
      <div>
        ${r.eligible ? `<button type="button" class="btn btn-sm btn-primary" data-assign-emp="${escapeHtml(r.employee.id)}">Einteilen</button>` : `<span class="pill pill-danger">Nicht geeignet</span>`}
      </div>
    </div>
  `;

  $("finderResults").innerHTML = `
    ${foreignPool > 0 ? `<div class="alert alert-info" style="margin-bottom:0.7rem;">Aus Datenschutzgründen werden nur Mitarbeiter aus Ihrem Admin-Haus (${escapeHtml(getHospitalName(adminHospId))}) namentlich angezeigt. In Partner-Spitälern existieren <strong>${foreignPool} potenzielle Ressourcen</strong> – nutzen Sie den Tab <strong>Ressourcen-Anfragen</strong> für eine spitalsübergreifende Anfrage.</div>` : ""}
    <h3>Geeignete interne Kandidaten (${eligible.length})</h3>
    ${eligible.length ? eligible.map(renderCard).join("") : `<div class="alert alert-warn">Kein interner Mitarbeiter kann den Dienst ohne KA-AZG-/Skill-Verstoß übernehmen.</div>`}
    ${blocked.length ? `<h3 class="mt-2">Nicht geeignet / blockiert (${blocked.length})</h3>${blocked.map(renderCard).join("")}` : ""}
  `;
}

// ---------- MODAL 3: Dienst verschieben (1 MA -> anderer MA) & Schichttausch ----------
function setMoveSwapMode(mode) {
  const isMove = mode === "move";
  $("btnModeMove").classList.toggle("active", isMove);
  $("btnModeSwap").classList.toggle("active", !isMove);
  $("moveModePanel").hidden = !isMove;
  $("swapModePanel").hidden = isMove;
  $("btnExecuteMove").hidden = !isMove;
  $("btnExecuteSwap").hidden = isMove;
}

function openMoveSwapModal(mode = "move", preselectShiftId = null, preselectDate = null) {
  const adminHospId = getAdminHospitalId();
  const workShifts = store.state.shifts
    .filter(s => !ABSENCE_TYPES.includes(s.type) && !s.actual?.cancelled && s.hospitalId === adminHospId)
    .sort((a, b) => a.date.localeCompare(b.date));

  const opts = workShifts.length
    ? workShifts
        .map(s => {
          const emp = getEmployeeById(s.employeeId);
          return `<option value="${escapeHtml(s.id)}">${escapeHtml(formatDateDE(s.date))} · ${escapeHtml(emp?.short || "?")} (${escapeHtml(emp?.name || "")}) · ${escapeHtml(SHIFT_TYPES[s.type]?.short || s.type)} ${escapeHtml(s.start)}–${escapeHtml(s.end)}</option>`;
        })
        .join("")
    : `<option value="">Keine verschiebbaren Dienste vorhanden</option>`;

  $("moveShiftSelect").innerHTML = opts;
  $("swapShiftA").innerHTML = opts;
  $("swapShiftB").innerHTML = opts;
  if (workShifts.length >= 2) $("swapShiftB").selectedIndex = 1;

  const ownEmps = store.state.employees.filter(e => !e.archived && e.stammhausId === adminHospId);
  $("moveTargetEmployee").innerHTML = ownEmps.length
    ? ownEmps.map(e => `<option value="${escapeHtml(e.id)}">${escapeHtml(e.short)} – ${escapeHtml(e.name)} (${escapeHtml(e.jobType)})</option>`).join("")
    : `<option value="">Keine Mitarbeiter</option>`;

  if (preselectShiftId && workShifts.some(s => s.id === preselectShiftId)) {
    $("moveShiftSelect").value = preselectShiftId;
    $("swapShiftA").value = preselectShiftId;
    const sh = workShifts.find(s => s.id === preselectShiftId);
    $("moveTargetDate").value = preselectDate || sh.date;
    $("moveTargetEmployee").value = preselectDate ? sh.employeeId : (ownEmps.find(e => e.id !== sh.employeeId)?.id || sh.employeeId);
  } else if (workShifts[0]) {
    $("moveTargetDate").value = workShifts[0].date;
  }

  $("moveResult").innerHTML = "";
  $("swapResult").innerHTML = "";
  $("btnExecuteMove").disabled = true;
  $("btnExecuteSwap").disabled = true;
  lastMoveCheck = null;
  lastSwapCheck = null;

  setMoveSwapMode(mode);
  openModal("modalSwap");
}

function runMoveCheck() {
  const shiftId = $("moveShiftSelect").value;
  const targetEmpId = $("moveTargetEmployee").value;
  const targetDate = $("moveTargetDate").value || null;
  const res = evaluateShiftMove(store.state, shiftId, targetEmpId, targetDate);
  lastMoveCheck = res;

  if (res.error) {
    $("moveResult").innerHTML = `<div class="alert alert-danger">${escapeHtml(res.error)}</div>`;
    $("btnExecuteMove").disabled = true;
    return;
  }

  const ev = res.evaluation;
  $("moveResult").innerHTML = `
    <div class="alert ${ev.hardErrors.length ? "alert-danger" : ev.softWarnings.length ? "alert-warn" : "alert-ok"}">
      <strong>${escapeHtml(res.fromEmp?.short || "?")} (${escapeHtml(formatDateDE(res.shift.date))}) → ${escapeHtml(res.toEmp?.name || "?")} (${escapeHtml(formatDateDE(res.candidate.date))}):</strong>
      ${ev.hardErrors.map(e => `<span>✕ ROT: ${escapeHtml(e.message)}</span>`).join("")}
      ${ev.softWarnings.map(w => `<span>⚠ GELB: ${escapeHtml(w.message)}</span>`).join("")}
      ${!ev.hardErrors.length && !ev.softWarnings.length ? `<span>✓ Vollständig regel- und skill-konform!</span>` : ""}
    </div>
  `;
  $("btnExecuteMove").disabled = !res.valid;
}

function executeMove() {
  if (!lastMoveCheck || !lastMoveCheck.valid) return;
  const shift = store.state.shifts.find(s => s.id === lastMoveCheck.shift.id);
  if (!shift) return;

  const oldEmp = lastMoveCheck.fromEmp;
  const oldDate = shift.date;
  shift.employeeId = lastMoveCheck.toEmp.id;
  shift.date = lastMoveCheck.candidate.date;

  store.logAudit(
    "Schichttausch",
    "Dienst verschoben",
    `${oldEmp?.short || "?"} (${formatDateDE(oldDate)}) → ${lastMoveCheck.toEmp.short} (${formatDateDE(shift.date)})`
  );
  store.save();
  closeModal("modalSwap");
  renderAll();
  showToast("Dienst erfolgreich verschoben.");
}

function runSwapCheck() {
  const res = evaluateShiftSwap(store.state, $("swapShiftA").value, $("swapShiftB").value);
  lastSwapCheck = res;

  if (res.error) {
    $("swapResult").innerHTML = `<div class="alert alert-danger">${escapeHtml(res.error)}</div>`;
    $("btnExecuteSwap").disabled = true;
    return;
  }

  const renderPerson = (emp, shift, ev) => `
    <div class="alert ${ev.hardErrors.length ? "alert-danger" : ev.softWarnings.length ? "alert-warn" : "alert-ok"}">
      <strong>${escapeHtml(emp?.name || "?")} übernimmt ${escapeHtml(formatDateDE(shift.date))} (${escapeHtml(SHIFT_TYPES[shift.type]?.label || shift.type)}):</strong>
      ${ev.hardErrors.map(e => `<span>✕ ROT: ${escapeHtml(e.message)}</span>`).join("")}
      ${ev.softWarnings.map(w => `<span>⚠ GELB: ${escapeHtml(w.message)}</span>`).join("")}
      ${!ev.hardErrors.length && !ev.softWarnings.length ? `<span>✓ Vollständig regel- und skill-konform!</span>` : ""}
    </div>
  `;

  $("swapResult").innerHTML = `
    <div class="validation-box" style="margin-top:0;">
      ${renderPerson(res.empA, res.shiftB, res.evalForA)}
      ${renderPerson(res.empB, res.shiftA, res.evalForB)}
    </div>
  `;
  $("btnExecuteSwap").disabled = !res.valid;
}

function executeSwap() {
  if (!lastSwapCheck || !lastSwapCheck.valid) return;
  const shiftA = store.state.shifts.find(s => s.id === lastSwapCheck.shiftA.id);
  const shiftB = store.state.shifts.find(s => s.id === lastSwapCheck.shiftB.id);
  if (!shiftA || !shiftB) return;

  const tempEmp = shiftA.employeeId;
  shiftA.employeeId = shiftB.employeeId;
  shiftB.employeeId = tempEmp;

  store.logAudit(
    "Schichttausch",
    "Schichten getauscht",
    `${lastSwapCheck.empA?.short || "?"} (${formatDateDE(shiftA.date)}) ⇄ ${lastSwapCheck.empB?.short || "?"} (${formatDateDE(shiftB.date)})`
  );
  store.save();
  closeModal("modalSwap");
  renderAll();
  showToast("Schichttausch erfolgreich durchgeführt.");
}

// ---------- v2.3: Quick-Paint Matrix Klick ----------
function handleMatrixCellClick(empId, dateStr) {
  const emp = getEmployeeById(empId);
  if (!emp || !dateStr) return;
  const existing = store.state.shifts.find(s => s.employeeId === empId && s.date === dateStr && !s.actual?.cancelled);

  if (matrixPaintBrush === "inspect") {
    if (existing) {
      openShiftDetailModal(existing.id);
    } else {
      $("shiftEmployee").value = empId;
      $("shiftDate").value = dateStr;
      $("shiftDateEnd").value = "";
      $("shiftHospital").value = emp.stammhausId;
      $("shiftEntryAccordion").open = true;
      $("shiftEntryAccordion").scrollIntoView({ behavior: "smooth", block: "center" });
      updateShiftLivePreview();
    }
    return;
  }

  if (matrixPaintBrush === "delete") {
    if (!existing) return;
    deleteShiftById(existing.id);
    return;
  }

  // Pinsel aktiv: passenden Schichttyp sofort mit KA-AZG-Prüfung eintragen!
  const type = matrixPaintBrush;
  const def = SHIFT_TYPES[type] || SHIFT_TYPES.normal;
  const cand = {
    id: uid("sh"),
    date: dateStr,
    employeeId: empId,
    hospitalId: emp.stammhausId,
    type,
    start: def.defaultStart || "07:30",
    end: def.defaultEnd || "16:00",
    note: "Quick-Paint",
    activations: []
  };

  if (existing) {
    if (existing.type === type) {
      deleteShiftById(existing.id);
      return;
    }
    const ev = evaluateShiftPlacement(store.state, cand, { ignoreShiftIds: [existing.id] });
    if (ev.hardErrors.length > 0 && !ABSENCE_TYPES.includes(type)) {
      showToast(`Blockiert: ${ev.hardErrors[0].message}`, "danger");
      return;
    }
    store.state.shifts = store.state.shifts.filter(s => s.id !== existing.id);
  } else {
    const ev = evaluateShiftPlacement(store.state, cand);
    if (ev.hardErrors.length > 0 && !ABSENCE_TYPES.includes(type)) {
      showToast(`Blockiert: ${ev.hardErrors[0].message}`, "danger");
      return;
    }
  }

  store.state.shifts.push(cand);
  store.logAudit("Dienstplan", "Quick-Paint eingetragen", `${emp.short} · ${formatDateDE(dateStr)} · ${def.label}`);
  store.save();
  renderAll();
  showToast(`${emp.short} am ${formatDateDE(dateStr)}: ${def.label} eingetragen.`);
}

// ---------- v2.3: 1-Klick Krankenstands-Assistent ----------
function openSickRescueModal(empId, startDate, endDate = null) {
  const emp = getEmployeeById(empId);
  if (!emp) return;
  $("sickEmpId").value = emp.id;
  $("sickEmpName").value = `${emp.name} (${emp.short}, ${emp.jobType})`;
  $("sickStartDate").value = startDate;
  $("sickEndDate").value = endDate || startDate;
  $("sickNote").value = "";
  const preview = buildSickRescuePlan(store.state, empId, startDate, endDate || startDate);
  lastSickRescue = preview;
  renderSickRescueResults(preview, true);
  openModal("modalSickRescue");
}

function renderSickRescueResults(rescue, isPreview = false) {
  const box = $("sickRescueResults");
  if (!box) return;
  if (!rescue || !rescue.items.length) {
    box.innerHTML = `<div class="alert alert-ok">Keine aktiven Arbeitsdienste im gewählten Zeitraum betroffen.</div>`;
    return;
  }

  box.innerHTML = `
    <h3>${isPreview ? "Vorschau betroffener Dienste" : "Betroffene Dienste & sofortige Ersatz-Optionen"} (${rescue.items.length})</h3>
    ${rescue.items
      .map(item => {
        const s = item.shift;
        const candsHtml = item.replacedBy
          ? `<div class="alert alert-ok">✓ Bereits nachbesetzt durch <strong>${escapeHtml(item.replacedBy)}</strong></div>`
          : item.internalCandidates.length
          ? `<div class="flex-row" style="margin-top:0.35rem;">
              ${item.internalCandidates
                .map(c => `<button type="button" class="btn btn-sm btn-primary" ${isPreview ? "disabled" : ""} data-rescue-assign="1" data-shift-id="${escapeHtml(s.id)}" data-emp-id="${escapeHtml(c.employee.id)}">✓ ${escapeHtml(c.employee.short)} (${escapeHtml(c.employee.name.split(" ").slice(-1)[0])}, ${c.utilizationPct}%)</button>`)
                .join("")}
            </div>`
          : `<div class="alert alert-warn" style="margin-top:0.35rem;">Kein interner Mitarbeiter ohne KA-AZG-Verstoß verfügbar.</div>`;

        const partnersHtml = item.partnerOptions.length
          ? `<div class="flex-row" style="margin-top:0.4rem;">
              <span class="muted" style="font-size:0.76rem;">Partner-Verbund (anonym):</span>
              ${item.partnerOptions
                .map(p => {
                  const diffStr = p.diff > 0 ? `+${p.diff}` : p.diff < 0 ? `${p.diff}` : "±0";
                  return `<button type="button" class="btn btn-sm btn-soft" data-rescue-request="1"
                    data-target-hospital="${escapeHtml(p.hospitalId)}" data-date="${escapeHtml(s.date)}"
                    data-role="${escapeHtml(p.role)}" data-slot-name="${escapeHtml(SHIFT_TYPES[s.type]?.label || s.type)}"
                    data-start="${escapeHtml(s.start)}" data-end="${escapeHtml(s.end)}"
                    data-skill="${escapeHtml(s.requiredSkill || "")}">📨 ${escapeHtml(p.hospitalName)} (${diffStr}, Pool: ${p.freePoolCount})</button>`;
                })
                .join("")}
            </div>`
          : "";

        return `
          <div class="sick-item-card">
            <strong>${escapeHtml(formatDateDE(s.date))} · ${escapeHtml(SHIFT_TYPES[s.type]?.label || s.type)} (${escapeHtml(s.start)}–${escapeHtml(s.end)})</strong>
            ${candsHtml}
            ${partnersHtml}
          </div>
        `;
      })
      .join("")}
  `;
}
