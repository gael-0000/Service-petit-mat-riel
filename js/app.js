// ---- Modale Photo ----
function openPhotoModal(url, title = "Photo") {
  const clean = normalizePhotoUrl(url);
  if (!clean) return;
  const titleEl = document.getElementById("photoModalTitle");
  const imgEl = document.getElementById("photoModalImg");
  const link = document.getElementById("photoModalLink");
  const modal = document.getElementById("photoModal");
  if (!modal || !imgEl) return;

  if (titleEl) titleEl.textContent = title;
  imgEl.src = clean;
  if (link) {
    link.href = url;
    link.classList.toggle("hidden", !String(url).startsWith("http"));
  }
  modal.classList.remove("hidden");
}

function closePhotoModal() {
  const modal = document.getElementById("photoModal");
  const imgEl = document.getElementById("photoModalImg");
  if (modal) modal.classList.add("hidden");
  if (imgEl) imgEl.src = "";
}

document.addEventListener("keydown", (e) => {
  if (e.key === "Escape") closePhotoModal();
});

// ---- Compression Photo ----
async function compressPhoto(fileInput, maxSide = 520, quality = 0.52, maxChars = 42000) {
  const file = fileInput && fileInput.files && fileInput.files[0];
  if (!file) return "";

  const dataUrl = await new Promise((resolve) => {
    const reader = new FileReader();
    reader.onload = (e) => resolve(e.target.result || "");
    reader.readAsDataURL(file);
  });

  const img = await new Promise((resolve) => {
    const image = new Image();
    image.onload = () => resolve(image);
    image.onerror = () => resolve(null);
    image.src = dataUrl;
  });
  if (!img) return "";

  let side = maxSide;
  let q = quality;
  let result = "";

  for (let attempt = 0; attempt < 5; attempt++) {
    const canvas = document.createElement("canvas");
    let w = img.width;
    let h = img.height;
    if (w > side || h > side) {
      if (w > h) {
        h = Math.round((h * side) / w);
        w = side;
      } else {
        w = Math.round((w * side) / h);
        h = side;
      }
    }
    canvas.width = w;
    canvas.height = h;
    const ctx = canvas.getContext("2d");
    ctx.drawImage(img, 0, 0, w, h);
    result = canvas.toDataURL("image/jpeg", q);

    if (result.length <= maxChars) break;
    side = Math.round(side * 0.78);
    q = Math.max(0.28, q - 0.08);
  }

  const approxKo = Math.round((result.length * 0.75) / 1024);
  toast(`Photo compressée (~${approxKo} Ko)`);
  return result;
}

// ---- Navigation Mode Terrain / Admin (sécurisée) ----
const modeToggleBtn = document.getElementById("modeToggleBtn");
if (modeToggleBtn) {
  modeToggleBtn.addEventListener("click", () => {
    if (isAdmin) {
      closeAdmin();
    } else {
      document.getElementById("viewTerrain")?.classList.add("hidden");
      document.getElementById("viewAdmin")?.classList.add("hidden");
      document.getElementById("viewPin")?.classList.remove("hidden");
      const pinInput = document.getElementById("pinInput");
      if (pinInput) {
        pinInput.value = "";
        pinInput.focus();
      }
    }
  });
}

function checkPin() {
  const input = document.getElementById("pinInput") || document.getElementById("adminPinInput");
  const val = input ? input.value.trim() : "";
  if (val === String(db.adminPin)) {
    isAdmin = true;
    document.getElementById("viewPin")?.classList.add("hidden");
    document.getElementById("viewTerrain")?.classList.add("hidden");
    document.getElementById("viewAdmin")?.classList.remove("hidden");
    document.getElementById("adminLock")?.classList.add("hidden");
    document.getElementById("adminPanel")?.classList.remove("hidden");
    if (modeToggleBtn) modeToggleBtn.textContent = "↩ Terrain";
    const modePill = document.getElementById("modePill");
    if (modePill) modePill.textContent = "Admin";
    switchAdminTab("dash");
  } else {
    toast("Code PIN incorrect");
  }
}

