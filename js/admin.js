// ==========================================================================
// Administration V3 — PIN, onglets, inventaire, anomalies, INTER, lots & exports
// ==========================================================================

// --- 0. Initialisation & authentification PIN ---
document.addEventListener("DOMContentLoaded", () => {
  updateSyncBadge();
  syncFromCloud(false).then(() => {
    if (isAdmin) renderAnomalyAlertBanner();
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
    document.getElementById("adminLock")?.classList.add("hidden");
    document.getElementById("adminPanel")?.classList.remove("hidden");
    switchAdminTab("dash");
    return;
  }
  // Verrouillage progressif côté client après 5 échecs (en plus du cache Apps Script)
  const fails = Number(localStorage.getItem(PIN_FAIL_KEY) || 0) + 1;
  localStorage.setItem(PIN_FAIL_KEY, String(fails));
  if (fails >= 5) {
    localStorage.setItem(PIN_LOCK_KEY, String(Date.now() + 30000));
    toast("Trop d'essais : verrouillage 30 s");
  } else {
    toast(res.error || "Code PIN incorrect");
  }
}

// --- 1. Navigation onglets & tableau de bord ---
function switchAdminTab(tab) {
  renderAnomalyAlertBanner();
  document.querySelectorAll(".chip").forEach(c => c.classList.toggle("active", c.dataset.tab === tab));
  ["dash", "inv", "anom", "inter", "suivi", "hist", "engins", "lots", "save"].forEach(t => {
    document.getElementById("admin" + t.charAt(0).toUpperCase() + t.slice(1))?.classList.toggle("hidden", t !== tab);
  });
  if (tab === "dash") renderAdminDash();
  if (tab === "inv") { populateAdminEnginSelects(); populateAdminLotSelects(); renderAdminInventory(); }
  if (tab === "anom") renderAdminAnomalies();
  if (tab === "inter") renderAdminInter();
  if (tab === "suivi") renderAdminSuivi();
  if (tab === "hist") renderAdminHistory();
  if (tab === "engins") renderAdminEngins();
  if (tab === "lots") { populateAdminEnginSelects(); renderAdminLots(); }
}

function renderAnomalyAlertBanner() {
  const wrap = document.getElementById("anomAlertBanner");
  if (!wrap) return;
  const count = (db.anomalies || []).filter(a => !a.deleted && a.status === "À faire").length;
  if (!count) { wrap.classList.add("hidden"); wrap.innerHTML = ""; return; }
  wrap.classList.remove("hidden");
  wrap.innerHTML = `<div class="alert-banner"><div><strong>⚠️ ${count} anomalie(s) à traiter</strong></div><button type="button" class="btn btn-red btn-sm" onclick="switchAdminTab('anom')">Voir</button></div>`;
}

function renderAdminDash() {
  const statsEl = document.getElementById("adminStats");
  const sumEl = document.getElementById("adminEnginSummary");
  const activeItems = (db.items || []).filter(i => !i.deleted);
  const activeAnom = (db.anomalies || []).filter(a => !a.deleted);
  const openAnom = activeAnom.filter(a => a.status !== "Géré").length;
  const openInter = (db.verifSessions || []).filter(s => s.status !== "validee").length;
  if (statsEl) {
    statsEl.innerHTML = `
      <div class="stat-box"><strong>${activeItems.length}</strong><span>Matériels</span></div>
      <div class="stat-box"><strong>${openAnom}</strong><span>Anomalies ouvertes</span></div>
      <div class="stat-box"><strong>${openInter}</strong><span>INTER / en cours</span></div>
    `;
  }
  if (sumEl) {
    sumEl.innerHTML = getEnginsList().map(e => {
      const count = activeItems.filter(i => i.engin === e).length;
      const anom = activeAnom.filter(a => a.engin === e && a.status !== "Géré").length;
      return `<div class="engin-line"><strong>${escapeHtml(e)}</strong><span class="muted">${count} item(s) • ${anom ? `<span class="badge badge-bad">${anom}</span>` : `<span class="badge badge-ok">RAS</span>`}</span></div>`;
    }).join("");
  }
}

// --- 2. Inventaire V3 (coffres, sacs, sous-parties & suppression douce) ---
function toggleAddEmplacementFields() {
  const type = document.getElementById("addEmplacementType")?.value || "coffre";
  const isSac = type === "sac";
  document.getElementById("addSacWrap")?.classList.toggle("hidden", !isSac);
  document.getElementById("addSousPartieWrap")?.classList.toggle("hidden", !isSac);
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
  if (!isAdmin) { toast("Session Admin requise"); return; }
  const name = (document.getElementById("addName")?.value || "").trim();
  if (!name) { toast("Nom requis"); return; }
  const empType = document.getElementById("addEmplacementType")?.value || "coffre";
  const sac = empType === "sac" ? (document.getElementById("addSac")?.value || "").trim() || "Sac principal" : "";
  const sousPartie = empType === "sac" ? (document.getElementById("addSousPartie")?.value || "").trim() : "";
  const zone = (document.getElementById("addZone")?.value || "").trim() || (sac || "Général");
  const photo = await compressPhoto(document.getElementById("addPhoto"));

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
    deleted: false,
    deletedAt: null
  }));
  saveDB(true);
  toast("Ajouté à l'inventaire");
  renderAdminInventory();
}

