// ==========================================================================
// Administration — Multi-rôles, PIN, modale confirmation, onglets & exports
// ==========================================================================

const ADMIN_ROLE_KEY = "caserne_admin_role";
const ROLE_TABS = {
  chef: ["dash", "suivi", "hist", "bilan"],
  responsable: ["dash", "inv", "anom", "inter", "suivi", "hist", "ordre", "lots", "bilan"],
  superadmin: ["dash", "inv", "anom", "inter", "suivi", "hist", "engins", "ordre", "lots", "bilan", "gestion", "save"]
};
const ROLE_LABELS = {
  chef: "Chef de centre",
  responsable: "Responsable",
  superadmin: "Super-Admin"
};

let currentAdminRole = sessionStorage.getItem(ADMIN_ROLE_KEY) || "";

// Modale de confirmation personnalisée (remplace confirm() natif)
let confirmModalResolver_ = null;

function resolveConfirmModal_(accepted) {
  const modal = document.getElementById("confirmModal");
  if (modal) modal.classList.add("hidden");
  const resolve = confirmModalResolver_;
  confirmModalResolver_ = null;
  if (typeof resolve === "function") resolve(Boolean(accepted));
}

function confirmDialog({
  title = "Confirmation",
  message = "Confirmer cette action ?",
  confirmText = "Confirmer",
  cancelText = "Annuler",
  danger = true
} = {}) {
  const modal = document.getElementById("confirmModal");
  const titleEl = document.getElementById("confirmModalTitle");
  const msgEl = document.getElementById("confirmModalMessage");
  const okBtn = document.getElementById("confirmModalOk");
  const cancelBtn = document.getElementById("confirmModalCancel");

  if (!modal || !titleEl || !msgEl || !okBtn || !cancelBtn) {
    return Promise.resolve(window.confirm(message));
  }

  if (confirmModalResolver_) {
    resolveConfirmModal_(false);
  }

  titleEl.textContent = title;
  msgEl.textContent = message;
  okBtn.textContent = confirmText;
  cancelBtn.textContent = cancelText;
  okBtn.className = danger ? "btn btn-red" : "btn btn-primary";

  modal.classList.remove("hidden");
  okBtn.focus();

  return new Promise(resolve => {
    confirmModalResolver_ = resolve;
  });
}

document.addEventListener("keydown", e => {
  if (e.key === "Escape" && confirmModalResolver_) {
    e.preventDefault();
    resolveConfirmModal_(false);
  }
});

function getRoleRank_(role) {
  const ranks = { chef: 1, responsable: 2, superadmin: 3 };
  return ranks[role] || 0;
}

function hasAdminRole_(minRole) {
  if (!isAdmin) return false;
  const effectiveRole = currentAdminRole || "superadmin";
  return getRoleRank_(effectiveRole) >= getRoleRank_(minRole);
}

function applyRolePermissionsUI_() {
  const role = currentAdminRole || "superadmin";
  const allowedTabs = ROLE_TABS[role] || ROLE_TABS.chef;

  const panel = document.getElementById("adminPanel");
  if (panel) panel.setAttribute("data-admin-role", role);

  document.querySelectorAll(".chip[data-tab]").forEach(chip => {
    const tab = chip.dataset.tab;
    chip.classList.toggle("hidden", !allowedTabs.includes(tab));
  });

  let roleBadge = document.getElementById("adminRoleBadge");
  if (!roleBadge) {
    const sub = document.querySelector(".header-sub");
    if (sub) {
      roleBadge = document.createElement("span");
      roleBadge.id = "adminRoleBadge";
      roleBadge.className = "pill";
      sub.appendChild(roleBadge);
    }
  }
  if (roleBadge) roleBadge.textContent = ROLE_LABELS[role] || role;

  const isSuper = hasAdminRole_("superadmin");
  document.querySelectorAll("[data-superadmin-only]").forEach(el => {
    el.classList.toggle("hidden", !isSuper);
  });
}

// Initialisation et authentification PIN
document.addEventListener("DOMContentLoaded", () => {
  updateSyncBadge();
  syncFromCloud(false).then(() => {
    if (isAdmin) {
      applyRolePermissionsUI_();
      renderAnomalyAlertBanner();
    }
  });
});

async function unlockAdmin() {
  const lockUntil = Number(localStorage.getItem(PIN_LOCK_KEY) || 0);
  if (Date.now() < lockUntil) {
    toast(`Verrouillé : réessayez dans ${Math.ceil((lockUntil - Date.now()) / 1000)} s`);
    return;
  }
  const input = document.getElementById("adminPinInput");
  const res = await authAdminWithPin((input?.value || "").trim());
  if (res.ok) {
    localStorage.removeItem(PIN_FAIL_KEY);
    localStorage.removeItem(PIN_LOCK_KEY);
    if (input) input.value = "";

    currentAdminRole = res.role || "superadmin";
    sessionStorage.setItem(ADMIN_ROLE_KEY, currentAdminRole);

    document.getElementById("adminLock")?.classList.add("hidden");
    document.getElementById("adminPanel")?.classList.remove("hidden");
    applyRolePermissionsUI_();

    const allowed = ROLE_TABS[currentAdminRole] || ROLE_TABS.chef;
    switchAdminTab(allowed.includes("dash") ? "dash" : allowed[0]);
    return;
  }
  const fails = Number(localStorage.getItem(PIN_FAIL_KEY) || 0) + 1;
  localStorage.setItem(PIN_FAIL_KEY, String(fails));
  if (fails >= 5) {
    localStorage.setItem(PIN_LOCK_KEY, String(Date.now() + 30000));
    toast("Trop d'essais : verrouillage 30 s");
  } else {
    toast(res.error || "Code PIN incorrect");
  }
}

// Navigation onglets et tableau de bord
function switchAdminTab(tab) {
  const role = currentAdminRole || "superadmin";
  const allowed = ROLE_TABS[role] || ROLE_TABS.chef;
  if (!allowed.includes(tab)) {
    tab = allowed[0] || "dash";
  }

  renderAnomalyAlertBanner();
  document.querySelectorAll(".chip").forEach(c => c.classList.toggle("active", c.dataset.tab === tab));
  ["dash", "inv", "anom", "inter", "suivi", "hist", "engins", "ordre", "lots", "bilan", "gestion", "save"].forEach(t => {
    document.getElementById("admin" + t.charAt(0).toUpperCase() + t.slice(1))?.classList.toggle("hidden", t !== tab);
  });
  if (tab === "dash") renderAdminDash();
  if (tab === "inv") { populateAdminEnginSelects(); populateAdminLotSelects(); toggleAddEmplacementFields(); renderAdminInventory(); }
  if (tab === "anom") renderAdminAnomalies();
  if (tab === "inter") renderAdminInter();
  if (tab === "suivi") renderAdminSuivi();
  if (tab === "hist") { populateAdminEnginSelects(); renderAdminHistory(); }
  if (tab === "engins") renderAdminEngins();
  if (tab === "ordre") renderAdminSectionOrder();
  if (tab === "lots") { populateAdminEnginSelects(); renderAdminLots(); }
  if (tab === "bilan" && typeof initBilanTab === "function") initBilanTab();
  if (tab === "gestion") renderAdminGestion();
  if (tab === "save") applyRolePermissionsUI_();
}