function closeAdmin() {
  isAdmin = false;
  document.getElementById("viewPin")?.classList.add("hidden");
  document.getElementById("viewAdmin")?.classList.add("hidden");
  document.getElementById("viewTerrain")?.classList.remove("hidden");
  if (modeToggleBtn) modeToggleBtn.textContent = "🔒 Admin";
  const modePill = document.getElementById("modePill");
  if (modePill) modePill.textContent = "Terrain";
  showTerrainHome();
}

// ---- Espace Terrain ----
function showTerrainHome() {
  document.getElementById("terrainHome")?.classList.remove("hidden");
  document.getElementById("terrainVerif")?.classList.add("hidden");
  document.getElementById("terrainHorsVerif")?.classList.add("hidden");
}

function openVerifFlow() {
  document.getElementById("terrainHome")?.classList.add("hidden");
  document.getElementById("terrainVerif")?.classList.remove("hidden");
  document.getElementById("terrainHorsVerif")?.classList.add("hidden");
  const wrap = document.getElementById("verifEnginBtns");
  if (!wrap) return;
  wrap.innerHTML = getEnginsList().map(e =>
    `<button class="btn ${currentVerifEngin === e ? 'btn-primary' : 'btn-secondary'}" onclick="selectVerifEngin('${e}')">${e}</button>`
  ).join("");
}

function selectVerifEngin(engin) {
  currentVerifEngin = engin;
  openVerifFlow();
  const zones = [...new Set(db.items.filter(i => i.engin === engin).map(i => i.zone))];
  const sel = document.getElementById("verifZoneSelect");
  const zoneWrap = document.getElementById("verifZoneWrap");
  if (!zones.length) {
    zoneWrap?.classList.add("hidden");
    const listWrap = document.getElementById("verifItemsList");
    if (listWrap) {
      listWrap.innerHTML = `
        <div class="empty-state">
          <strong>Aucun matériel sur ${engin}</strong>
          <span class="muted">Ajoutez des équipements depuis l'espace Admin.</span>
        </div>`;
    }
    return;
  }
  zoneWrap?.classList.remove("hidden");
  if (sel) sel.innerHTML = zones.map(z => `<option value="${z}">${z}</option>`).join("");
  renderVerifItems();
}

function renderVerifItems() {
  const zoneEl = document.getElementById("verifZoneSelect");
  const wrap = document.getElementById("verifItemsList");
  if (!zoneEl || !wrap) return;
  const zone = zoneEl.value;
  const list = db.items.filter(i => i.engin === currentVerifEngin && i.zone === zone);
  if (!list.length) {
    wrap.innerHTML = "";
    return;
  }
  wrap.innerHTML = list.map(item => {
    const showPressure = isAriItem(item);
    const showQty = item.type === "quantite";
    return `
      <div class="card" id="vcard_${item.id}">
        <div class="item-head">
          <div>
            <strong>${item.name}</strong>
            <div class="item-meta">
              ${item.freq} • Dernière vérif : ${formatDate(item.lastCheck)}
              ${showQty ? ` • Attendu : ${item.expectedQty}` : ""}
            </div>
          </div>
          ${item.photo ? `<img src="${normalizePhotoUrl(item.photo)}" class="item-photo" alt="${item.name}">` : ""}
        </div>

        <div class="grid-2">
          <div>
            <label>État</label>
            <select id="res_${item.id}" onchange="toggleAnomBox('${item.id}')">
              <option value="OK">OK</option>
              <option value="Anomalie">Anomalie</option>
            </select>
          </div>
          ${showPressure ? `
          <div>
            <label>Pression (bars) — ARI</label>
            <input type="number" id="bar_${item.id}" placeholder="Ex : 300" min="0" max="400" />
          </div>` : ""}
          ${showQty ? `
          <div>
            <label>Quantité constatée</label>
            <input type="number" id="qty_${item.id}" value="${item.expectedQty}" min="0" />
          </div>` : ""}
        </div>

        <div id="anomBox_${item.id}" class="hidden">
          <label>Motif</label>
          <textarea id="com_${item.id}" placeholder="Décrivez le défaut ou le manque..."></textarea>
          <label>Photo</label>
          <input type="file" id="pho_${item.id}" accept="image/*" capture="environment" />
        </div>

        <button class="btn btn-ok btn-block btn-sm" onclick="saveVerif('${item.id}')">Valider</button>
      </div>
    `;
  }).join("");
}

