const STORAGE_KEY = "vlbg_ressourcenplan_v1";
const WEEKDAYS = ["So", "Mo", "Di", "Mi", "Do", "Fr", "Sa"];

const DEFAULT_STATE = {
  version: "0.1",
  hospitals: [
    { id: "lkh-bregenz", name: "LKH Bregenz" },
    { id: "lkh-hohenems", name: "LKH Hohenems" },
    { id: "kh-dornbirn", name: "KH Dornbirn" }
  ],
  rules: {
    avgMaxWeekHours: 48,
    singleMaxWeekHours: 72,
    calcPeriodWeeks: 17,
    weekStartDay: 1,
    dailyRestHours: 11,
    post24hRestHours: 24,
    weeklyRestHours: 36,
    nightStart: "22:00",
    nightEnd: "06:00",
    factorSpecial: 1.5
  },
  employees: [
    { id: "emp-1", name: "Dr. Lukas Berger", short: "LB", stammhausId: "lkh-bregenz", jobType: "Facharzt", percent: 100, monthlyHours: 173 },
    { id: "emp-2", name: "Dr. Sarah Mayer", short: "SM", stammhausId: "lkh-hohenems", jobType: "Assistenzarzt", percent: 75, monthlyHours: 130 },
    { id: "emp-3", name: "Julia Hofer", short: "JH", stammhausId: "kh-dornbirn", jobType: "DGKP", percent: 100, monthlyHours: 173 }
  ],
  slots: [
    { id: "sl-1", hospitalId: "lkh-bregenz", weekday: 1, name: "Tagdienst", start: "07:30", end: "16:00", jobType: "Facharzt", target: 1 },
    { id: "sl-2", hospitalId: "lkh-bregenz", weekday: 6, name: "24h-Wochenenddienst", start: "08:00", end: "08:00", jobType: "Facharzt", target: 1 }
  ],
  shifts: []
};

let state = loadState();

function loadState() {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return structuredClone(DEFAULT_STATE);
    return JSON.parse(raw);
  } catch {
    return structuredClone(DEFAULT_STATE);
  }
}

function saveState() {
  localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
}

function uid(prefix) {
  return `${prefix}-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
}

// Stundenberechnung (KA-AZG 1,0x vs. Wertungszeit inkl. 1,5x)
function calculateShiftHours(shift) {
  if (["urlaub", "za", "krankenstand"].includes(shift.type)) {
    return { kaAzg: 0, weighted: 0 };
  }
  if (shift.type === "rufbereitschaft") {
    return { kaAzg: 0, weighted: 0 };
  }
  if (shift.type === "24h") {
    const dateObj = new Date(shift.date + "T00:00:00");
    const isWeekend = dateObj.getDay() === 0 || dateObj.getDay() === 6;
    const nightHours = 8; // 22:00 - 06:00 Basis-Nachtfenster
    const normalHours = 24 - nightHours;
    const f = Number(state.rules.factorSpecial) || 1.5;
    const weighted = isWeekend ? 24 * f : normalHours + nightHours * f;
    return { kaAzg: 24, weighted: Math.round(weighted * 100) / 100 };
  }

  const [sh, sm] = shift.start.split(":").map(Number);
  const [eh, em] = shift.end.split(":").map(Number);
  let startMin = sh * 60 + sm;
  let endMin = eh * 60 + em;
  if (endMin <= startMin) endMin += 24 * 60;
  const totalHours = (endMin - startMin) / 60;

  const dateObj = new Date(shift.date + "T00:00:00");
  const isWeekend = dateObj.getDay() === 0 || dateObj.getDay() === 6;
  const f = Number(state.rules.factorSpecial) || 1.5;
  const weighted = isWeekend ? totalHours * f : totalHours;

  return {
    kaAzg: Math.round(totalHours * 100) / 100,
    weighted: Math.round(weighted * 100) / 100
  };
}

function getHospitalName(id) {
  return state.hospitals.find(h => h.id === id)?.name || "Unbekannt";
}

function getEmployee(id) {
  return state.employees.find(e => e.id === id);
}

// Initialisierung
document.addEventListener("DOMContentLoaded", () => {
  const now = new Date();
  const ym = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}`;
  document.getElementById("planMonthInput").value = ym;
  document.getElementById("shiftDate").value = `${ym}-01`;

  setupNavigation();
  setupForms();
  setupExports();
  renderAll();
});