function hasAdminSessionProgress(s) {
  if (!s || s.deleted) return false;
  if (s.status === "inter_interrompue" || s.status === "validee") return true;
  if (Object.keys(s.validatedSections || {}).length > 0) return true;
  if (String(s.interNote || "").trim()) return true;

  const hasItemDraft = Object.values(s.itemDrafts || {}).some(d => {
    if (!d) return false;
    const hasComment = Boolean(d.comment && String(d.comment).trim());
    const hasPressure = d.pressure !== undefined && d.pressure !== null && String(d.pressure).trim() !== "";
    return d.status === "Anomalie" || hasComment || hasPressure;
  });
  if (hasItemDraft) return true;

  const v = s.vehicleDraft;
  if (!v) return false;
  return Boolean(
    (v.comment && String(v.comment).trim()) ||
    (v.niveaux && v.niveaux !== "OK") ||
    (v.eclairage && v.eclairage !== "OK") ||
    (v.gyro && v.gyro !== "OK") ||
    (v.adblue && v.adblue !== "OK") ||
    (v.carburant && v.carburant !== "Plein (4/4)")
  );
}

function getAdminRelevantSessions(includeValidated = true) {
  return (db.verifSessions || []).filter(s => {
    if (!s || s.deleted) return false;
    if (s.status === "archivee" || s.status === "annulee") return false;
    if (s.status === "validee") return includeValidated;
    if (s.status === "inter_interrompue") return true;
    return s.status === "en_cours" && hasAdminSessionProgress(s);
  });
}

function renderAnomalyAlertBanner() {
  const wrap = document.getElementById("anomAlertBanner");
  if (!wrap) return;
  const active = (db.anomalies || []).filter(a => !a.deleted && a.status !== "Géré");
  const todoCount = active.filter(a => a.status === "À faire").length;
  const closeCount = active.filter(a => a.closeRequested).length;
  if (!todoCount && !closeCount) { wrap.classList.add("hidden"); wrap.innerHTML = ""; return; }
  const parts = [];
  if (todoCount) parts.push(`${todoCount} anomalie(s) à traiter`);
  if (closeCount) parts.push(`${closeCount} demande(s) de clôture`);
  const canSeeAnom = (ROLE_TABS[currentAdminRole || "superadmin"] || []).includes("anom");
  wrap.classList.remove("hidden");
  wrap.innerHTML = `
    <div class="alert-banner">
      <div><strong>⚠️ ${escapeHtml(parts.join(" • "))}</strong></div>
      ${canSeeAnom ? `<button type="button" class="btn btn-red btn-sm" onclick="switchAdminTab('anom')">Voir</button>` : ""}
    </div>
  `;
}

function renderAdminDash() {
  const statsEl = document.getElementById("adminStats");
  const sumEl = document.getElementById("adminEnginSummary");
  const alertsEl = document.getElementById("adminDashAlerts");

  const overview = typeof getFleetOverview === "function"
    ? getFleetOverview()
    : {
        globalCompliance: 100,
        totalItems: (db.items || []).filter(i => !i.deleted).length,
        overdueCount: 0,
        absentCount: 0,
        openAnomCount: (db.anomalies || []).filter(a => !a.deleted && a.status !== "Géré").length,
        closeRequestsCount: 0,
        fleet: [],
        overdueItems: [],
        absentItems: []
      };

  const openInter = getAdminRelevantSessions(false).length;
  const compColor = overview.globalCompliance >= 90 ? "var(--ok, #16a34a)" : overview.globalCompliance >= 70 ? "var(--warn, #d97706)" : "var(--bad, #dc2626)";

  if (statsEl) {
    statsEl.innerHTML = `
      <div class="stat-box">
        <strong style="color:${compColor}">${overview.globalCompliance}%</strong>
        <span>Conformité flotte</span>
      </div>
      <div class="stat-box">
        <strong>${overview.openAnomCount}${overview.closeRequestsCount ? ` (${overview.closeRequestsCount} clôture)` : ""}</strong>
        <span>Anomalies ouvertes</span>
      </div>
      <div class="stat-box">
        <strong>${overview.overdueCount}</strong>
        <span>Contrôles en retard</span>
      </div>
      <div class="stat-box">
        <strong>${overview.absentCount}</strong>
        <span>Absents / Hôpital / Atelier</span>
      </div>
      <div class="stat-box">
        <strong>${openInter}</strong>
        <span>INTER / en cours</span>
      </div>
    `;
  }

  if (sumEl) {
    sumEl.innerHTML = `
      <div class="grid-2">
        ${overview.fleet.map(f => {
          const presenceTxt = f.presence
            ? `<div class="item-meta">🟢 En cours : <strong>${escapeHtml(f.presence.agent || "Agent")}</strong></div>`
            : "";
          const lastTxt = f.lastCheckDate
            ? `Dernière vérif : ${formatDate(f.lastCheckDate)}${f.lastCheckAgent ? ` (${escapeHtml(f.lastCheckAgent)})` : ""}`
            : "Aucune vérif enregistrée";
          return `
            <div class="item-row">
              <div style="display:flex;justify-content:space-between;align-items:center;gap:8px;flex-wrap:wrap;">
                <strong>${getEnginColorDot(f.engin)}${escapeHtml(f.engin)}</strong>
                <span class="badge ${f.stateBadge}">${escapeHtml(f.stateLabel)} • ${f.compliancePct}%</span>
              </div>
              <div class="item-meta" style="margin-top:4px;">${escapeHtml(lastTxt)}</div>
              <div class="item-meta">
                ${f.itemsCount} item(s)
                • ${f.overdueCount ? `<span class="badge badge-warn">${f.overdueCount} retard</span>` : `<span class="badge badge-ok">À jour</span>`}
                ${f.openAnomCount ? `• <span class="badge badge-bad">${f.openAnomCount} anom.</span>` : ""}
                ${f.absentCount ? `• <span class="badge badge-blue">${f.absentCount} absent(s)</span>` : ""}
              </div>
              ${presenceTxt}
            </div>
          `;
        }).join("")}
      </div>
    `;
  }

  if (alertsEl) {
    const rows = [];
    overview.overdueItems.forEach(i => {
      rows.push(`<div class="item-row"><strong>${escapeHtml(i.engin)}</strong> — ${escapeHtml(i.name)} <span class="badge badge-warn">En retard (${escapeHtml(i.freq || "")})</span></div>`);
    });
    overview.absentItems.forEach(i => {
      rows.push(`<div class="item-row"><strong>${escapeHtml(i.engin)}</strong> — ${escapeHtml(i.name)} <span class="badge badge-blue">${escapeHtml(i.statut || "Absent")}</span></div>`);
    });
    alertsEl.innerHTML = rows.length ? rows.join("") : `<div class="empty-state"><strong>RAS — aucun point d'attention urgent</strong></div>`;
  }
}