function toggleAnomBox(id) {
  const val = document.getElementById(`res_${id}`)?.value;
  document.getElementById(`anomBox_${id}`)?.classList.toggle("hidden", val !== "Anomalie");
}

async function saveVerif(itemId) {
  const item = db.items.find(i => i.id === itemId);
  if (!item) return;
  const agent = document.getElementById("verifAgent")?.value.trim() || "Non précisé";
  const status = document.getElementById(`res_${itemId}`)?.value || "OK";
  const barEl = document.getElementById(`bar_${itemId}`);
  const qtyEl = document.getElementById(`qty_${itemId}`);
  const pressure = barEl ? barEl.value : null;
  const qty = qtyEl ? qtyEl.value : null;
  const now = new Date().toISOString();

  item.lastCheck = now;
  db.checks.unshift({
    id: uid(),
    date: now,
    agent,
    engin: item.engin,
    zone: item.zone,
    itemId: item.id,
    itemName: item.name,
    status,
    pressure,
    qty,
    source: "Vérification"
  });

  if (status === "Anomalie") {
    const comment = (document.getElementById(`com_${itemId}`)?.value || "").trim() || "Anomalie signalée en vérification";
    const photo = await compressPhoto(document.getElementById(`pho_${itemId}`));
    db.anomalies.unshift({
      id: uid(),
      date: now,
      agent,
      engin: item.engin,
      zone: item.zone,
      itemId: item.id,
      itemName: item.name,
      comment,
      photo,
      source: "Vérification",
      status: "À faire"
    });
  }

  saveDB();
  toast(`Enregistré : ${item.name}`);
  renderVerifItems();
}

// ---- Anomalie hors vérif ----
function openHorsVerifFlow() {
  document.getElementById("terrainHome")?.classList.add("hidden");
  document.getElementById("terrainVerif")?.classList.add("hidden");
  document.getElementById("terrainHorsVerif")?.classList.remove("hidden");
  const hvEngin = document.getElementById("hvEngin");
  if (hvEngin) hvEngin.innerHTML = getEnginsList().map(e => `<option value="${e}">${e}</option>`).join("");
  populateHvZones();
}

function populateHvZones() {
  const enginEl = document.getElementById("hvEngin");
  const zoneEl = document.getElementById("hvZone");
  if (!enginEl || !zoneEl) return;
  const engin = enginEl.value;
  const zones = [...new Set(db.items.filter(i => i.engin === engin).map(i => i.zone))];
  zoneEl.innerHTML = zones.length
    ? zones.map(z => `<option value="${z}">${z}</option>`).join("")
    : `<option value="Général">Général</option>`;
  populateHvItems();
}

function populateHvItems() {
  const enginEl = document.getElementById("hvEngin");
  const zoneEl = document.getElementById("hvZone");
  const itemEl = document.getElementById("hvItem");
  if (!enginEl || !zoneEl || !itemEl) return;
  const items = db.items.filter(i => i.engin === enginEl.value && i.zone === zoneEl.value);
  itemEl.innerHTML = items.length
    ? items.map(i => `<option value="${i.id}">${i.name}</option>`).join("") + `<option value="AUTRE">Autre matériel</option>`
    : `<option value="AUTRE">Autre matériel</option>`;
}

async function submitHorsVerif() {
  const agent = document.getElementById("hvAgent")?.value.trim() || "Non précisé";
  const engin = document.getElementById("hvEngin")?.value || "";
  const zone = document.getElementById("hvZone")?.value || "Général";
  const itemId = document.getElementById("hvItem")?.value || "AUTRE";
  const comment = document.getElementById("hvComment")?.value.trim() || "";
  if (!comment) {
    toast("Indiquez le motif");
    return;
  }
  const found = db.items.find(i => i.id === itemId);
  const photo = await compressPhoto(document.getElementById("hvPhoto"));
  db.anomalies.unshift({
    id: uid(),
    date: new Date().toISOString(),
    agent,
    engin,
    zone,
    itemId: found ? found.id : null,
    itemName: found ? found.name : "Autre matériel",
    comment,
    photo,
    source: "Hors vérif",
    status: "À faire"
  });
  saveDB();
  const cEl = document.getElementById("hvComment");
  const pEl = document.getElementById("hvPhoto");
  if (cEl) cEl.value = "";
  if (pEl) pEl.value = "";
  toast("Anomalie transmise");
  showTerrainHome();
}