function setupNavigation() {
  document.querySelectorAll(".tab").forEach(btn => {
    btn.addEventListener("click", () => {
      document.querySelectorAll(".tab").forEach(b => b.classList.remove("active"));
      document.querySelectorAll(".tab-panel").forEach(p => p.classList.remove("active"));
      btn.classList.add("active");
      document.getElementById(`tab-${btn.dataset.tab}`).classList.add("active");
      renderAll();
    });
  });

  document.getElementById("planHospitalSelect").addEventListener("change", renderPlan);
  document.getElementById("planMonthInput").addEventListener("change", () => {
    renderPlan();
    renderReports();
  });
}

function setupForms() {
  // Dienst eintragen inkl. Basis-Konfliktprüfung
  document.getElementById("shiftForm").addEventListener("submit", e => {
    e.preventDefault();
    const date = document.getElementById("shiftDate").value;
    const employeeId = document.getElementById("shiftEmployee").value;
    const hospitalId = document.getElementById("shiftHospital").value;
    const type = document.getElementById("shiftType").value;
    const start = document.getElementById("shiftStart").value;
    const end = document.getElementById("shiftEnd").value;
    const msgEl = document.getElementById("shiftValidationMsg");

    // Doppelbelegungs-Prüfung (spitalübergreifend)
    const duplicate = state.shifts.find(s => s.date === date && s.employeeId === employeeId);
    if (duplicate) {
      msgEl.innerHTML = `<span class="pill pill-danger">Konflikt: Mitarbeiter ist am ${date} bereits im ${getHospitalName(duplicate.hospitalId)} eingetragen (${duplicate.type}).</span>`;
      return;
    }

    // Ruhezeit-Warnung nach 24h-Dienst am Vortag
    const prevDate = new Date(date + "T00:00:00");
    prevDate.setDate(prevDate.getDate() - 1);
    const prevStr = prevDate.toISOString().slice(0, 10);
    const prev24 = state.shifts.find(s => s.date === prevStr && s.employeeId === employeeId && s.type === "24h");
    if (prev24 && !["urlaub", "za", "krankenstand"].includes(type)) {
      msgEl.innerHTML = `<span class="pill pill-danger">KA-AZG-Verstoß: Am Vortag (${prevStr}) war ein 24h-Dienst (min. ${state.rules.post24hRestHours}h Ruhezeit erforderlich).</span>`;
      return;
    }

    msgEl.innerHTML = "";
    state.shifts.push({ id: uid("sh"), date, employeeId, hospitalId, type, start, end });
    saveState();
    renderAll();
  });

  // Mitarbeiter speichern
  document.getElementById("employeeForm").addEventListener("submit", e => {
    e.preventDefault();
    const id = document.getElementById("empId").value;
    const payload = {
      id: id || uid("emp"),
      name: document.getElementById("empName").value.trim(),
      short: document.getElementById("empShort").value.trim().toUpperCase(),
      stammhausId: document.getElementById("empHospital").value,
      jobType: document.getElementById("empJob").value.trim(),
      percent: Number(document.getElementById("empPercent").value),
      monthlyHours: Number(document.getElementById("empMonthlyHours").value)
    };
    if (id) {
      state.employees = state.employees.map(emp => (emp.id === id ? payload : emp));
    } else {
      state.employees.push(payload);
    }
    e.target.reset();
    document.getElementById("empId").value = "";
    document.getElementById("empPercent").value = 100;
    document.getElementById("empMonthlyHours").value = 173;
    saveState();
    renderAll();
  });

  document.getElementById("empPercent").addEventListener("input", e => {
    const pct = Number(e.target.value) || 0;
    document.getElementById("empMonthlyHours").value = Math.round((173 * pct) / 100);
  });

  document.getElementById("btnResetEmpForm").addEventListener("click", () => {
    document.getElementById("employeeForm").reset();
    document.getElementById("empId").value = "";
  });

  // Admin Regeln speichern
  document.getElementById("rulesForm").addEventListener("submit", e => {
    e.preventDefault();
    state.rules = {
      avgMaxWeekHours: Number(document.getElementById("ruleAvgMax").value),
      singleMaxWeekHours: Number(document.getElementById("ruleSingleMax").value),
      calcPeriodWeeks: Number(document.getElementById("ruleCalcWeeks").value),
      weekStartDay: Number(document.getElementById("ruleWeekStart").value),
      dailyRestHours: Number(document.getElementById("ruleDailyRest").value),
      post24hRestHours: Number(document.getElementById("rulePost24Rest").value),
      weeklyRestHours: Number(document.getElementById("ruleWeeklyRest").value),
      nightStart: document.getElementById("ruleNightStart").value,
      nightEnd: document.getElementById("ruleNightEnd").value,
      factorSpecial: Number(document.getElementById("ruleFactorSpecial").value)
    };
    saveState();
    renderAll();
    alert("KA-AZG & Bewertungsregeln lokal gespeichert.");
  });

  // Zeitfenster anlegen
  document.getElementById("slotForm").addEventListener("submit", e => {
    e.preventDefault();
    state.slots.push({
      id: uid("sl"),
      hospitalId: document.getElementById("slotHospital").value,
      weekday: Number(document.getElementById("slotWeekday").value),
      name: document.getElementById("slotName").value.trim(),
      start: document.getElementById("slotStart").value,
      end: document.getElementById("slotEnd").value,
      jobType: document.getElementById("slotJobType").value.trim(),
      target: Number(document.getElementById("slotTarget").value)
    });
    e.target.reset();
    saveState();
    renderAll();
  });

  // Neues Spital anlegen
  document.getElementById("hospitalForm").addEventListener("submit", e => {
    e.preventDefault();
    const name = document.getElementById("newHospitalName").value.trim();
    if (!name) return;
    state.hospitals.push({ id: uid("hosp"), name });
    e.target.reset();
    saveState();
    renderAll();
  });

  // Demo-Reset
  document.getElementById("btnResetDemo").addEventListener("click", () => {
    if (!confirm("Alle lokalen Daten auf die Demo-Ausgangswerte zurücksetzen?")) return;
    state = structuredClone(DEFAULT_STATE);
    saveState();
    renderAll();
  });
}