// --- 2. Inventaire V3 ---
function toggleAddEmplacementFields() {
  const type = document.getElementById("addEmplacementType")?.value || "coffre";
  const isGrouped = type === "sac" || type === "appareil";
  const sacLabel = document.getElementById("addSacLabel");
  const sacInput = document.getElementById("addSac");
  const subLabel = document.getElementById("addSousPartieLabel");
  const subInput = document.getElementById("addSousPartie");

  if (sacLabel) sacLabel.textContent = type === "appareil" ? "Nom de l'appareil" : "Nom du sac";
  if (sacInput) sacInput.placeholder = type === "appareil" ? "Ex : MEDUCORE, Aspirateur mucosités" : "Ex : Sac Secours, Sac O2";
  if (subLabel) subLabel.textContent = type === "appareil" ? "Accessoire / Sous-partie" : "Sous-partie / Poche";
  if (subInput) subInput.placeholder = type === "appareil" ? "Ex : Câbles ECG, SpO2, Batterie" : "Ex : Bilan, Trauma, Voies aériennes";

  document.getElementById("addSacWrap")?.classList.toggle("hidden", !isGrouped);
  document.getElementById("addSousPartieWrap")?.classList.toggle("hidden", !isGrouped);
}

function autoCheckAri() {
  if (/\bari\b/i.test(document.getElementById("addName")?.value || "")) {
    const el = document.getElementById("addType");
    if (el) { el.value = "pression"; toggleAddTypeFields(); }
  }
}

function toggleAddTypeFields() {
  document.getElementById("addQtyWrap")?.classList.toggle("hidden", document.getElementById("addType")?.value !== "quantite");
}

async function addItem() {
  if (!hasAdminRole_("responsable")) { toast("Droits Responsable requis"); return; }
  const name = (document.getElementById("addName")?.value || "").trim();
  if (!name) { toast("Nom requis"); return; }
  const empType = document.getElementById("addEmplacementType")?.value || "coffre";
  const isGrouped = empType === "sac" || empType === "appareil";
  const defaultGroup = empType === "appareil" ? "Appareil" : "Sac principal";
  const sac = isGrouped ? (document.getElementById("addSac")?.value || "").trim() || defaultGroup : "";
  const sousPartie = isGrouped ? (document.getElementById("addSousPartie")?.value || "").trim() : "";
  const zone = (document.getElementById("addZone")?.value || "").trim() || (sac || "Général");
  const photo = await compressPhoto(document.getElementById("addPhoto"));
  const now = new Date().toISOString();

  db.items.unshift(migrateItem({
    id: uid(),
    engin: document.getElementById("addEngin")?.value || "",
    lotId: document.getElementById("addLot")?.value || "",
    emplacementType: empType,
    sac,
    sousPartie,
    zone,
    name,
    type: document.getElementById("addType")?.value || "unitaire",
    expectedQty: parseInt(document.getElementById("addQty")?.value, 10) || 1,
    freq: document.getElementById("addFreq")?.value || "Hebdomadaire",
    photo,
    statut: "Présent",
    suiviHidden: false,
    deleted: false,
    deletedAt: null,
    updatedAt: now
  }));
  logAdminEvent("INFO", "addItem", `Ajout matériel : ${name}`, { engin: document.getElementById("addEngin")?.value || "" });
  saveDB(true);
  toast("Ajouté à l'inventaire");
  renderAdminInventory();
}

async function deleteItem(id) {
  if (!hasAdminRole_("responsable")) { toast("Droits Responsable requis"); return; }
  const target = db.items.find(i => i.id === id);
  const ok = await confirmDialog({
    title: "Retirer du matériel",
    message: `Retirer "${target?.name || "ce matériel"}" de l'inventaire ?`,
    confirmText: "Retirer",
    danger: true
  });
  if (!ok) return;

  const now = new Date().toISOString();
  db.items = db.items.map(i =>
    i.id === id ? { ...i, deleted: true, deletedAt: now, statutDate: now, updatedAt: now } : i
  );
  logAdminEvent("WARN", "deleteItem", `Retrait matériel : ${target?.name || id}`);
  saveDB(true);
  renderAdminInventory();
}

function renderAdminInventory() {
  const canEdit = hasAdminRole_("responsable");
  const filter = document.getElementById("invFilterEngin")?.value || "ALL";
  const query = (document.getElementById("invSearchInput")?.value || "").trim().toLowerCase();
  const wrap = document.getElementById("adminInvList");
  if (!wrap) return;
  const list = db.items.filter(i =>
    !i.deleted &&
    (filter === "ALL" || i.engin === filter) &&
    (!query || `${i.name} ${i.zone} ${i.sac} ${i.sousPartie} ${i.engin}`.toLowerCase().includes(query))
  );
  wrap.innerHTML = list.length ? list.map(item => {
    const prefix = item.emplacementType === "appareil" ? "Appareil — " : (item.sac ? "Sac — " : "");
    const loc = item.sac
      ? `${prefix}${item.sac}${item.sousPartie ? ` / ${item.sousPartie}` : ""}`
      : item.zone;
    const photoUrl = normalizePhotoUrl(item.photo);
    return `
      <div class="item-row">
        <div class="item-head">
          <div>
            <strong>${escapeHtml(item.name)}</strong>
            <span class="badge badge-blue">${escapeHtml(item.statut || "Présent")}</span>
            ${item.suiviHidden ? `<span class="badge badge-warn">Hors suivi</span>` : ""}
            <div class="item-meta">${escapeHtml(item.engin)} • ${escapeHtml(loc)} • ${escapeHtml(item.freq)}</div>
          </div>
          ${photoUrl ? `<img src="${escapeHtml(photoUrl)}" class="item-photo" alt="${escapeHtml(item.name)}" data-photo-src="${escapeHtml(item.photo)}" data-photo-title="${escapeHtml(item.name)}">` : ""}
        </div>
        ${canEdit ? `<div class="row-actions"><button type="button" class="btn btn-secondary btn-sm" onclick="deleteItem('${escapeHtml(item.id)}')">Retirer</button></div>` : ""}
      </div>
    `;
  }).join("") : `<div class="empty-state"><strong>Aucun résultat</strong></div>`;
}

// Anomalies, suivi terrain & sessions INTER
function setAnomStatus(id, status) {
  if (!hasAdminRole_("responsable")) { toast("Droits Responsable requis"); return; }
  const a = db.anomalies.find(x => x.id === id);
  if (!a) return;
  const now = new Date().toISOString();
  const noteInput = document.getElementById(`anomNote_${id}`);
  if (noteInput) a.adminNote = noteInput.value.trim();
  a.status = status;
  a.updatedAt = now;
  if (status === "Géré") {
    a.closeRequested = false;
    a.closeRequest = null;
  }
  saveDB(true);
  renderAdminAnomalies();
  renderAnomalyAlertBanner();
}