// ---- Espace Admin ----
function switchAdminTab(tab) {
  renderAnomalyAlertBanner();
  document.querySelectorAll(".chip").forEach(c => c.classList.toggle("active", c.dataset.tab === tab));
  ["dash", "inv", "anom", "hist", "engins", "save"].forEach(t => {
    document.getElementById("admin" + t.charAt(0).toUpperCase() + t.slice(1))?.classList.toggle("hidden", t !== tab);
  });
  if (tab === "dash") renderAdminDash();
  if (tab === "inv") {
    populateAdminEnginSelects();
    renderAdminInventory();
  }
  if (tab === "anom") renderAdminAnomalies();
  if (tab === "hist") renderAdminHistory();
  if (tab === "engins") renderAdminEngins();
}

function getOpenAnomaliesCount() {
  return (db.anomalies || []).filter(a => a.status === "À faire").length;
}

function renderAnomalyAlertBanner() {
  const wrap = document.getElementById("anomAlertBanner");
  if (!wrap) return;
  const count = getOpenAnomaliesCount();
  if (!count) {
    wrap.classList.add("hidden");
    wrap.innerHTML = "";
    return;
  }
  wrap.classList.remove("hidden");
  wrap.innerHTML = `
    <div class="alert-banner">
      <div>
        <strong>⚠️ ${count} anomalie(s) à traiter</strong>
        <div class="muted">Des équipements nécessitent un suivi ou une action.</div>
      </div>
      <button type="button" class="btn btn-red btn-sm" onclick="switchAdminTab('anom')">Voir les anomalies</button>
    </div>
  `;
}

function renderAdminDash() {
  renderAnomalyAlertBanner();
  const statsEl = document.getElementById("adminStats");
  const sumEl = document.getElementById("adminEnginSummary");
  const openAnom = db.anomalies.filter(a => a.status !== "Géré").length;
  if (statsEl) {
    statsEl.innerHTML = `
      <div class="stat-box"><strong>${db.items.length}</strong><span>Matériels</span></div>
      <div class="stat-box"><strong>${openAnom}</strong><span>À traiter</span></div>
      <div class="stat-box"><strong>${db.checks.length}</strong><span>Vérifs</span></div>
    `;
  }
  if (sumEl) {
    sumEl.innerHTML = getEnginsList().map(e => {
      const count = db.items.filter(i => i.engin === e).length;
      const anom = db.anomalies.filter(a => a.engin === e && a.status !== "Géré").length;
      return `
        <div class="engin-line">
          <strong>${e}</strong>
          <span class="muted">${count} matériel(s) • ${anom > 0 ? `<span class="badge badge-bad">${anom} anomalie(s)</span>` : `<span class="badge badge-ok">RAS</span>`}</span>
        </div>`;
    }).join("");
  }
}

function autoCheckAri() {
  const name = document.getElementById("addName")?.value || "";
  if (/\bari\b/i.test(name)) {
    const typeEl = document.getElementById("addType");
    if (typeEl) typeEl.value = "pression";
    toggleAddTypeFields();
  }
}

function toggleAddTypeFields() {
  const type = document.getElementById("addType")?.value;
  document.getElementById("addQtyWrap")?.classList.toggle("hidden", type !== "quantite");
}