function setupExports() {
  // JSON Export
  document.getElementById("btnExportJson").addEventListener("click", () => {
    const blob = new Blob([JSON.stringify(state, null, 2)], { type: "application/json" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    const stamp = new Date().toISOString().slice(0, 10);
    a.href = url;
    a.download = `ressourcenplan-backup-${stamp}.json`;
    a.click();
    URL.revokeObjectURL(url);
  });

  // JSON Import
  document.getElementById("inputImportJson").addEventListener("change", e => {
    const file = e.target.files[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      try {
        const parsed = JSON.parse(reader.result);
        if (!Array.isArray(parsed.hospitals) || !Array.isArray(parsed.employees) || !parsed.rules) {
          throw new Error("Ungültiges Backup-Format");
        }
        if (!confirm("Aktuelle Browser-Daten mit diesem Backup überschreiben?")) return;
        state = parsed;
        saveState();
        renderAll();
        alert("Backup erfolgreich importiert.");
      } catch (err) {
        alert("Import fehlgeschlagen: " + err.message);
      }
    };
    reader.readAsText(file);
    e.target.value = "";
  });

  // Bild-Export (.png)
  document.getElementById("btnExportPng").addEventListener("click", async () => {
    if (typeof html2canvas === "undefined") {
      alert("Bild-Export-Bibliothek noch nicht geladen.");
      return;
    }
    const target = document.getElementById("planExportArea");
    const canvas = await html2canvas(target, { backgroundColor: "#0f1419", scale: 2 });
    const a = document.createElement("a");
    a.href = canvas.toDataURL("image/png");
    a.download = `dienstplan-${document.getElementById("planMonthInput").value}.png`;
    a.click();
  });

  // Excel-Export (.xlsx)
  document.getElementById("btnExportXlsx").addEventListener("click", () => {
    if (typeof XLSX === "undefined") {
      alert("Excel-Bibliothek noch nicht geladen.");
      return;
    }
    const ym = document.getElementById("planMonthInput").value;
    const monthShifts = state.shifts.filter(s => s.date.startsWith(ym));

    const planRows = monthShifts.map(s => {
      const emp = getEmployee(s.employeeId);
      const hrs = calculateShiftHours(s);
      return {
        Datum: s.date,
        Einsatzspital: getHospitalName(s.hospitalId),
        Mitarbeiter: emp ? emp.name : "Unbekannt",
        Stammhaus: emp ? getHospitalName(emp.stammhausId) : "-",
        Verleihung: emp && emp.stammhausId !== s.hospitalId ? "Ja" : "Nein",
        Typ: s.type,
        Beginn: s.start,
        Ende: s.end,
        KA_AZG_Std: hrs.kaAzg,
        Wertungs_Std: hrs.weighted
      };
    });

    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(planRows.length ? planRows : [{ Hinweis: "Keine Dienste in diesem Monat" }]), "Dienstplan");
    XLSX.writeFile(wb, `ressourcenplan-${ym}.xlsx`);
  });
}

function renderAll() {
  renderSelects();
  renderRulesForm();
  renderEmployees();
  renderSlots();
  renderHospitals();
  renderPlan();
  renderReports();
}

function renderSelects() {
  const hospSelectIds = ["planHospitalSelect", "shiftHospital", "empHospital", "slotHospital"];
  hospSelectIds.forEach(id => {
    const el = document.getElementById(id);
    const prev = el.value;
    el.innerHTML = state.hospitals.map(h => `<option value="${h.id}">${h.name}</option>`).join("");
    if (state.hospitals.some(h => h.id === prev)) el.value = prev;
  });

  const empSel = document.getElementById("shiftEmployee");
  const prevEmp = empSel.value;
  empSel.innerHTML = state.employees
    .map(e => `<option value="${e.id}">${e.short} – ${e.name} (${e.jobType}, ${getHospitalName(e.stammhausId)})</option>`)
    .join("");
  if (state.employees.some(e => e.id === prevEmp)) empSel.value = prevEmp;
}

function renderRulesForm() {
  document.getElementById("ruleAvgMax").value = state.rules.avgMaxWeekHours;
  document.getElementById("ruleSingleMax").value = state.rules.singleMaxWeekHours;
  document.getElementById("ruleCalcWeeks").value = state.rules.calcPeriodWeeks;
  document.getElementById("ruleWeekStart").value = state.rules.weekStartDay;
  document.getElementById("ruleDailyRest").value = state.rules.dailyRestHours;
  document.getElementById("rulePost24Rest").value = state.rules.post24hRestHours;
  document.getElementById("ruleWeeklyRest").value = state.rules.weeklyRestHours;
  document.getElementById("ruleNightStart").value = state.rules.nightStart;
  document.getElementById("ruleNightEnd").value = state.rules.nightEnd;
  document.getElementById("ruleFactorSpecial").value = state.rules.factorSpecial;
}

function renderPlan() {
  const hospId = document.getElementById("planHospitalSelect").value;
  const ym = document.getElementById("planMonthInput").value;
  if (!ym || !hospId) return;

  const [year, month] = ym.split("-").map(Number);
  const daysInMonth = new Date(year, month, 0).getDate();
  document.getElementById("planTitle").textContent = `Monatsplan ${ym} – ${getHospitalName(hospId)}`;

  const tbody = document.getElementById("planTableBody");
  tbody.innerHTML = "";

  for (let d = 1; d <= daysInMonth; d++) {
    const dateStr = `${ym}-${String(d).padStart(2, "0")}`;
    const dayObj = new Date(dateStr + "T00:00:00");
    const wd = dayObj.getDay();
    const isWeekend = wd === 0 || wd === 6;

    const dayShifts = state.shifts.filter(s => s.date === dateStr && s.hospitalId === hospId);
    const daySlots = state.slots.filter(sl => sl.hospitalId === hospId && sl.weekday === wd);

    const shiftsHtml = dayShifts.length
      ? dayShifts.map(s => {
          const emp = getEmployee(s.employeeId);
          const isLoan = emp && emp.stammhausId !== hospId;
          const label = `${emp ? emp.short : "?"} (${s.type}${s.type === "normal" ? ` ${s.start}-${s.end}` : ""})`;
          return `<span class="pill ${isLoan ? "pill-loan" : "pill-shift"}">${label}${isLoan ? " [Verleih]" : ""}<button onclick="deleteShift('${s.id}')" title="Löschen">×</button></span>`;
        }).join("")
      : `<span style="color:var(--muted)">–</span>`;

    const slotsHtml = daySlots.length
      ? daySlots.map(sl => {
          const actual = dayShifts.filter(s => {
            const emp = getEmployee(s.employeeId);
            return emp && emp.jobType === sl.jobType && !["urlaub", "za", "krankenstand"].includes(s.type);
          }).length;
          const cls = actual >= sl.target ? "pill-ok" : "pill-warn";
          return `<span class="pill ${cls}">${sl.name} (${sl.start}–${sl.end}, ${sl.jobType}): ${actual}/${sl.target}</span>`;
        }).join("")
      : `<span style="color:var(--muted)">Kein Ziel definiert</span>`;

    const tr = document.createElement("tr");
    if (isWeekend) tr.classList.add("weekend");
    tr.innerHTML = `
      <td><strong>${dateStr}</strong></td>
      <td>${WEEKDAYS[wd]}</td>
      <td>${shiftsHtml}</td>
      <td>${slotsHtml}</td>
    `;
    tbody.appendChild(tr);
  }
}

function renderEmployees() {
  const tbody = document.getElementById("employeeTableBody");
  tbody.innerHTML = state.employees.map(e => `
    <tr>
      <td><strong>${e.short}</strong></td>
      <td>${e.name}</td>
      <td>${getHospitalName(e.stammhausId)}</td>
      <td>${e.jobType}</td>
      <td>${e.percent} %</td>
      <td>${e.monthlyHours} h</td>
      <td>
        <button class="btn btn-secondary" style="padding:0.25rem 0.5rem;font-size:0.78rem" onclick="editEmployee('${e.id}')">Bearbeiten</button>
        <button class="btn btn-danger" onclick="deleteEmployee('${e.id}')">Löschen</button>
      </td>
    </tr>
  `).join("");
}

function renderSlots() {
  const tbody = document.getElementById("slotTableBody");
  tbody.innerHTML = state.slots.map(sl => `
    <tr>
      <td>${getHospitalName(sl.hospitalId)}</td>
      <td>${WEEKDAYS[sl.weekday]}</td>
      <td>${sl.name} (${sl.start}–${sl.end})</td>
      <td>${sl.jobType}</td>
      <td>${sl.target}</td>
      <td><button class="btn btn-danger" onclick="deleteSlot('${sl.id}')">Löschen</button></td>
    </tr>
  `).join("");
}

function renderHospitals() {
  document.getElementById("hospitalList").innerHTML = state.hospitals
    .map(h => `<li>${h.name}</li>`)
    .join("");
}

function renderReports() {
  const ym = document.getElementById("planMonthInput").value;
  const monthShifts = state.shifts.filter(s => s.date.startsWith(ym));

  // Mitarbeiter-Monatsübersicht
  document.getElementById("reportEmpBody").innerHTML = state.employees.map(e => {
    const empShifts = monthShifts.filter(s => s.employeeId === e.id);
    let kaAzg = 0, weighted = 0, urlaub = 0, za = 0;
    empShifts.forEach(s => {
      if (s.type === "urlaub") urlaub++;
      if (s.type === "za") za++;
      const h = calculateShiftHours(s);
      kaAzg += h.kaAzg;
      weighted += h.weighted;
    });
    const diff = Math.round((weighted - e.monthlyHours) * 10) / 10;
    return `
      <tr>
        <td><strong>${e.name}</strong> (${e.jobType})</td>
        <td>${getHospitalName(e.stammhausId)}</td>
        <td>${e.monthlyHours} h</td>
        <td>${kaAzg} h</td>
        <td>${weighted} h</td>
        <td><span class="pill ${diff >= 0 ? "pill-ok" : "pill-warn"}">${diff > 0 ? "+" : ""}${diff} h</span></td>
        <td>${urlaub} U / ${za} ZA</td>
      </tr>
    `;
  }).join("");

  // Verrechnungsbericht (Verleihung)
  const loanShifts = monthShifts.filter(s => {
    const emp = getEmployee(s.employeeId);
    return emp && emp.stammhausId !== s.hospitalId && !["urlaub", "za", "krankenstand"].includes(s.type);
  });

  document.getElementById("reportLoanBody").innerHTML = loanShifts.length
    ? loanShifts.map(s => {
        const emp = getEmployee(s.employeeId);
        const h = calculateShiftHours(s);
        return `
          <tr>
            <td>${s.date}</td>
            <td>${emp.name}</td>
            <td>${getHospitalName(emp.stammhausId)}</td>
            <td>${getHospitalName(s.hospitalId)}</td>
            <td>${h.kaAzg} h</td>
            <td><strong>${h.weighted} h</strong></td>
          </tr>
        `;
      }).join("")
    : `<tr><td colspan="6" style="color:var(--muted)">Keine Verleihungen in diesem Monat erfasst.</td></tr>`;
}

// Globale Aktionen
window.deleteShift = id => {
  state.shifts = state.shifts.filter(s => s.id !== id);
  saveState();
  renderAll();
};

window.editEmployee = id => {
  const e = getEmployee(id);
  if (!e) return;
  document.getElementById("empId").value = e.id;
  document.getElementById("empName").value = e.name;
  document.getElementById("empShort").value = e.short;
  document.getElementById("empHospital").value = e.stammhausId;
  document.getElementById("empJob").value = e.jobType;
  document.getElementById("empPercent").value = e.percent;
  document.getElementById("empMonthlyHours").value = e.monthlyHours;
};

window.deleteEmployee = id => {
  if (!confirm("Mitarbeiter wirklich löschen?")) return;
  state.employees = state.employees.filter(e => e.id !== id);
  saveState();
  renderAll();
};

window.deleteSlot = id => {
  state.slots = state.slots.filter(sl => sl.id !== id);
  saveState();
  renderAll();
};