function confirmCloseAnomaly(id) {
  if (!hasAdminRole_("responsable")) { toast("Droits Responsable requis"); return; }
  const a = db.anomalies.find(x => x.id === id);
  if (!a) return;
  const now = new Date().toISOString();
  const req = a.closeRequest || {};
  const noteInput = document.getElementById(`anomNote_${id}`);
  if (noteInput) a.adminNote = noteInput.value.trim();
  a.updates = Array.isArray(a.updates) ? a.updates : [];
  a.updates.push({
    date: now,
    agent: ROLE_LABELS[currentAdminRole] || "Admin",
    mode: "closed",
    note: `Clôture confirmée suite à vérif de ${req.agent || "agent"} (${formatDate(req.date)})`
  });
  a.status = "Géré";
  a.closeRequested = false;
  a.closeRequest = null;
  a.updatedAt = now;
  saveDB(true);
  renderAdminAnomalies();
  renderAnomalyAlertBanner();
  toast("Anomalie clôturée");
}

function rejectCloseAnomaly(id) {
  if (!hasAdminRole_("responsable")) { toast("Droits Responsable requis"); return; }
  const a = db.anomalies.find(x => x.id === id);
  if (!a) return;
  const now = new Date().toISOString();
  a.updates = Array.isArray(a.updates) ? a.updates : [];
  a.updates.push({
    date: now,
    agent: ROLE_LABELS[currentAdminRole] || "Admin",
    mode: "keep_open",
    note: "Demande de clôture refusée : anomalie maintenue ouverte"
  });
  a.closeRequested = false;
  a.closeRequest = null;
  if (a.status === "Géré") a.status = "En cours";
  a.updatedAt = now;
  saveDB(true);
  renderAdminAnomalies();
  renderAnomalyAlertBanner();
  toast("Anomalie maintenue ouverte");
}

function saveAnomNote(id) {
  if (!hasAdminRole_("responsable")) { toast("Droits Responsable requis"); return; }
  const a = db.anomalies.find(x => x.id === id);
  if (!a) return;
  a.adminNote = (document.getElementById(`anomNote_${id}`)?.value || "").trim();
  a.updatedAt = new Date().toISOString();
  saveDB(true);
  toast("Note enregistrée");
}

async function deleteAnomaly(id) {
  if (!hasAdminRole_("superadmin")) { toast("Droits Super-Admin requis"); return; }
  const ok = await confirmDialog({
    title: "Supprimer l'anomalie",
    message: "Supprimer définitivement cette anomalie ?",
    confirmText: "Supprimer",
    danger: true
  });
  if (!ok) return;

  const now = new Date().toISOString();
  db.anomalies = db.anomalies.map(a =>
    a.id === id ? { ...a, deleted: true, deletedAt: now, date: now, updatedAt: now } : a
  );
  logAdminEvent("WARN", "deleteAnomaly", `Suppression anomalie ${id}`);
  saveDB(true);
  renderAdminAnomalies();
  renderAnomalyAlertBanner();
}

function renderAdminAnomalies() {
  const canEdit = hasAdminRole_("responsable");
  const canDelete = hasAdminRole_("superadmin");
  const filter = document.getElementById("anomFilterStatus")?.value || "ALL";
  const wrap = document.getElementById("adminAnomList");
  if (!wrap) return;
  const active = (db.anomalies || []).filter(a => !a.deleted);
  const list = filter === "ALL" ? active : active.filter(a => a.status === filter);
  wrap.innerHTML = list.length ? list.map(a => {
    const bClass = a.status === "Géré" ? "badge-ok" : a.status === "En cours" ? "badge-warn" : "badge-bad";
    const updatesHtml = (a.updates || []).map(u => `<div class="item-meta">↳ ${formatDate(u.date)} (${escapeHtml(u.agent)}) [${escapeHtml(u.mode)}] : ${escapeHtml(u.note)}</div>`).join("");
    const req = a.closeRequest;
    const closeBox = (a.closeRequested && a.status !== "Géré") ? `
      <div class="alert-banner" style="margin-top:8px;">
        <div>
          <strong>🔔 Demande de clôture</strong>
          <div class="item-meta">Lors de la vérif du ${formatDate(req?.date)}, <strong>${escapeHtml(req?.agent || "un agent")}</strong> a validé la présence / état OK (${escapeHtml(req?.note || "")}). Peut-on clôturer l'anomalie ?</div>
        </div>
        ${canEdit ? `
          <div class="row-actions" style="margin-top:0;">
            <button type="button" class="btn btn-ok btn-sm" onclick="confirmCloseAnomaly('${escapeHtml(a.id)}')">Clôturer</button>
            <button type="button" class="btn btn-secondary btn-sm" onclick="rejectCloseAnomaly('${escapeHtml(a.id)}')">Garder ouverte</button>
          </div>
        ` : ""}
      </div>
    ` : "";
    return `
      <div class="item-row">
        <strong>${escapeHtml(a.itemName)}</strong> <span class="badge ${bClass}">${escapeHtml(a.status)}</span>
        ${a.closeRequested && a.status !== "Géré" ? `<span class="badge badge-warn">Clôture à confirmer</span>` : ""}
        <div class="item-meta">${escapeHtml(a.engin)} • ${escapeHtml(a.zone)} • ${formatDate(a.date)} (${escapeHtml(a.agent)})</div>
        <p style="margin:6px 0 0;">${escapeHtml(a.comment)}</p>
        ${closeBox}
        ${updatesHtml}
        ${canEdit ? `
          <div class="anom-followup">
            <textarea id="anomNote_${escapeHtml(a.id)}" placeholder="Note de suivi...">${escapeHtml(a.adminNote || "")}</textarea>
            <div class="row-actions">
              <button type="button" class="btn btn-red btn-sm" onclick="setAnomStatus('${escapeHtml(a.id)}','À faire')">À faire</button>
              <button type="button" class="btn btn-secondary btn-sm" onclick="setAnomStatus('${escapeHtml(a.id)}','En cours')">En cours</button>
              <button type="button" class="btn btn-ok btn-sm" onclick="setAnomStatus('${escapeHtml(a.id)}','Géré')">Géré</button>
              <button type="button" class="btn btn-primary btn-sm" onclick="saveAnomNote('${escapeHtml(a.id)}')">Enregistrer note</button>
              ${canDelete ? `<button type="button" class="btn btn-secondary btn-sm" onclick="deleteAnomaly('${escapeHtml(a.id)}')">Supprimer</button>` : ""}
            </div>
          </div>
        ` : ""}
      </div>
    `;
  }).join("") : `<div class="empty-state"><strong>Aucune anomalie</strong></div>`;
}

function renderAdminInter() {
  const canEdit = hasAdminRole_("responsable");
  const wrap = document.getElementById("adminInterList");
  if (!wrap) return;
  const list = getAdminRelevantSessions(true);
  wrap.innerHTML = list.length ? list.map(s => {
    const done = Object.keys(s.validatedSections || {}).length;
    const badgeCls = s.status === "validee" ? "badge-ok" : s.status === "inter_interrompue" ? "badge-warn" : "badge-blue";
    return `
      <div class="item-row">
        <strong>${escapeHtml(s.engin)}</strong> <span class="badge ${badgeCls}">${escapeHtml(s.status)}</span>
        <div class="item-meta">${done} volet(s) validé(s) • Dernier agent : ${escapeHtml(s.lastAgent || "-")} • ${formatDate(s.updatedAt)}</div>
        ${s.interNote ? `<div class="item-meta">Motif : ${escapeHtml(s.interNote)}</div>` : ""}
        <div class="row-actions">
          ${s.status !== "validee" ? `<a class="btn btn-primary btn-sm" href="verif.html?engin=${encodeURIComponent(s.engin)}">Reprendre</a>` : ""}
          ${canEdit ? `
            <button type="button" class="btn btn-secondary btn-sm" onclick="archiveSession('${escapeHtml(s.id)}')">Archiver</button>
            <button type="button" class="btn btn-red btn-sm" onclick="cancelSession('${escapeHtml(s.id)}')">Annuler</button>
          ` : ""}
        </div>
      </div>
    `;
  }).join("") : `<div class="empty-state"><strong>Aucune session enregistrée</strong></div>`;
}