async function addItem() {
  const engin = document.getElementById("addEngin")?.value || "";
  const zone = document.getElementById("addZone")?.value.trim() || "Général";
  const name = document.getElementById("addName")?.value.trim() || "";
  const type = document.getElementById("addType")?.value || "unitaire";
  const expectedQty = parseInt(document.getElementById("addQty")?.value, 10) || 1;
  const freq = document.getElementById("addFreq")?.value || "Hebdomadaire";

  if (!name) {
    toast("Nom requis");
    return;
  }
  const photo = await compressPhoto(document.getElementById("addPhoto"));
  db.items.unshift({
    id: uid(),
    engin,
    zone,
    name,
    type,
    expectedQty,
    freq,
    photo,
    lastCheck: null
  });
  saveDB();
  const nEl = document.getElementById("addName");
  const pEl = document.getElementById("addPhoto");
  if (nEl) nEl.value = "";
  if (pEl) pEl.value = "";
  toast("Ajouté à l'inventaire");
  renderAdminInventory();
}

function deleteItem(id) {
  if (!confirm("Retirer ce matériel de l'inventaire ?")) return;
  db.items = db.items.filter(i => i.id !== id);
  saveDB();
  toast("Matériel retiré");
  renderAdminInventory();
}

function renderAdminInventory() {
  const filter = document.getElementById("invFilterEngin")?.value || "ALL";
  const query = (document.getElementById("invSearchInput")?.value || "").trim().toLowerCase();
  const wrap = document.getElementById("adminInvList");
  if (!wrap) return;

  const list = db.items.filter(i => {
    const matchEngin = filter === "ALL" || i.engin === filter;
    const matchSearch = !query
      || (i.name || "").toLowerCase().includes(query)
      || (i.zone || "").toLowerCase().includes(query)
      || (i.engin || "").toLowerCase().includes(query);
    return matchEngin && matchSearch;
  });

  if (!list.length) {
    wrap.innerHTML = `
      <div class="empty-state">
        <strong>Aucun résultat</strong>
        <span class="muted">Modifiez votre recherche ou ajoutez du matériel.</span>
      </div>`;
    return;
  }
  wrap.innerHTML = list.map(item => `
    <div class="item-row">
      <div class="item-head">
        <div>
          <strong>${item.name}</strong>
          <div class="item-meta">
            <span class="badge badge-blue">${item.engin}</span>
            ${item.zone} • ${item.type === "pression" ? "Pression (bars)" : item.type === "quantite" ? `Qté : ${item.expectedQty}` : "Unitaire"} • ${item.freq}
          </div>
          <div class="item-meta">Dernière vérif : ${formatDate(item.lastCheck)}</div>
        </div>
        ${item.photo ? `<img src="${normalizePhotoUrl(item.photo)}" class="item-photo" style="cursor:pointer;" alt="${item.name}" onclick='openPhotoModal(${JSON.stringify(item.photo)}, ${JSON.stringify(item.name)})' onerror="this.style.display='none'">` : ""}
      </div>
      <div class="row-actions">
        <button class="btn btn-secondary btn-sm" onclick="deleteItem('${item.id}')">Retirer</button>
      </div>
    </div>
  `).join("");
}

function setAnomStatus(id, status) {
  const a = db.anomalies.find(x => x.id === id);
  if (!a) return;
  const noteInput = document.getElementById(`anomNote_${id}`);
  if (noteInput) a.adminNote = noteInput.value.trim();
  a.status = status;
  saveDB();
  toast(`Statut : ${status}`);
  renderAdminAnomalies();
  renderAnomalyAlertBanner();
}

function saveAnomNote(id) {
  const a = db.anomalies.find(x => x.id === id);
  if (!a) return;
  const noteInput = document.getElementById(`anomNote_${id}`);
  a.adminNote = noteInput ? noteInput.value.trim() : "";
  saveDB();
  toast("Note de suivi enregistrée");
}