function deleteItem(id) {
  if (!isAdmin || !confirm("Retirer ce matériel ?")) return;
  // Soft-delete horodaté pour éviter la résurrection lors de la fusion Sheets
  const now = new Date().toISOString();
  db.items = db.items.map(i => (i.id === id ? { ...i, deleted: true, deletedAt: now } : i));
  saveDB(true);
  renderAdminInventory();
}

function renderAdminInventory() {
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
    const loc = item.sac
      ? `${item.sac}${item.sousPartie ? ` / ${item.sousPartie}` : ""}`
      : item.zone;
    const photoUrl = normalizePhotoUrl(item.photo);
    return `
      <div class="item-row">
        <div class="item-head">
          <div>
            <strong>${escapeHtml(item.name)}</strong>
            <span class="badge badge-blue">${escapeHtml(item.statut || "Présent")}</span>
            <div class="item-meta">${escapeHtml(item.engin)} • ${escapeHtml(loc)} • ${escapeHtml(item.freq)}</div>
          </div>
          ${photoUrl ? `<img src="${escapeHtml(photoUrl)}" class="item-photo" alt="${escapeHtml(item.name)}" data-photo-src="${escapeHtml(item.photo)}" data-photo-title="${escapeHtml(item.name)}">` : ""}
        </div>
        <div class="row-actions"><button type="button" class="btn btn-secondary btn-sm" onclick="deleteItem('${escapeHtml(item.id)}')">Retirer</button></div>
      </div>
    `;
  }).join("") : `<div class="empty-state"><strong>Aucun résultat</strong></div>`;
}

// --- 3. Anomalies, suivi terrain & sessions INTER ---
function setAnomStatus(id, status) {
  const a = db.anomalies.find(x => x.id === id);
  if (!a) return;
  const noteInput = document.getElementById(`anomNote_${id}`);
  if (noteInput) a.adminNote = noteInput.value.trim();
  a.status = status;
  saveDB(true);
  renderAdminAnomalies();
  renderAnomalyAlertBanner();
}

function saveAnomNote(id) {
  const a = db.anomalies.find(x => x.id === id);
  if (!a) return;
  a.adminNote = (document.getElementById(`anomNote_${id}`)?.value || "").trim();
  saveDB(true);
  toast("Note enregistrée");
}

function deleteAnomaly(id) {
  if (!isAdmin || !confirm("Supprimer définitivement cette anomalie ?")) return;
  // Soft-delete horodaté pour bloquer la réapparition après synchro
  const now = new Date().toISOString();
  db.anomalies = db.anomalies.map(a => (a.id === id ? { ...a, deleted: true, deletedAt: now } : a));
  saveDB(true);
  renderAdminAnomalies();
  renderAnomalyAlertBanner();
}

function renderAdminAnomalies() {
  const filter = document.getElementById("anomFilterStatus")?.value || "ALL";
  const wrap = document.getElementById("adminAnomList");
  if (!wrap) return;
  const active = (db.anomalies || []).filter(a => !a.deleted);
  const list = filter === "ALL" ? active : active.filter(a => a.status === filter);
  wrap.innerHTML = list.length ? list.map(a => {
    const bClass = a.status === "Géré" ? "badge-ok" : a.status === "En cours" ? "badge-