function archiveSession(id) {
  if (!hasAdminRole_("responsable")) { toast("Droits Responsable requis"); return; }
  const now = new Date().toISOString();
  db.verifSessions = (db.verifSessions || []).map(s =>
    s.id === id ? { ...s, status: "archivee", deleted: true, deletedAt: now, updatedAt: now } : s
  );
  saveDB(true);
  renderAdminInter();
  renderAdminDash();
  toast("Session archivée");
}

async function cancelSession(id) {
  if (!hasAdminRole_("responsable")) { toast("Droits Responsable requis"); return; }
  const ok = await confirmDialog({
    title: "Annuler la session",
    message: "Annuler et supprimer cette session INTER ?",
    confirmText: "Annuler la session",
    danger: true
  });
  if (!ok) return;

  const now = new Date().toISOString();
  db.verifSessions = (db.verifSessions || []).map(s =>
    s.id === id ? { ...s, status: "annulee", deleted: true, deletedAt: now, updatedAt: now } : s
  );
  saveDB(true);
  renderAdminInter();
  renderAdminDash();
  toast("Session annulée");
}

function setItemStatut(id, statut) {
  if (!hasAdminRole_("responsable")) { toast("Droits Responsable requis"); return; }
  const item = db.items.find(i => i.id === id);
  if (!item) return;
  const now = new Date().toISOString();
  item.statut = statut;
  item.suiviHidden = false;
  item.statutNote = (document.getElementById(`suiviNote_${id}`)?.value || "").trim();
  item.statutBy = ROLE_LABELS[currentAdminRole] || "Admin";
  item.statutDate = now;
  item.updatedAt = now;
  saveDB(true);
  renderAdminSuivi();
}

function removeItemFromSuivi(id) {
  if (!hasAdminRole_("responsable")) { toast("Droits Responsable requis"); return; }
  const item = db.items.find(i => i.id === id);
  if (!item) return;
  const now = new Date().toISOString();
  item.statut = "Présent";
  item.suiviHidden = true;
  item.statutNote = (document.getElementById(`suiviNote_${id}`)?.value || "").trim();
  item.statutBy = ROLE_LABELS[currentAdminRole] || "Admin";
  item.statutDate = now;
  item.updatedAt = now;
  saveDB(true);
  renderAdminSuivi();
  toast(`${item.name} retiré du suivi`);
}

function renderAdminSuivi() {
  const canEdit = hasAdminRole_("responsable");
  const wrap = document.getElementById("adminSuiviList");
  if (!wrap) return;
  const filter = document.getElementById("suiviFilterStatut")?.value || "ABSENT";
  const list = db.items.filter(i =>
    !i.deleted &&
    !i.suiviHidden &&
    (filter === "ALL" ? true : (i.statut || "Présent") !== "Présent")
  );
  wrap.innerHTML = list.length ? list.map(i => `
    <div class="item-row">
      <strong>${escapeHtml(i.name)}</strong> <span class="badge badge-warn">${escapeHtml(i.statut || "Présent")}</span>
      <div class="item-meta">${escapeHtml(i.engin)} • ${escapeHtml(i.zone)}</div>
      ${canEdit ? `
        <input id="suiviNote_${escapeHtml(i.id)}" type="text" value="${escapeHtml(i.statutNote || "")}" placeholder="Précision...">
        <div class="row-actions">
          <button type="button" class="btn btn-ok btn-sm" onclick="setItemStatut('${escapeHtml(i.id)}','Présent')">Présent</button>
          <button type="button" class="btn btn-primary btn-sm" onclick="setItemStatut('${escapeHtml(i.id)}','Hôpital')">Hôpital</button>
          <button type="button" class="btn btn-secondary btn-sm" onclick="setItemStatut('${escapeHtml(i.id)}','En réparation')">Réparation</button>
          <button type="button" class="btn btn-secondary btn-sm" onclick="setItemStatut('${escapeHtml(i.id)}','En révision')">Révision</button>
          <button type="button" class="btn btn-secondary btn-sm" onclick="removeItemFromSuivi('${escapeHtml(i.id)}')">Retirer du suivi</button>
        </div>
      ` : (i.statutNote ? `<div class="item-meta">Note : ${escapeHtml(i.statutNote)}</div>` : "")}
    </div>
  `).join("") : `<div class="empty-state"><strong>Tout est présent</strong></div>`;
}

function buildHistoryGroups(checks) {
  const groups = new Map();
  const sorted = [...(checks || [])]
    .filter(c => c && !c.deleted)
    .sort((a, b) => toMs(b.date) - toMs(a.date));

  sorted.forEach(c => {
    const ms = toMs(c.date);
    const bucket = ms ? Math.floor(ms / (2 * 3600 * 1000)) : String(c.date || "").slice(0, 13);
    const key = c.sessionId
      ? `sess_${c.sessionId}`
      : `${String(c.engin || "").trim()}|${String(c.agent || "").trim()}|${bucket}`;

    if (!groups.has(key)) {
      groups.set(key, {
        key,
        engin: c.engin || "Engin inconnu",
        agent: c.agent || "-",
        date: c.date,
        source: c.source || "",
        okCount: 0,
        koCount: 0,
        items: []
      });
    }
    const g = groups.get(key);
    g.items.push(c);
    if (String(c.status || "").toUpperCase() === "OK") g.okCount += 1;
    else g.koCount += 1;
    if (toMs(c.date) > toMs(g.date)) g.date = c.date;
  });

  return Array.from(groups.values());
}

async function deleteCheckItem(checkId) {
  if (!hasAdminRole_("superadmin")) { toast("Droits Super-Admin requis"); return; }
  const ok = await confirmDialog({
    title: "Supprimer le contrôle",
    message: "Supprimer ce contrôle de l'historique ?",
    confirmText: "Supprimer",
    danger: true
  });
  if (!ok) return;

  const now = new Date().toISOString();
  db.checks = (db.checks || []).map(c =>
    String(c.id) === String(checkId) ? { ...c, deleted: true, deletedAt: now, updatedAt: now } : c
  );
  logAdminEvent("WARN", "deleteCheckItem", `Suppression contrôle ${checkId}`);
  saveDB(true);
  renderAdminHistory();
  toast("Contrôle supprimé");
}