function renderAdminAnomalies() {
  const filter = document.getElementById("anomFilterStatus")?.value || "ALL";
  const wrap = document.getElementById("adminAnomList");
  if (!wrap) return;
  const list = filter === "ALL" ? db.anomalies : db.anomalies.filter(a => a.status === filter);
  if (!list.length) {
    wrap.innerHTML = `
      <div class="empty-state">
        <strong>Aucune anomalie</strong>
        <span class="muted">Rien à signaler sur ce filtre.</span>
      </div>`;
    return;
  }
  wrap.innerHTML = list.map(a => {
    const bClass = a.status === "Géré" ? "badge-ok" : a.status === "En cours" ? "badge-warn" : "badge-bad";
    return `
      <div class="item-row">
        <div class="item-head">
          <div>
            <strong>${a.itemName}</strong> <span class="badge ${bClass}">${a.status}</span>
            <div class="item-meta">${a.engin} • ${a.zone} • ${a.source} • ${formatDate(a.date)} (${a.agent})</div>
            <p style="margin:6px 0 0;font-size:0.9rem;">${a.comment}</p>
          </div>
          ${a.photo ? `<img src="${normalizePhotoUrl(a.photo)}" class="item-photo" style="cursor:pointer;" alt="Photo anomalie" onclick='openPhotoModal(${JSON.stringify(a.photo)}, ${JSON.stringify(a.itemName)})' onerror="this.style.display='none'">` : ""}
        </div>

        <div class="anom-followup">
          <label for="anomNote_${a.id}">Suivi / action effectuée (optionnel)</label>
          <textarea id="anomNote_${a.id}" placeholder="Ex : commande passée, pièce remplacée, attente atelier...">${a.adminNote || ""}</textarea>
          <div class="row-actions anom-status-actions">
            <button type="button" class="btn btn-red anom-status-btn ${a.status === "À faire" ? "is-selected" : ""}" onclick="setAnomStatus('${a.id}','À faire')">À faire</button>
            <button type="button" class="btn btn-secondary anom-status-btn ${a.status === "En cours" ? "is-selected" : ""}" onclick="setAnomStatus('${a.id}','En cours')">En cours</button>
            <button type="button" class="btn btn-ok anom-status-btn ${a.status === "Géré" ? "is-selected" : ""}" onclick="setAnomStatus('${a.id}','Géré')">Géré</button>
            <button type="button" class="btn btn-primary btn-sm" onclick="saveAnomNote('${a.id}')">Enregistrer la note</button>
          </div>
        </div>
      </div>
    `;
  }).join("");
}

function renderAdminHistory() {
  const wrap = document.getElementById("adminHistList");
  if (!wrap) return;
  if (!db.checks.length) {
    wrap.innerHTML = `
      <div class="empty-state">
        <strong>Aucune vérification</strong>
        <span class="muted">Les contrôles validés sur le terrain apparaîtront ici.</span>
      </div>`;
    return;
  }
  wrap.innerHTML = db.checks.slice(0, 80).map(c => `
    <div class="item-row">
      <div class="item-head">
        <div>
          <strong>${c.itemName}</strong>
          <span class="badge ${c.status === 'OK' ? 'badge-ok' : 'badge-bad'}">${c.status}</span>
          <div class="item-meta">${c.engin} • ${c.zone} • ${formatDate(c.date)} • ${c.agent}</div>
          ${c.pressure ? `<div class="item-meta">Pression ARI : <strong>${c.pressure} bars</strong></div>` : ""}
          ${c.qty !== null && c.qty !== undefined && c.qty !== "" ? `<div class="item-meta">Quantité : <strong>${c.qty}</strong></div>` : ""}
        </div>
      </div>
    </div>
  `).join("");
}

// ---- Sauvegardes / Exports ----
function downloadFile(filename, content, type) {
  const blob = new Blob([content], { type });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url; a.download = filename;
  a.click();
  URL.revokeObjectURL(url);
}

function exportJSON() {
  const date = new Date().toISOString().slice(0, 10);
  downloadFile(`sauvegarde_caserne_${date}.json`, JSON.stringify(db, null, 2), "application/json");
}

function exportCSV() {
  const rows = [["Engin", "Zone", "Matériel", "Type", "Qté attendue", "Fréquence", "Dernière vérif"]];
  db.items.forEach(i => {
    rows.push([i.engin, i.zone, i.name, i.type, i.expectedQty, i.freq, formatDate(i.lastCheck)]);
  });
  const csv = rows.map(r => r.map(v => `"${String(v ?? "").replace(/"/g, '""')}"`).join(";")).join("\n");
  const date = new Date().toISOString().slice(0, 10);
  downloadFile(`inventaire_caserne_${date}.csv`, "\uFEFF" + csv, "text/csv;charset=utf-8;");
}

function importJSON(e) {
  const file = e.target.files[0];
  if (!file) return;
  const reader = new FileReader();
  reader.onload = () => {
    try {
      const parsed = JSON.parse(reader.result);
      if (parsed.items && Array.isArray(parsed.items)) {
        db = { ...structuredClone(defaultData), ...parsed };
        saveDB();
        toast("Sauvegarde importée");
        switchAdminTab("dash");
      } else {
        toast("Fichier invalide");
      }
    } catch {
      toast("Erreur de lecture");
    }
  };
  reader.readAsText(file);
}
function populateAdminEnginSelects() {
  const engins = getEnginsList();
  const addSel = document.getElementById("addEngin");
  if (addSel) {
    const prev = addSel.value;
    addSel.innerHTML = engins.map(e => `<option value="${e}">${e}</option>`).join("");
    if (prev && engins.includes(prev)) addSel.value = prev;
  }
  const filterSel = document.getElementById("invFilterEngin");
  if (filterSel) {
    const prev = filterSel.value || "ALL";
    filterSel.innerHTML =
      `<option value="ALL">Tous les engins</option>` +
      engins.map(e => `<option value="${e}">${e}</option>`).join("");
    filterSel.value = prev;
  }
}

function updatePin() {
  const input = document.getElementById("newPinInput");
  const np = input ? input.value.trim() : "";
  if (!np || np.length < 4) {
    toast("4 caractères minimum");
    return;
  }
  db.adminPin = np;
  saveDB();
  if (input) input.value = "";
  toast("PIN mis à jour");
}
function unlockAdmin() {
  const input = document.getElementById("adminPinInput") || document.getElementById("pinInput");
  const val = input ? input.value.trim() : "";
  if (val === String(db.adminPin)) {
    isAdmin = true;
    document.getElementById("adminLock")?.classList.add("hidden");
    document.getElementById("adminPanel")?.classList.remove("hidden");
    switchAdminTab("dash");
  } else {
    toast("Code PIN incorrect");
  }
}

function addEngin() {
  const input = document.getElementById("newEnginName");
  const nom = input ? input.value.trim() : "";
  if (!nom) {
    toast("Nom d'engin requis");
    return;
  }
  if (!Array.isArray(db.engins)) db.engins = [];
  const exists = db.engins.some(e => String(e.nom || "").toLowerCase() === nom.toLowerCase());
  if (exists) {
    toast("Cet engin existe déjà");
    return;
  }
  db.engins.push({
    id: uid(),
    nom,
    actif: true,
    ordre: db.engins.length + 1
  });
  input.value = "";
  saveDB();
  toast("Engin ajouté");
  renderAdminEngins();
  populateAdminEnginSelects();
}

function toggleEnginActif(id) {
  if (!Array.isArray(db.engins)) return;
  const engin = db.engins.find(e => e.id === id);
  if (!engin) return;
  engin.actif = !isEnginActif(engin.actif);
  saveDB();
  renderAdminEngins();
  populateAdminEnginSelects();
}

function renderAdminEngins() {
  const wrap = document.getElementById("adminEnginsList");
  if (!wrap) return;
  const list = Array.isArray(db.engins) ? db.engins : [];
  if (!list.length) {
    wrap.innerHTML = `<div class="empty-state"><strong>Aucun véhicule</strong><span class="muted">Ajoutez un engin ci-dessus.</span></div>`;
    return;
  }
  wrap.innerHTML = list.map(e => {
    const actif = isEnginActif(e.actif);
    return `
      <div class="engin-line">
        <div>
          <strong>${e.nom || e.id}</strong>
          <span class="badge ${actif ? "badge-ok" : "badge-warn"}">${actif ? "Actif" : "Inactif"}</span>
        </div>
        <button type="button" class="btn btn-secondary btn-sm" onclick="toggleEnginActif('${e.id}')">
          ${actif ? "Désactiver" : "Activer"}
        </button>
      </div>`;
  }).join("");
}