async function deleteCheckGroup(groupKey) {
  if (!hasAdminRole_("superadmin")) { toast("Droits Super-Admin requis"); return; }
  const enginFilter = document.getElementById("histFilterEngin")?.value || "ALL";
  const filtered = (db.checks || []).filter(c => enginFilter === "ALL" || c.engin === enginFilter);
  const group = buildHistoryGroups(filtered).find(g => g.key === groupKey);
  if (!group) return;

  const ok = await confirmDialog({
    title: "Supprimer la session",
    message: `Supprimer les ${group.items.length} contrôle(s) de cette session (${group.engin}) ?`,
    confirmText: "Supprimer",
    danger: true
  });
  if (!ok) return;

  const ids = new Set(group.items.map(c => String(c.id)));
  const now = new Date().toISOString();
  db.checks = (db.checks || []).map(c =>
    ids.has(String(c.id)) ? { ...c, deleted: true, deletedAt: now, updatedAt: now } : c
  );
  logAdminEvent("WARN", "deleteCheckGroup", `Suppression session ${group.engin} (${ids.size} items)`);
  saveDB(true);
  renderAdminHistory();
  toast("Session supprimée de l'historique");
}

function renderAdminHistory() {
  const canDelete = hasAdminRole_("superadmin");
  const wrap = document.getElementById("adminHistList");
  if (!wrap) return;
  const enginFilter = document.getElementById("histFilterEngin")?.value || "ALL";
  const filtered = (db.checks || []).filter(c => !c.deleted && (enginFilter === "ALL" || c.engin === enginFilter));
  const groups = buildHistoryGroups(filtered).slice(0, 40);

  wrap.innerHTML = groups.length ? groups.map(g => {
    const badgeCls = g.koCount ? "badge-bad" : "badge-ok";
    const summary = g.koCount ? `${g.koCount} anomalie(s)` : "Tout OK";
    const detailsHtml = g.items.map(c => {
      const stCls = String(c.status || "").toUpperCase() === "OK" ? "badge-ok" : "badge-bad";
      return `
        <div style="display:flex;justify-content:space-between;align-items:center;gap:8px;padding:4px 0;border-top:1px solid rgba(0,0,0,.06);">
          <div class="item-meta">
            <strong>${escapeHtml(c.itemName)}</strong>
            <span class="badge ${stCls}">${escapeHtml(c.status)}</span>
            • ${escapeHtml(c.zone || "-")} • ${formatDate(c.date)}
          </div>
          ${canDelete ? `<button type="button" class="btn btn-secondary btn-sm" onclick="deleteCheckItem('${escapeHtml(c.id)}')">Suppr.</button>` : ""}
        </div>
      `;
    }).join("");

    return `
      <details class="item-row">
        <summary style="cursor:pointer;list-style:none;">
          <div style="display:flex;justify-content:space-between;align-items:center;gap:8px;flex-wrap:wrap;">
            <div>
              <strong>${escapeHtml(g.engin)}</strong>
              <span class="badge ${badgeCls}">${escapeHtml(summary)}</span>
              <div class="item-meta">${g.items.length} contrôle(s) (${g.okCount} OK) • ${escapeHtml(g.agent)} • ${formatDate(g.date)}</div>
            </div>
            <div class="row-actions" style="margin-top:0;">
              ${canDelete ? `<button type="button" class="btn btn-red btn-sm" onclick="event.preventDefault();event.stopPropagation();deleteCheckGroup('${escapeHtml(g.key)}')">Supprimer session</button>` : ""}
              <span class="muted" style="font-size:.85rem;">Détails</span>
            </div>
          </div>
        </summary>
        <div style="margin-top:8px;">${detailsHtml}</div>
      </details>
    `;
  }).join("") : `<div class="empty-state"><strong>Aucune vérification</strong></div>`;
}

// Engins, ordre des volets, lots et sécurité PIN
function populateAdminEnginSelects() {
  const engins = getEnginsList();
  const addSel = document.getElementById("addEngin");
  if (addSel) addSel.innerHTML = engins.map(e => `<option value="${escapeHtml(e)}">${escapeHtml(e)}</option>`).join("");
  const lotSel = document.getElementById("newLotEngin");
  if (lotSel) lotSel.innerHTML = `<option value="">Non affecté</option>` + engins.map(e => `<option value="${escapeHtml(e)}">${escapeHtml(e)}</option>`).join("");
  const filterSel = document.getElementById("invFilterEngin");
  if (filterSel) filterSel.innerHTML = `<option value="ALL">Tous les engins</option>` + engins.map(e => `<option value="${escapeHtml(e)}">${escapeHtml(e)}</option>`).join("");
  const histSel = document.getElementById("histFilterEngin");
  if (histSel) histSel.innerHTML = `<option value="ALL">Tous les engins</option>` + engins.map(e => `<option value="${escapeHtml(e)}">${escapeHtml(e)}</option>`).join("");
}

function populateOrderEnginSelect() {
  const sel = document.getElementById("orderEnginSelect");
  if (!sel) return;
  const engins = getEnginsList();
  const current = sel.value || engins[0] || "";
  sel.innerHTML = engins.map(e => `<option value="${escapeHtml(e)}">${escapeHtml(e)}</option>`).join("");
  if (current && engins.includes(current)) sel.value = current;
}

function getEditableSectionOrder(engin) {
  const items = (db.items || []).filter(i => i.engin === engin && !i.deleted);
  const keys = new Set();
  for (const item of items) {
    if (item.emplacementType === "appareil") {
      keys.add(`Appareil — ${(item.sac || item.zone || "Appareil").trim()}`);
    } else if (item.emplacementType === "sac" || item.sac) {
      keys.add(`Sac — ${(item.sac || "Sac principal").trim()}`);
    } else {
      keys.add((item.zone || "Général").trim() || "Général");
    }
  }
  const saved = Array.isArray(db.sectionOrder?.[engin]) ? db.sectionOrder[engin] : [];
  const ordered = saved.filter(k => keys.has(k));
  const rest = Array.from(keys).filter(k => !ordered.includes(k)).sort((a, b) => a.localeCompare(b, "fr"));
  return [...ordered, ...rest];
}

function moveSectionOrder(engin, key, delta) {
  if (!hasAdminRole_("responsable")) { toast("Droits Responsable requis"); return; }
  if (!db.sectionOrder || typeof db.sectionOrder !== "object") db.sectionOrder = {};
  const list = [...getEditableSectionOrder(engin)];
  const idx = list.indexOf(key);
  if (idx === -1) return;
  const target = idx + delta;
  if (target < 0 || target >= list.length) return;
  const [moved] = list.splice(idx, 1);
  list.splice(target, 0, moved);
  db.sectionOrder[engin] = list;
  saveDB(true);
  renderAdminSectionOrder();
}

function renderAdminSectionOrder() {
  populateOrderEnginSelect();
  const engin = document.getElementById("orderEnginSelect")?.value || getEnginsList()[0] || "";
  const wrap = document.getElementById("adminOrderList");
  if (!wrap || !engin) return;
  const list = getEditableSectionOrder(engin);
  wrap.innerHTML = list.length ? list.map((key, i) => `
    <div class="engin-line">
      <strong>${i + 1}. ${escapeHtml(key)}</strong>
      <div class="row-actions" style="margin-top:0;">
        <button type="button" class="btn btn-secondary btn-sm" ${i === 0 ? "disabled" : ""} onclick="moveSectionOrder('${escapeHtml(engin)}','${escapeHtml(key)}',-1)">↑</button>
        <button type="button" class="btn btn-secondary btn-sm" ${i === list.length - 1 ? "disabled" : ""} onclick="moveSectionOrder('${escapeHtml(engin)}','${escapeHtml(key)}',1)">↓</button>
      </div>
    </div>
  `).join("") : `<div class="empty-state"><strong>Aucun volet matériel</strong></div>`;
}

function populateAdminLotSelects() {
  const sel = document.getElementById("addLot");
  if (!sel) return;
  sel.innerHTML = `<option value="">Matériel fixe (hors lot)</option>` + (db.lots || []).map(l =>
    `<option value="${escapeHtml(l.id)}">${escapeHtml(l.nom)}</option>`
  ).join("");
}

function addLot() {
  if (!hasAdminRole_("responsable")) { toast("Droits Responsable requis"); return; }
  const nom = (document.getElementById("newLotName")?.value || "").trim();
  if (!nom) return;
  db.lots.push({
    id: "lot_" + uid(),
    nom,
    engin: document.getElementById("newLotEngin")?.value || "",
    freq: document.getElementById("newLotFreq")?.value || "Mensuelle",
    actif: true,
    note: (document.getElementById("newLotNote")?.value || "").trim()
  });
  saveDB(true);
  renderAdminLots();
  populateAdminLotSelects();
}

function toggleLotActif(lotId) {
  if (!hasAdminRole_("responsable")) { toast("Droits Responsable requis"); return; }
  const lot = db.lots.find(l => l.id === lotId);
  if (!lot) return;
  lot.actif = !isEnginActif(lot.actif);
  saveDB(true);
  renderAdminLots();
}

function renderAdminLots() {
  const canEdit = hasAdminRole_("responsable");
  const wrap = document.getElementById("adminLotsList");
  if (!wrap) return;
  wrap.innerHTML = db.lots.length ? db.lots.map(l => {
    const st = getLotStatus(l);
    return `
      <div class="item-row">
        <strong>${escapeHtml(l.nom)}</strong> <span class="badge ${st.cls}">${escapeHtml(st.label)}</span>
        <div class="item-meta">${escapeHtml(l.engin || "Non affecté")} • ${escapeHtml(l.freq)}</div>
        ${canEdit ? `<button type="button" class="btn btn-secondary btn-sm" onclick="toggleLotActif('${escapeHtml(l.id)}')">${isEnginActif(l.actif) ? "Marquer indisponible" : "Réactiver"}</button>` : ""}
      </div>
    `;
  }).join("") : `<div class="empty-state"><strong>Aucun lot</strong></div>`;
}

function addEngin() {
  if (!hasAdminRole_("superadmin")) { toast("Droits Super-Admin requis"); return; }
  const input = document.getElementById("newEnginName");
  const nom = (input?.value || "").trim();
  if (!nom) return;
  db.engins.push({ id: uid(), nom, actif: true, ordre: db.engins.length + 1 });
  if (typeof assignColorForEngin === "function") assignColorForEngin(nom);
  input.value = "";
  saveDB(true);
  renderAdminEngins();
  populateAdminEnginSelects();
}

function toggleEnginActif(id) {
  if (!hasAdminRole_("superadmin")) { toast("Droits Super-Admin requis"); return; }
  const e = db.engins.find(x => x.id === id);
  if (!e) return;
  e.actif = !isEnginActif(e.actif);
  saveDB(true);
  renderAdminEngins();
}

async function deleteEngin(id) {
  if (!hasAdminRole_("superadmin")) { toast("Droits Super-Admin requis"); return; }
  const e = db.engins.find(x => x.id === id);
  if (!e) return;
  const ok = await confirmDialog({
    title: "Supprimer un véhicule",
    message: `Supprimer "${e.nom}" ?`,
    confirmText: "Supprimer",
    danger: true
  });
  if (!ok) return;

  if (typeof releaseColorForEngin === "function") releaseColorForEngin(e.nom);
  db.engins = db.engins.filter(x => x.id !== id);
  saveDB(true);
  renderAdminEngins();
}

function getEnginColorDot(nom) {
  const palette = {
    fptgp: "#dc2626",
    vtu: "#16a34a",
    vpa: "#eab308",
    vsav: "#2563eb",
    vl: "#7c3aed"
  };
  const key = String(nom || "").trim().toLowerCase();
  const color = typeof getFixedEnginColor === "function" && getFixedEnginColor(nom)
    ? getFixedEnginColor(nom)
    : (palette[key] || "#64748b");
  return `<span style="display:inline-block;width:10px;height:10px;border-radius:999px;background:${escapeHtml(color)};margin-right:8px;vertical-align:middle;"></span>`;
}

function renderAdminEngins() {
  const canEdit = hasAdminRole_("superadmin");
  const wrap = document.getElementById("adminEnginsList");
  if (!wrap) return;
  wrap.innerHTML = db.engins.map(e => `
    <div class="engin-line">
      <strong>${getEnginColorDot(e.nom)}${escapeHtml(e.nom)}</strong>
      ${canEdit ? `
        <div class="row-actions" style="margin-top:0;">
          <button type="button" class="btn btn-secondary btn-sm" onclick="toggleEnginActif('${escapeHtml(e.id)}')">${isEnginActif(e.actif) ? "Désactiver" : "Activer"}</button>
          <button type="button" class="btn btn-red btn-sm" onclick="deleteEngin('${escapeHtml(e.id)}')">Supprimer</button>
        </div>
      ` : ""}
    </div>
  `).join("");
}

function getAdminAuthToken_() {
  return typeof adminToken === "string" ? adminToken : "";
}

function getApiEndpoint_() {
  return typeof SHEET_API_URL === "string" ? SHEET_API_URL : "";
}

async function updatePin() {
  if (!hasAdminRole_("superadmin")) { toast("Droits Super-Admin requis"); return; }
  const input = document.getElementById("newPinInput");
  const roleSelect = document.getElementById("newPinRoleSelect");
  const targetRole = roleSelect?.value || "superadmin";
  const newPin = (input?.value || "").trim();
  if (newPin.length < 4) { toast("4 caractères minimum"); return; }

  const res = typeof remoteUpdatePin === "function"
    ? await remoteUpdatePin(newPin, targetRole)
    : { ok: false, error: "Fonction remoteUpdatePin absente" };

  if (res?.ok) {
    if (input) input.value = "";
    toast(`PIN ${ROLE_LABELS[targetRole] || targetRole} mis à jour`);
  } else {
    toast(res?.error || "Erreur PIN");
  }
}