function renderEnginsList() {
  const wrap = document.getElementById("enginsList");
  if (!wrap) return;
  const list = getEnginsList();
  wrap.innerHTML = list.map((e) => {
    const slug = enginSlug(e);
    return `<button type="button" class="btn engin-choice" data-engin="${slug}" onclick="openTerrainEngin('${e}')">${e}</button>`;
  }).join("");
}

function openTerrainEngin(engin) {
  currentVerifEngin = engin;
  applyEnginTheme(engin);
  document.getElementById("terrainEngins")?.classList.add("hidden");
  document.getElementById("terrainVerif")?.classList.remove("hidden");

  const title = document.getElementById("verifTitle");
  if (title) title.textContent = `Vérification — ${engin}`;

  const wrap = document.getElementById("verifItems");
  if (!wrap) return;

  const list = db.items.filter(i => i.engin === engin);
  if (!list.length) {
    wrap.innerHTML = `
      <div class="empty-state">
        <strong>Aucun matériel sur ${engin}</strong>
        <span class="muted">Ajoutez des équipements depuis l'espace Admin.</span>
      </div>`;
    return;
  }

  wrap.innerHTML = `
    <div class="card" style="margin-bottom:12px;">
      <label for="verifAgent">Agent / Vérificateur</label>
      <input id="verifAgent" type="text" placeholder="Ex : Dupont">
    </div>
  ` + list.map(item => {
    const showPressure = isAriItem(item);
    const showQty = item.type === "quantite";
    return `
      <div class="item-row" id="vcard_${item.id}">
        <div class="item-head">
          <div>
            <strong>${item.name}</strong>
            <div class="item-meta">
              ${item.zone} • ${item.freq} • Dernière vérif : ${formatDate(item.lastCheck)}
              ${showQty ? ` • Attendu : ${item.expectedQty}` : ""}
            </div>
          </div>
          ${item.photo ? `<img src="${normalizePhotoUrl(item.photo)}" class="item-photo" alt="${item.name}">` : ""}
        </div>

        <div class="grid-2">
          <div>
            <label for="res_${item.id}">État</label>
            <select id="res_${item.id}" onchange="toggleAnomBox('${item.id}')">
              <option value="OK">OK (présent / conforme)</option>
              <option value="Anomalie">Anomalie / Absent</option>
            </select>
          </div>
          ${showPressure ? `
          <div>
            <label for="bar_${item.id}">Pression (bars) — ARI</label>
            <input type="number" id="bar_${item.id}" placeholder="Ex : 300" min="0" max="400">
          </div>` : ""}
          ${showQty ? `
          <div>
            <label for="qty_${item.id}">Quantité constatée</label>
            <input type="number" id="qty_${item.id}" value="${item.expectedQty}" min="0">
          </div>` : ""}
        </div>

        <div id="anomBox_${item.id}" class="hidden">
          <label for="com_${item.id}">Motif de l'anomalie</label>
          <textarea id="com_${item.id}" placeholder="Matériel absent, périmé, dégradé..."></textarea>
          <label for="pho_${item.id}">Photo (optionnel)</label>
          <input type="file" id="pho_${item.id}" accept="image/*" capture="environment">
        </div>

        <button type="button" class="btn btn-ok btn-block btn-sm" onclick="saveVerif('${item.id}')">Valider</button>
      </div>
    `;
  }).join("");
}

function closeVerif() {
  currentVerifEngin = "";
  applyEnginTheme("");
  document.getElementById("terrainVerif")?.classList.add("hidden");
  document.getElementById("terrainEngins")?.classList.remove("hidden");
}
function applyEnginTheme(engin) {
  const slug = enginSlug(engin);
  const targets = [
    document.body,
    document.getElementById("terrainVerif"),
    document.querySelector("main.container")
  ];
  targets.forEach((el) => {
    if (!el) return;
    if (slug) el.dataset.engin = slug;
    else delete el.dataset.engin;
  });
}
function enginSlug(engin) {
  return String(engin || "")
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-");
}

// Chargement initial depuis Google Sheets si configuré
document.addEventListener("DOMContentLoaded", () => {
  if (typeof renderEnginsList === "function" && document.getElementById("enginsList")) {
    renderEnginsList();
  }
  syncFromCloud(false);
});