async function repairSheetsFromApp() {
  if (!hasAdminRole_("superadmin")) { toast("Droits Super-Admin requis"); return; }
  const token = getAdminAuthToken_();
  const endpoint = getApiEndpoint_();
  if (!token || !endpoint) { toast("Session ou URL API manquante"); return; }

  try {
    const resp = await fetch(endpoint, {
      method: "POST",
      headers: { "Content-Type": "text/plain;charset=utf-8" },
      body: JSON.stringify({ action: "repairSheets", token, clientId: getClientId() })
    });
    const res = await resp.json();
    if (!res?.ok) {
      logAdminEvent("ERROR", "repairSheets", res?.error || "Échec réparation Sheets");
      toast(res?.error || "Échec réparation Sheets");
      return;
    }
    logAdminEvent("INFO", "repairSheets", "Onglets et en-têtes Google Sheets vérifiés");
    toast("Onglets et en-têtes Google Sheets vérifiés");
    if (typeof syncFromCloud === "function") await syncFromCloud(true);
  } catch {
    logAdminEvent("ERROR", "repairSheets", "Erreur réseau pendant la réparation");
    toast("Erreur réseau pendant la réparation");
  }
}

async function forcePushToCloud() {
  if (!hasAdminRole_("superadmin")) { toast("Droits Super-Admin requis"); return; }
  const token = getAdminAuthToken_();
  const endpoint = getApiEndpoint_();
  if (!token || !endpoint) {
    toast("Session ou URL API manquante");
    return;
  }

  const ok = await confirmDialog({
    title: "Écraser Google Sheets",
    message: "ATTENTION : cette action remplace les données de Google Sheets par celles de ce poste. Continuer ?",
    confirmText: "Écraser",
    danger: true
  });
  if (!ok) return;

  const nextEpoch = new Date().toISOString();
  try {
    const resp = await fetch(endpoint, {
      method: "POST",
      headers: { "Content-Type": "text/plain;charset=utf-8" },
      body: JSON.stringify({
        ...buildSyncPayload(true),
        token,
        syncEpoch: nextEpoch,
        forceReplace: true
      })
    });
    const res = await resp.json();
    if (!res || !res.ok) {
      logAdminEvent("ERROR", "forcePushToCloud", res?.error || "Échec de l'envoi forcé");
      toast(res?.error || "Échec de l'envoi forcé");
      return;
    }
    pendingQueue = [];
    saveQueue();
    setLocalSyncEpoch(res.syncEpoch || nextEpoch);
    logAdminEvent("WARN", "forcePushToCloud", "Google Sheets remplacé par ce poste");
    toast("Google Sheets remplacé par ce poste");
    if (typeof syncFromCloud === "function") await syncFromCloud(true);
  } catch {
    logAdminEvent("ERROR", "forcePushToCloud", "Erreur réseau pendant l'envoi");
    toast("Erreur réseau pendant l'envoi");
  }
}

// Onglet Gestion (Super-Admin)
function renderAdminGestion() {
  if (!hasAdminRole_("superadmin")) return;
  const statsEl = document.getElementById("adminTechStats");
  const logsEl = document.getElementById("adminLogsList");
  const level = document.getElementById("logLevelFilter")?.value || "ALL";

  const deletedItems = (db.items || []).filter(i => i.deleted).length;
  const deletedChecks = (db.checks || []).filter(c => c.deleted).length;
  const deletedAnom = (db.anomalies || []).filter(a => a.deleted).length;
  const logs = typeof getAdminLogs === "function" ? getAdminLogs() : [];
  const errCount = logs.filter(l => l.level === "ERROR").length;

  if (statsEl) {
    statsEl.innerHTML = `
      <div class="stat-box"><strong>${pendingQueue.length}</strong><span>File hors-ligne</span></div>
      <div class="stat-box"><strong>${errCount}</strong><span>Erreurs journalisées</span></div>
      <div class="stat-box"><strong>${deletedItems + deletedChecks + deletedAnom}</strong><span>Éléments masqués</span></div>
      <div class="stat-box"><strong>${lastSyncAt ? formatDate(lastSyncAt) : "—"}</strong><span>Dernière synchro</span></div>
    `;
  }

  if (logsEl) {
    const filtered = level === "ALL" ? logs : logs.filter(l => l.level === level);
    logsEl.innerHTML = filtered.length ? filtered.map(l => {
      const cls = l.level === "ERROR" ? "badge-bad" : l.level === "WARN" ? "badge-warn" : "badge-blue";
      return `
        <div class="item-row">
          <span class="badge ${cls}">${escapeHtml(l.level)}</span>
          <strong>${escapeHtml(l.action)}</strong>
          <span class="item-meta">• ${formatDate(l.date)}</span>
          <p style="margin:4px 0 0;">${escapeHtml(l.message)}</p>
        </div>
      `;
    }).join("") : `<div class="empty-state"><strong>Aucun événement enregistré</strong></div>`;
  }
}

async function retryPendingQueueNow() {
  if (!hasAdminRole_("superadmin")) return;
  await flushQueue();
  await syncFromCloud(true);
  renderAdminGestion();
}

async function clearAdminLogsUI() {
  if (!hasAdminRole_("superadmin")) return;
  const ok = await confirmDialog({
    title: "Vider le journal",
    message: "Vider le journal local des événements et erreurs ?",
    confirmText: "Vider",
    danger: true
  });
  if (!ok) return;

  clearAdminLogs();
  renderAdminGestion();
  toast("Journal vidé");
}

function triggerDownload_(blob, filename) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

// --- 5. Exports & imports ---
function exportJSON() {
  const blob = new Blob([JSON.stringify(db, null, 2)], { type: "application/json" });
  triggerDownload_(blob, `caserne_nouvion_backup_${new Date().toISOString().slice(0, 10)}.json`);
}

function exportCSV() {
  const rows = [["Engin", "Zone", "Sac", "Sous-partie", "Matériel", "Type", "Fréquence", "Statut", "Dernière vérif"]];
  (db.items || []).filter(i => !i.deleted).forEach(i => {
    rows.push([
      i.engin || "",
      i.zone || "",
      i.sac || "",
      i.sousPartie || "",
      i.name || "",
      i.type || "",
      i.freq || "",
      i.statut || "Présent",
      i.lastCheck || ""
    ]);
  });
  const csv = rows.map(r => r.map(v => `"${String(v).replace(/"/g, '""')}"`).join(";")).join("\n");
  const blob = new Blob(["\uFEFF" + csv], { type: "text/csv;charset=utf-8" });
  triggerDownload_(blob, `inventaire_nouvion_${new Date().toISOString().slice(0, 10)}.csv`);
}

function importJSON(event) {
  if (!hasAdminRole_("superadmin")) { toast("Droits Super-Admin requis"); return; }
  const file = event?.target?.files?.[0];
  if (!file) return;
  const reader = new FileReader();
  reader.onload = async () => {
    try {
      const parsed = JSON.parse(String(reader.result || "{}"));
      if (!parsed || typeof parsed !== "object") { toast("Fichier JSON invalide"); return; }
      const ok = await confirmDialog({
        title: "Importer un fichier JSON",
        message: "Remplacer la base locale par cet import JSON ?",
        confirmText: "Remplacer",
        danger: true
      });
      if (!ok) return;
      db = migrateDB(parsed);
      saveDB(false);
      toast("Import JSON réussi");
      switchAdminTab("dash");
    } catch {
      toast("Erreur de lecture JSON");
    }
  };
  reader.readAsText(file);
}
