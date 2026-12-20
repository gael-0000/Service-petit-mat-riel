// ==========================================================================
// Logique applicative — Médias, Terrain (véhicule, vérif, hôpital), Admin
// ==========================================================================

// --- 1. Médias & modale photo ---
function openPhotoModal(url, title = "Photo") {
  const clean = normalizePhotoUrl(url);
  if (!clean) return;
  const modal = document.getElementById("photoModal");
  const imgEl = document.getElementById("photoModalImg");
  if (!modal || !imgEl) return;
  const titleEl = document.getElementById("photoModalTitle");
  const link = document.getElementById("photoModalLink");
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

document.addEventListener("keydown", (e) => { if (e.key === "Escape") closePhotoModal(); });

async function compressPhoto(fileInput, maxSide = 520, quality = 0.52, maxChars = 42000) {
  const file = fileInput?.files?.[0];
  if (!file) return "";
  const dataUrl = await new Promise((resolve) => {
    const reader = new FileReader();
    reader.onload = e => resolve(e.target.result || "");
    reader.readAsDataURL(file);
  });
  const img = await new Promise((resolve) => {
    const image = new Image();
    image.onload = () => resolve(image);
    image.onerror = () => resolve(null);
    image.src = dataUrl;
  });
  if (!img) return "";

  let side = maxSide, q = quality, result = "";
  for (let i = 0; i < 5; i++) {
    const canvas = document.createElement("canvas");
    let w = img.width, h = img.height;
    if (w > side || h > side) {
      if (w > h) { h = Math.round((h * side) / w); w = side; }
      else { w = Math.round((w * side) / h); h = side; }
    }
    canvas.width = w; canvas.height = h;
    canvas.getContext("2d").drawImage(img, 0, 0, w, h);
    result = canvas.toDataURL("image/jpeg", q);
    if (result.length <= maxChars) break;
    side = Math.round(side * 0.78);
    q = Math.max(0.28, q - 0.08);
  }
  toast(`Photo compressée (~${Math.round((result.length * 0.75) / 1024)} Ko)`);
  return result;
}

// --- 2. Thèmes engins & mode terrain ---
function enginSlug(engin) { return String(engin || "").trim().toLowerCase().replace(/[^a-z0-9]+/g, "-"); }

function applyEnginTheme(engin) {
  const slug = enginSlug(engin);
  [document.body, document.getElementById("terrainVerif"), document.querySelector("main.container")].forEach((el) => {
    if (!el) return;
    if (slug) el.dataset.engin = slug;
    else delete el.dataset.engin;
  });
}

function renderEnginsList() {
  const wrap = document.getElementById("enginsList");
  if (!wrap) return;
  wrap.innerHTML = getEnginsList().map(e =>
    `<button type="button" class="btn engin-choice" data-engin="${enginSlug(e)}" onclick="openTerrainEngin('${e}')">${e}</button>`
  ).join("");
}

function openTerrainEngin(engin) {
  currentVerifEngin = engin;
  applyEnginTheme(engin);
  document.getElementById("terrainEngins")?.classList.add("hidden");
  document.getElementById("anomalyModal")?.classList.add("hidden");
  document.getElementById("terrainVerif")?.classList.remove("hidden");
  const title = document.getElementById("verifTitle");
  if (title) title.textContent = `Vérification — ${engin}`;

  const wrap = document.getElementById("verifItems");
  if (!wrap) return;

  // Attelles & MID gérables par tout le monde (dépôt hôpital / récupération)
  const hospitalItems = db.items.filter(i => i.engin === engin && isHospitalEligible(i));
  // Exclusion automatique de la vérif dès que le matériel n'est pas "Présent"
  const checkItems = db.items.filter(i => i.engin === engin && (!i.statut || i.statut === "Présent"));

  const hospitalBlock = hospitalItems.length ? `
    <div class="card hospital-card">
      <h3 style="margin-top:0;">Pharmacie / Hôpital (Attelles &amp; MID)</h3>
      ${hospitalItems.map(item => {
        const s = item.statut || "Présent";
        const isHosp = s === "Hôpital";
        return `
          <div class="item-row">
            <div class="item-head">
              <div>
                <strong>${item.name}</strong>
                <span class="badge ${isHosp ? "badge-blue" : "badge-ok"}">${s}</span>
                <div class="item-meta">${item.zone}${item.statutNote ? ` • ${item.statutNote}` : ""}</div>
              </div>
            </div>
            <input id="hospNote_${item.id}" type="text" placeholder="Ex : Déposé à l'hôpital / Récupéré..." value="${item.statutNote || ""}">
            <div class="row-actions">
              <button type="button" class="btn btn-primary btn-sm" onclick="toggleHospitalItem('${item.id}','Hôpital')">Déposer à l'hôpital</button>
              <button type="button" class="btn btn-ok btn-sm" onclick="toggleHospitalItem('${item.id}','Présent')">Récupéré</button>
            </div>
          </div>
        `;
      }).join("")}
    </div>
  ` : "";

  const vehiculeBlock = `
    <div class="card vehicule-card">
      <h3 style="margin-top:0;">Contrôle véhicule — ${engin}</h3>
      <div class="grid-2">
        <div><label for="vehCarburant">Carburant</label><select id="vehCarburant"><option>Plein (4/4)</option><option>3/4</option><option>1/2</option><option>1/4</option><option>Réserve</option></select></div>
        <div><label for="vehNiveaux">Niveaux</label><select id="vehNiveaux"><option>OK</option><option>À compléter</option><option>Anomalie</option></select></div>
        <div><label for="vehEclairage">Éclairage (phares, clignotants, warning)</label><select id="vehEclairage"><option>OK</option><option value="Défaut">Défaut constaté</option></select></div>
        <div><label for="vehGyro">Gyrophares &amp; 2-tons</label><select id="vehGyro"><option>OK</option><option value="Défaut">Défaut constaté</option></select></div>
      </div>
      <label for="vehComment">Remarque véhicule (optionnel)</label>
      <textarea id="vehComment" placeholder="Ampoule, appoint, bruit..."></textarea>
      <button type="button" class="btn btn-primary btn-block btn-sm" onclick="saveVehiculeCheck('${engin}')">Valider le contrôle véhicule</button>
    </div>
  `;

  const itemsHtml = checkItems.length ? checkItems.map(item => {
    const showPressure = isAriItem(item);
    const showQty = item.type === "quantite";
    return `
      <div class="item-row" id="vcard_${item.id}">
        <div class="item-head">
          <div>
            <strong>${item.name}</strong>
            <div class="item-meta">${item.zone} • ${item.freq} • Dernière vérif : ${formatDate(item.lastCheck)}${showQty ? ` • Attendu : ${item.expectedQty}` : ""}</div>
          </div>
          ${item.photo ? `<img src="${normalizePhotoUrl(item.photo)}" class="item-photo" style="cursor:pointer;" alt="${item.name}" onclick='openPhotoModal(${JSON.stringify(item.photo)}, ${JSON.stringify(item.name)})'>` : ""}
        </div>
        <div class="grid-2">
          <div><label for="res_${item.id}">État</label><select id="res_${item.id}" onchange="toggleAnomBox('${item.id}')"><option value="OK">OK</option><option value="Anomalie">Anomalie / Absent</option></select></div>
          ${showPressure ? `<div><label for="bar_${item.id}">Pression (bars) — ARI</label><input type="number" id="bar_${item.id}" min="0" max="400" placeholder="Ex : 300"></div>` : ""}
          ${showQty ? `<div><label for="qty_${item.id}">Quantité constatée</label><input type="number" id="qty_${item.id}" value="${item.expectedQty}" min="0"></div>` : ""}
        </div>
        <div id="anomBox_${item.id}" class="hidden">
          <label for="com_${item.id}">Motif</label>
          <textarea id="com_${item.id}" placeholder="Défaut, manque..."></textarea>
          <label for="pho_${item.id}">Photo (optionnel)</label>
          <input type="file" id="pho_${item.id}" accept="image/*" capture="environment">
        </div>
        <button type="button" class="btn btn-ok btn-block btn-sm" onclick="saveVerif('${item.id}')">Valider</button>
      </div>
    `;
  }).join("") : `<div class="empty-state"><strong>Aucun matériel disponible à vérifier</strong><span class="muted">Tout est vérifié ou hors engin (hôpital / atelier).</span></div>`;

  wrap.innerHTML = `
    <div class="card" style="margin-bottom:12px;">
      <label for="verifAgent">Agent / Vérificateur</label>
      <input id="verifAgent" type="text" placeholder="Ex : Dupont">
    </div>
    ${hospitalBlock}
    ${vehiculeBlock}
    ${itemsHtml}
  `;
}

function closeVerif() {
  currentVerifEngin = "";
  applyEnginTheme("");
  document.getElementById("terrainVerif")?.classList.add("hidden");
  document.getElementById("terrainEngins")?.classList.remove("hidden");
}

function toggleAnomBox(id) {
  const val = document.getElementById(`res_${id}`)?.value;
  document.getElementById(`anomBox_${id}`)?.classList.toggle("hidden", val !== "Anomalie");
}

function toggleHospitalItem(itemId, statut) {
  if (!["Présent", "Hôpital"].includes(statut)) return;
  const item = db.items.find(i => i.id === itemId);
  if (!item || !isHospitalEligible(item)) return;
  const noteEl = document.getElementById(`hospNote_${itemId}`);
  item.statut = statut;
  item.statutNote = noteEl ? noteEl.value.trim() : (item.statutNote || "");
  item.statutDate = new Date().toISOString();
  saveDB();
  toast(statut === "Hôpital" ? `${item.name} noté à l'hôpital` : `${item.name} récupéré`);
  if (currentVerifEngin) openTerrainEngin(currentVerifEngin);
}

function saveVehiculeCheck(engin) {
  const agent = document.getElementById("verifAgent")?.value.trim() || "Non précisé";
  const carburant = document.getElementById("vehCarburant")?.value || "";
  const niveaux = document.getElementById("vehNiveaux")?.value || "OK";
  const eclairage = document.getElementById("vehEclairage")?.value || "OK";
  const gyro = document.getElementById("vehGyro")?.value || "OK";
  const comment = document.getElementById("vehComment")?.value.trim() || "";
  const hasIssue = niveaux !== "OK" || eclairage !== "OK" || gyro !== "OK" || carburant === "Réserve";
  const now = new Date().toISOString();

  db.checks.unshift({
    id: uid(), date: now, agent, engin, zone: "Véhicule", itemId: null,
    itemName: `Contrôle véhicule (${carburant})`, status: hasIssue ? "Anomalie" : "OK",
    pressure: null, qty: `Niveaux: ${niveaux} | Éclairage: ${eclairage} | Gyro: ${gyro}`, source: "Véhicule"
  });

  if (hasIssue) {
    db.anomalies.unshift({
      id: uid(), date: now, agent, engin, zone: "Véhicule", itemId: null,
      itemName: `Véhicule ${engin}`,
      comment: comment || `Carburant: ${carburant}, Niveaux: ${niveaux}, Éclairage: ${eclairage}, Gyro: ${gyro}`,
      photo: "", source: "Véhicule", status: "À faire"
    });
  }
  saveDB();
  toast(hasIssue ? "Contrôle enregistré + anomalie créée" : `Véhicule ${engin} OK`);
}

async function saveVerif(itemId) {
  const item = db.items.find(i => i.id === itemId);
  if (!item) return;
  const agent = document.getElementById("verifAgent")?.value.trim() || "Non précisé";
  const status = document.getElementById(`res_${itemId}`)?.value || "OK";
  const pressure = document.getElementById(`bar_${itemId}`)?.value ?? null;
  const qty = document.getElementById(`qty_${itemId}`)?.value ?? null;
  const now = new Date().toISOString();

  item.lastCheck = now;
  db.checks.unshift({ id: uid(), date: now, agent, engin: item.engin, zone: item.zone, itemId: item.id, itemName: item.name, status, pressure, qty, source: "Vérification" });

  if (status === "Anomalie") {
    const comment = (document.getElementById(`com_${itemId}`)?.value || "").trim() || "Anomalie signalée en vérification";
    const photo = await compressPhoto(document.getElementById(`pho_${itemId}`));
    db.anomalies.unshift({ id: uid(), date: now, agent, engin: item.engin, zone: item.zone, itemId: item.id, itemName: item.name, comment, photo, source: "Vérification", status: "À faire" });
  }
  saveDB();
  toast(`Enregistré : ${item.name}`);
  if (currentVerifEngin) openTerrainEngin(currentVerifEngin);
}

// --- 3. Signalement hors vérif ---
function openHorsVerifFlow() {
  document.getElementById("terrainEngins")?.classList.add("hidden");
  document.getElementById("terrainVerif")?.classList.add("hidden");
  const modal = document.getElementById("anomalyModal");
  const form = document.getElementById("anomalyForm");
  if (!modal || !form) return;

  const engins = getEnginsList();
  form.innerHTML = `
    <label for="hvAgent">Agent</label>
    <input id="hvAgent" type="text" placeholder="Ex : Dupont">
    <div class="grid-2">
      <div><label for="hvEngin">Engin</label><select id="hvEngin" onchange="populateHvZones()">${engins.map(e => `<option value="${e}">${e}</option>`).join("")}</select></div>
      <div><label for="hvZone">Zone</label><select id="hvZone" onchange="populateHvItems()"></select></div>
    </div>
    <label for="hvItem">Matériel</label>
    <select id="hvItem"></select>
    <label for="hvComment">Motif</label>
    <textarea id="hvComment" placeholder="Décrivez le défaut ou le manque..."></textarea>
    <label for="hvPhoto">Photo (optionnel)</label>
    <input id="hvPhoto" type="file" accept="image/*" capture="environment">
    <button type="submit" class="btn btn-red btn-block">Transmettre l'anomalie</button>
  `;
  modal.classList.remove("hidden");
  populateHvZones();
}

function closeAnomalyModal() {
  document.getElementById("anomalyModal")?.classList.add("hidden");
  document.getElementById("terrainEngins")?.classList.remove("hidden");
}

function populateHvZones() {
  const engin = document.getElementById("hvEngin")?.value || "";
  const zoneEl = document.getElementById("hvZone");
  if (!zoneEl) return;
  const zones = [...new Set(db.items.filter(i => i.engin === engin).map(i => i.zone))];
  zoneEl.innerHTML = (zones.length ? zones : ["Général"]).map(z => `<option value="${z}">${z}</option>`).join("");
  populateHvItems();
}

function populateHvItems() {
  const engin = document.getElementById("hvEngin")?.value || "";
  const zone = document.getElementById("hvZone")?.value || "Général";
  const itemEl = document.getElementById("hvItem");
  if (!itemEl) return;
  const items = db.items.filter(i => i.engin === engin && i.zone === zone);
  itemEl.innerHTML = items.map(i => `<option value="${i.id}">${i.name}</option>`).join("") + `<option value="AUTRE">Autre matériel</option>`;
}

async function submitHorsVerif() {
  const comment = (document.getElementById("hvComment")?.value || "").trim();
  if (!comment) { toast("Indiquez le motif"); return; }
  const agent = (document.getElementById("hvAgent")?.value || "").trim() || "Non précisé";
  const engin = document.getElementById("hvEngin")?.value || "";
  const zone = document.getElementById("hvZone")?.value || "Général";
  const itemId = document.getElementById("hvItem")?.value || "AUTRE";
  const found = db.items.find(i => i.id === itemId);
  const photo = await compressPhoto(document.getElementById("hvPhoto"));

  db.anomalies.unshift({
    id: uid(), date: new Date().toISOString(), agent, engin, zone,
    itemId: found ? found.id : null, itemName: found ? found.name : "Autre matériel",
    comment, photo, source: "Hors vérif", status: "À faire"
  });
  saveDB();
  toast("Anomalie transmise");
  closeAnomalyModal();
}

// --- 4. Administration, anomalies & suivi ---
function unlockAdmin() {
  const val = (document.getElementById("adminPinInput")?.value || "").trim();
  if (val === String(db.adminPin)) {
    isAdmin = true;
    document.getElementById("adminLock")?.classList.add("hidden");
    document.getElementById("adminPanel")?.classList.remove("hidden");
    switchAdminTab("dash");
  } else toast("Code PIN incorrect");
}

function switchAdminTab(tab) {
  renderAnomalyAlertBanner();
  document.querySelectorAll(".chip").forEach(c => c.classList.toggle("active", c.dataset.tab === tab));
  ["dash", "inv", "anom", "suivi", "hist", "engins", "save"].forEach(t => {
    document.getElementById("admin" + t.charAt(0).toUpperCase() + t.slice(1))?.classList.toggle("hidden", t !== tab);
  });
  if (tab === "dash") renderAdminDash();
  if (tab === "inv") { populateAdminEnginSelects(); renderAdminInventory(); }
  if (tab === "anom") renderAdminAnomalies();
  if (tab === "suivi") renderAdminSuivi();
  if (tab === "hist") renderAdminHistory();
  if (tab === "engins") renderAdminEngins();
}

function getOpenAnomaliesCount() { return (db.anomalies || []).filter(a => a.status === "À faire").length; }

function renderAnomalyAlertBanner() {
  const wrap = document.getElementById("anomAlertBanner");
  if (!wrap) return;
  const count = getOpenAnomaliesCount();
  if (!count) { wrap.classList.add("hidden"); wrap.innerHTML = ""; return; }
  wrap.classList.remove("hidden");
  wrap.innerHTML = `<div class="alert-banner"><div><strong>⚠️ ${count} anomalie(s) à traiter</strong><div class="muted">Action requise.</div></div><button type="button" class="btn btn-red btn-sm" onclick="switchAdminTab('anom')">Voir les anomalies</button></div>`;
}

function renderAdminDash() {
  renderAnomalyAlertBanner();
  const statsEl = document.getElementById("adminStats");
  const sumEl = document.getElementById("adminEnginSummary");
  const openAnom = db.anomalies.filter(a => a.status !== "Géré").length;
  if (statsEl) statsEl.innerHTML = `<div class="stat-box"><strong>${db.items.length}</strong><span>Matériels</span></div><div class="stat-box"><strong>${openAnom}</strong><span>À traiter</span></div><div class="stat-box"><strong>${db.checks.length}</strong><span>Vérifs</span></div>`;
  if (sumEl) {
    sumEl.innerHTML = getEnginsList().map(e => {
      const count = db.items.filter(i => i.engin === e).length;
      const anom = db.anomalies.filter(a => a.engin === e && a.status !== "Géré").length;
      return `<div class="engin-line"><strong>${e}</strong><span class="muted">${count} matériel(s) • ${anom > 0 ? `<span class="badge badge-bad">${anom} anomalie(s)</span>` : `<span class="badge badge-ok">RAS</span>`}</span></div>`;
    }).join("");
  }
}

function autoCheckAri() {
  if (/\bari\b/i.test(document.getElementById("addName")?.value || "")) {
    const el = document.getElementById("addType");
    if (el) { el.value = "pression"; toggleAddTypeFields(); }
  }
}

function toggleAddTypeFields() { document.getElementById("addQtyWrap")?.classList.toggle("hidden", document.getElementById("addType")?.value !== "quantite"); }

async function addItem() {
  const name = (document.getElementById("addName")?.value || "").trim();
  if (!name) { toast("Nom requis"); return; }
  const photo = await compressPhoto(document.getElementById("addPhoto"));
  db.items.unshift({
    id: uid(),
    engin: document.getElementById("addEngin")?.value || "",
    zone: (document.getElementById("addZone")?.value || "").trim() || "Général",
    name,
    type: document.getElementById("addType")?.value || "unitaire",
    expectedQty: parseInt(document.getElementById("addQty")?.value, 10) || 1,
    freq: document.getElementById("addFreq")?.value || "Hebdomadaire",
    photo, lastCheck: null, statut: "Présent", statutNote: "", statutDate: null
  });
  saveDB();
  toast("Ajouté à l'inventaire");
  renderAdminInventory();
}

function deleteItem(id) {
  if (!isAdmin || !confirm("Retirer ce matériel de l'inventaire ?")) return;
  db.items = db.items.filter(i => i.id !== id);
  saveDB();
  renderAdminInventory();
}

function renderAdminInventory() {
  const filter = document.getElementById("invFilterEngin")?.value || "ALL";
  const query = (document.getElementById("invSearchInput")?.value || "").trim().toLowerCase();
  const wrap = document.getElementById("adminInvList");
  if (!wrap) return;
  const list = db.items.filter(i => (filter === "ALL" || i.engin === filter) && (!query || `${i.name} ${i.zone} ${i.engin}`.toLowerCase().includes(query)));
  if (!list.length) { wrap.innerHTML = `<div class="empty-state"><strong>Aucun résultat</strong></div>`; return; }
  wrap.innerHTML = list.map(item => `
    <div class="item-row">
      <div class="item-head">
        <div>
          <strong>${item.name}</strong> <span class="badge badge-blue">${item.statut || "Présent"}</span>
          <div class="item-meta">${item.engin} • ${item.zone} • ${item.freq} • Dernière vérif : ${formatDate(item.lastCheck)}</div>
        </div>
        ${item.photo ? `<img src="${normalizePhotoUrl(item.photo)}" class="item-photo" style="cursor:pointer;" alt="${item.name}" onclick='openPhotoModal(${JSON.stringify(item.photo)}, ${JSON.stringify(item.name)})'>` : ""}
      </div>
      <div class="row-actions"><button type="button" class="btn btn-secondary btn-sm" onclick="deleteItem('${item.id}')">Retirer</button></div>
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
  renderAdminAnomalies();
  renderAnomalyAlertBanner();
}

function saveAnomNote(id) {
  const a = db.anomalies.find(x => x.id === id);
  if (!a) return;
  a.adminNote = (document.getElementById(`anomNote_${id}`)?.value || "").trim();
  saveDB();
  toast("Note enregistrée");
}

function renderAdminAnomalies() {
  const filter = document.getElementById("anomFilterStatus")?.value || "ALL";
  const wrap = document.getElementById("adminAnomList");
  if (!wrap) return;
  const list = filter === "ALL" ? db.anomalies : db.anomalies.filter(a => a.status === filter);
  if (!list.length) { wrap.innerHTML = `<div class="empty-state"><strong>Aucune anomalie</strong></div>`; return; }
  wrap.innerHTML = list.map(a => {
    const bClass = a.status === "Géré" ? "badge-ok" : a.status === "En cours" ? "badge-warn" : "badge-bad";
    return `
      <div class="item-row">
        <div class="item-head">
          <div>
            <strong>${a.itemName}</strong> <span class="badge ${bClass}">${a.status}</span>
            <div class="item-meta">${a.engin} • ${a.zone} • ${a.source} • ${formatDate(a.date)} (${a.agent})</div>
            <p style="margin:6px 0 0;">${a.comment}</p>
          </div>
          ${a.photo ? `<img src="${normalizePhotoUrl(a.photo)}" class="item-photo" style="cursor:pointer;" alt="Photo" onclick='openPhotoModal(${JSON.stringify(a.photo)}, ${JSON.stringify(a.itemName)})'>` : ""}
        </div>
        <div class="anom-followup">
          <textarea id="anomNote_${a.id}" placeholder="Note de suivi...">${a.adminNote || ""}</textarea>
          <div class="row-actions">
            <button type="button" class="btn btn-red btn-sm anom-status-btn ${a.status === "À faire" ? "is-selected" : ""}" onclick="setAnomStatus('${a.id}','À faire')">À faire</button>
            <button type="button" class="btn btn-secondary btn-sm anom-status-btn ${a.status === "En cours" ? "is-selected" : ""}" onclick="setAnomStatus('${a.id}','En cours')">En cours</button>
            <button type="button" class="btn btn-ok btn-sm anom-status-btn ${a.status === "Géré" ? "is-selected" : ""}" onclick="setAnomStatus('${a.id}','Géré')">Géré</button>
            <button type="button" class="btn btn-primary btn-sm" onclick="saveAnomNote('${a.id}')">Enregistrer note</button>
          </div>
        </div>
      </div>
    `;
  }).join("");
}

function setItemStatut(id, statut) {
  const item = db.items.find(i => i.id === id);
  if (!item) return;
  const restricted = !["Présent", "Hôpital"].includes(statut);
  if (restricted && !isAdmin) { toast("Réservé à l'Admin"); return; }
  if (!isAdmin && !isHospitalEligible(item)) { toast("Uniquement attelles et MID sur le terrain"); return; }
  item.statut = statut;
  item.statutNote = (document.getElementById(`suiviNote_${id}`)?.value || "").trim();
  item.statutDate = new Date().toISOString();
  saveDB();
  renderAdminSuivi();
}

function renderAdminSuivi() {
  const wrap = document.getElementById("adminSuiviList");
  if (!wrap) return;
  const filter = document.getElementById("suiviFilterStatut")?.value || "ABSENT";
  const list = db.items.filter(i => filter === "ALL" ? true : (i.statut || "Présent") !== "Présent");
  if (!list.length) { wrap.innerHTML = `<div class="empty-state"><strong>Tout est présent</strong></div>`; return; }
  wrap.innerHTML = list.map(i => {
    const s = i.statut || "Présent";
    return `
      <div class="item-row">
        <strong>${i.name}</strong> <span class="badge ${s === "Présent" ? "badge-ok" : "badge-warn"}">${s}</span>
        <div class="item-meta">${i.engin} • ${i.zone}${i.statutDate ? ` • ${formatDate(i.statutDate)}` : ""}</div>
        <input id="suiviNote_${i.id}" type="text" value="${i.statutNote || ""}" placeholder="Précision (hôpital, atelier...)">
        <div class="row-actions">
          <button type="button" class="btn btn-ok btn-sm" onclick="setItemStatut('${i.id}','Présent')">Présent</button>
          <button type="button" class="btn btn-primary btn-sm" onclick="setItemStatut('${i.id}','Hôpital')">Hôpital</button>
          <button type="button" class="btn btn-secondary btn-sm" onclick="setItemStatut('${i.id}','En réparation')">Réparation</button>
          <button type="button" class="btn btn-secondary btn-sm" onclick="setItemStatut('${i.id}','En révision')">Révision</button>
        </div>
      </div>
    `;
  }).join("");
}

function renderAdminHistory() {
  const wrap = document.getElementById("adminHistList");
  if (!wrap) return;
  wrap.innerHTML = db.checks.length ? db.checks.slice(0, 80).map(c => `
    <div class="item-row">
      <strong>${c.itemName}</strong> <span class="badge ${c.status === "OK" ? "badge-ok" : "badge-bad"}">${c.status}</span>
      <div class="item-meta">${c.engin} • ${c.zone} • ${formatDate(c.date)} • ${c.agent}</div>
      ${c.qty ? `<div class="item-meta">${c.qty}</div>` : ""}
    </div>
  `).join("") : `<div class="empty-state"><strong>Aucune vérification</strong></div>`;
}

function populateAdminEnginSelects() {
  const engins = getEnginsList();
  const addSel = document.getElementById("addEngin");
  if (addSel) addSel.innerHTML = engins.map(e => `<option value="${e}">${e}</option>`).join("");
  const filterSel = document.getElementById("invFilterEngin");
  if (filterSel) filterSel.innerHTML = `<option value="ALL">Tous les engins</option>` + engins.map(e => `<option value="${e}">${e}</option>`).join("");
}

function addEngin() {
  const input = document.getElementById("newEnginName");
  const nom = (input?.value || "").trim();
  if (!nom) return;
  db.engins = Array.isArray(db.engins) ? db.engins : [];
  if (db.engins.some(e => String(e.nom || "").toLowerCase() === nom.toLowerCase())) { toast("Déjà présent"); return; }
  db.engins.push({ id: uid(), nom, actif: true, ordre: db.engins.length + 1 });
  input.value = "";
  saveDB();
  renderAdminEngins();
  populateAdminEnginSelects();
}

function toggleEnginActif(id) {
  const engin = (db.engins || []).find(e => e.id === id);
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
  wrap.innerHTML = list.map(e => `<div class="engin-line"><strong>${e.nom}</strong><button type="button" class="btn btn-secondary btn-sm" onclick="toggleEnginActif('${e.id}')">${isEnginActif(e.actif) ? "Désactiver" : "Activer"}</button></div>`).join("");
}

function updatePin() {
  const input = document.getElementById("newPinInput");
  const np = (input?.value || "").trim();
  if (np.length < 4) { toast("4 caractères minimum"); return; }
  db.adminPin = np;
  input.value = "";
  saveDB();
  toast("PIN mis à jour");
}

// --- 5. Exports & initialisation ---
function downloadFile(filename, content, type) {
  const a = document.createElement("a");
  a.href = URL.createObjectURL(new Blob([content], { type }));
  a.download = filename;
  a.click();
}

function exportJSON() { downloadFile(`sauvegarde_caserne_${new Date().toISOString().slice(0, 10)}.json`, JSON.stringify(db, null, 2), "application/json"); }
function exportCSV() {
  const rows = [["Engin", "Zone", "Matériel", "Statut", "Dernière vérif"]];
  db.items.forEach(i => rows.push([i.engin, i.zone, i.name, i.statut || "Présent", formatDate(i.lastCheck)]));
  downloadFile(`inventaire_caserne_${new Date().toISOString().slice(0, 10)}.csv`, "\uFEFF" + rows.map(r => r.map(v => `"${String(v ?? "").replace(/"/g, '""')}"`).join(";")).join("\n"), "text/csv;charset=utf-8;");
}

function importJSON(e) {
  const file = e.target.files?.[0];
  if (!file) return;
  const reader = new FileReader();
  reader.onload = () => {
    try {
      const parsed = JSON.parse(reader.result);
      if (Array.isArray(parsed.items)) { db = { ...structuredClone(defaultData), ...parsed }; saveDB(); switchAdminTab("dash"); }
    } catch { toast("Fichier invalide"); }
  };
  reader.readAsText(file);
}

document.addEventListener("DOMContentLoaded", () => {
  if (document.getElementById("enginsList")) renderEnginsList();
  const params = new URLSearchParams(window.location.search);
  if (params.get("mode") === "alerte" && document.getElementById("anomalyForm")) openHorsVerifFlow();
  syncFromCloud(false);
});// ==========================================================================
// Logique applicative — Médias, Terrain (véhicule, vérif, hôpital), Admin
// ==========================================================================

// --- 1. Médias & modale photo ---
function openPhotoModal(url, title = "Photo") {
  const clean = normalizePhotoUrl(url);
  if (!clean) return;
  const modal = document.getElementById("photoModal");
  const imgEl = document.getElementById("photoModalImg");
  if (!modal || !imgEl) return;
  const titleEl = document.getElementById("photoModalTitle");
  const link = document.getElementById("photoModalLink");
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

document.addEventListener("keydown", (e) => { if (e.key === "Escape") closePhotoModal(); });

async function compressPhoto(fileInput, maxSide = 520, quality = 0.52, maxChars = 42000) {
  const file = fileInput?.files?.[0];
  if (!file) return "";
  const dataUrl = await new Promise((resolve) => {
    const reader = new FileReader();
    reader.onload = e => resolve(e.target.result || "");
    reader.readAsDataURL(file);
  });
  const img = await new Promise((resolve) => {
    const image = new Image();
    image.onload = () => resolve(image);
    image.onerror = () => resolve(null);
    image.src = dataUrl;
  });
  if (!img) return "";

  let side = maxSide, q = quality, result = "";
  for (let i = 0; i < 5; i++) {
    const canvas = document.createElement("canvas");
    let w = img.width, h = img.height;
    if (w > side || h > side) {
      if (w > h) { h = Math.round((h * side) / w); w = side; }
      else { w = Math.round((w * side) / h); h = side; }
    }
    canvas.width = w; canvas.height = h;
    canvas.getContext("2d").drawImage(img, 0, 0, w, h);
    result = canvas.toDataURL("image/jpeg", q);
    if (result.length <= maxChars) break;
    side = Math.round(side * 0.78);
    q = Math.max(0.28, q - 0.08);
  }
  toast(`Photo compressée (~${Math.round((result.length * 0.75) / 1024)} Ko)`);
  return result;
}

// --- 2. Thèmes engins & mode terrain ---
function enginSlug(engin) { return String(engin || "").trim().toLowerCase().replace(/[^a-z0-9]+/g, "-"); }

function applyEnginTheme(engin) {
  const slug = enginSlug(engin);
  [document.body, document.getElementById("terrainVerif"), document.querySelector("main.container")].forEach((el) => {
    if (!el) return;
    if (slug) el.dataset.engin = slug;
    else delete el.dataset.engin;
  });
}

function renderEnginsList() {
  const wrap = document.getElementById("enginsList");
  if (!wrap) return;
  wrap.innerHTML = getEnginsList().map(e =>
    `<button type="button" class="btn engin-choice" data-engin="${enginSlug(e)}" onclick="openTerrainEngin('${e}')">${e}</button>`
  ).join("");
}

function openTerrainEngin(engin) {
  currentVerifEngin = engin;
  applyEnginTheme(engin);
  document.getElementById("terrainEngins")?.classList.add("hidden");
  document.getElementById("anomalyModal")?.classList.add("hidden");
  document.getElementById("terrainVerif")?.classList.remove("hidden");
  const title = document.getElementById("verifTitle");
  if (title) title.textContent = `Vérification — ${engin}`;

  const wrap = document.getElementById("verifItems");
  if (!wrap) return;

  // Attelles & MID gérables par tout le monde (dépôt hôpital / récupération)
  const hospitalItems = db.items.filter(i => i.engin === engin && isHospitalEligible(i));
  // Exclusion automatique de la vérif dès que le matériel n'est pas "Présent"
  const checkItems = db.items.filter(i => i.engin === engin && (!i.statut || i.statut === "Présent"));

  const hospitalBlock = hospitalItems.length ? `
    <div class="card hospital-card">
      <h3 style="margin-top:0;">Pharmacie / Hôpital (Attelles &amp; MID)</h3>
      ${hospitalItems.map(item => {
        const s = item.statut || "Présent";
        const isHosp = s === "Hôpital";
        return `
          <div class="item-row">
            <div class="item-head">
              <div>
                <strong>${item.name}</strong>
                <span class="badge ${isHosp ? "badge-blue" : "badge-ok"}">${s}</span>
                <div class="item-meta">${item.zone}${item.statutNote ? ` • ${item.statutNote}` : ""}</div>
              </div>
            </div>
            <input id="hospNote_${item.id}" type="text" placeholder="Ex : Déposé à l'hôpital / Récupéré..." value="${item.statutNote || ""}">
            <div class="row-actions">
              <button type="button" class="btn btn-primary btn-sm" onclick="toggleHospitalItem('${item.id}','Hôpital')">Déposer à l'hôpital</button>
              <button type="button" class="btn btn-ok btn-sm" onclick="toggleHospitalItem('${item.id}','Présent')">Récupéré</button>
            </div>
          </div>
        `;
      }).join("")}
    </div>
  ` : "";

  const vehiculeBlock = `
    <div class="card vehicule-card">
      <h3 style="margin-top:0;">Contrôle véhicule — ${engin}</h3>
      <div class="grid-2">
        <div><label for="vehCarburant">Carburant</label><select id="vehCarburant"><option>Plein (4/4)</option><option>3/4</option><option>1/2</option><option>1/4</option><option>Réserve</option></select></div>
        <div><label for="vehNiveaux">Niveaux</label><select id="vehNiveaux"><option>OK</option><option>À compléter</option><option>Anomalie</option></select></div>
        <div><label for="vehEclairage">Éclairage (phares, clignotants, warning)</label><select id="vehEclairage"><option>OK</option><option value="Défaut">Défaut constaté</option></select></div>
        <div><label for="vehGyro">Gyrophares &amp; 2-tons</label><select id="vehGyro"><option>OK</option><option value="Défaut">Défaut constaté</option></select></div>
      </div>
      <label for="vehComment">Remarque véhicule (optionnel)</label>
      <textarea id="vehComment" placeholder="Ampoule, appoint, bruit..."></textarea>
      <button type="button" class="btn btn-primary btn-block btn-sm" onclick="saveVehiculeCheck('${engin}')">Valider le contrôle véhicule</button>
    </div>
  `;

  const itemsHtml = checkItems.length ? checkItems.map(item => {
    const showPressure = isAriItem(item);
    const showQty = item.type === "quantite";
    return `
      <div class="item-row" id="vcard_${item.id}">
        <div class="item-head">
          <div>
            <strong>${item.name}</strong>
            <div class="item-meta">${item.zone} • ${item.freq} • Dernière vérif : ${formatDate(item.lastCheck)}${showQty ? ` • Attendu : ${item.expectedQty}` : ""}</div>
          </div>
          ${item.photo ? `<img src="${normalizePhotoUrl(item.photo)}" class="item-photo" style="cursor:pointer;" alt="${item.name}" onclick='openPhotoModal(${JSON.stringify(item.photo)}, ${JSON.stringify(item.name)})'>` : ""}
        </div>
        <div class="grid-2">
          <div><label for="res_${item.id}">État</label><select id="res_${item.id}" onchange="toggleAnomBox('${item.id}')"><option value="OK">OK</option><option value="Anomalie">Anomalie / Absent</option></select></div>
          ${showPressure ? `<div><label for="bar_${item.id}">Pression (bars) — ARI</label><input type="number" id="bar_${item.id}" min="0" max="400" placeholder="Ex : 300"></div>` : ""}
          ${showQty ? `<div><label for="qty_${item.id}">Quantité constatée</label><input type="number" id="qty_${item.id}" value="${item.expectedQty}" min="0"></div>` : ""}
        </div>
        <div id="anomBox_${item.id}" class="hidden">
          <label for="com_${item.id}">Motif</label>
          <textarea id="com_${item.id}" placeholder="Défaut, manque..."></textarea>
          <label for="pho_${item.id}">Photo (optionnel)</label>
          <input type="file" id="pho_${item.id}" accept="image/*" capture="environment">
        </div>
        <button type="button" class="btn btn-ok btn-block btn-sm" onclick="saveVerif('${item.id}')">Valider</button>
      </div>
    `;
  }).join("") : `<div class="empty-state"><strong>Aucun matériel disponible à vérifier</strong><span class="muted">Tout est vérifié ou hors engin (hôpital / atelier).</span></div>`;

  wrap.innerHTML = `
    <div class="card" style="margin-bottom:12px;">
      <label for="verifAgent">Agent / Vérificateur</label>
      <input id="verifAgent" type="text" placeholder="Ex : Dupont">
    </div>
    ${hospitalBlock}
    ${vehiculeBlock}
    ${itemsHtml}
  `;
}

function closeVerif() {
  currentVerifEngin = "";
  applyEnginTheme("");
  document.getElementById("terrainVerif")?.classList.add("hidden");
  document.getElementById("terrainEngins")?.classList.remove("hidden");
}

function toggleAnomBox(id) {
  const val = document.getElementById(`res_${id}`)?.value;
  document.getElementById(`anomBox_${id}`)?.classList.toggle("hidden", val !== "Anomalie");
}

function toggleHospitalItem(itemId, statut) {
  if (!["Présent", "Hôpital"].includes(statut)) return;
  const item = db.items.find(i => i.id === itemId);
  if (!item || !isHospitalEligible(item)) return;
  const noteEl = document.getElementById(`hospNote_${itemId}`);
  item.statut = statut;
  item.statutNote = noteEl ? noteEl.value.trim() : (item.statutNote || "");
  item.statutDate = new Date().toISOString();
  saveDB();
  toast(statut === "Hôpital" ? `${item.name} noté à l'hôpital` : `${item.name} récupéré`);
  if (currentVerifEngin) openTerrainEngin(currentVerifEngin);
}

function saveVehiculeCheck(engin) {
  const agent = document.getElementById("verifAgent")?.value.trim() || "Non précisé";
  const carburant = document.getElementById("vehCarburant")?.value || "";
  const niveaux = document.getElementById("vehNiveaux")?.value || "OK";
  const eclairage = document.getElementById("vehEclairage")?.value || "OK";
  const gyro = document.getElementById("vehGyro")?.value || "OK";
  const comment = document.getElementById("vehComment")?.value.trim() || "";
  const hasIssue = niveaux !== "OK" || eclairage !== "OK" || gyro !== "OK" || carburant === "Réserve";
  const now = new Date().toISOString();

  db.checks.unshift({
    id: uid(), date: now, agent, engin, zone: "Véhicule", itemId: null,
    itemName: `Contrôle véhicule (${carburant})`, status: hasIssue ? "Anomalie" : "OK",
    pressure: null, qty: `Niveaux: ${niveaux} | Éclairage: ${eclairage} | Gyro: ${gyro}`, source: "Véhicule"
  });

  if (hasIssue) {
    db.anomalies.unshift({
      id: uid(), date: now, agent, engin, zone: "Véhicule", itemId: null,
      itemName: `Véhicule ${engin}`,
      comment: comment || `Carburant: ${carburant}, Niveaux: ${niveaux}, Éclairage: ${eclairage}, Gyro: ${gyro}`,
      photo: "", source: "Véhicule", status: "À faire"
    });
  }
  saveDB();
  toast(hasIssue ? "Contrôle enregistré + anomalie créée" : `Véhicule ${engin} OK`);
}

async function saveVerif(itemId) {
  const item = db.items.find(i => i.id === itemId);
  if (!item) return;
  const agent = document.getElementById("verifAgent")?.value.trim() || "Non précisé";
  const status = document.getElementById(`res_${itemId}`)?.value || "OK";
  const pressure = document.getElementById(`bar_${itemId}`)?.value ?? null;
  const qty = document.getElementById(`qty_${itemId}`)?.value ?? null;
  const now = new Date().toISOString();

  item.lastCheck = now;
  db.checks.unshift({ id: uid(), date: now, agent, engin: item.engin, zone: item.zone, itemId: item.id, itemName: item.name, status, pressure, qty, source: "Vérification" });

  if (status === "Anomalie") {
    const comment = (document.getElementById(`com_${itemId}`)?.value || "").trim() || "Anomalie signalée en vérification";
    const photo = await compressPhoto(document.getElementById(`pho_${itemId}`));
    db.anomalies.unshift({ id: uid(), date: now, agent, engin: item.engin, zone: item.zone, itemId: item.id, itemName: item.name, comment, photo, source: "Vérification", status: "À faire" });
  }
  saveDB();
  toast(`Enregistré : ${item.name}`);
  if (currentVerifEngin) openTerrainEngin(currentVerifEngin);
}

// --- 3. Signalement hors vérif ---
function openHorsVerifFlow() {
  document.getElementById("terrainEngins")?.classList.add("hidden");
  document.getElementById("terrainVerif")?.classList.add("hidden");
  const modal = document.getElementById("anomalyModal");
  const form = document.getElementById("anomalyForm");
  if (!modal || !form) return;

  const engins = getEnginsList();
  form.innerHTML = `
    <label for="hvAgent">Agent</label>
    <input id="hvAgent" type="text" placeholder="Ex : Dupont">
    <div class="grid-2">
      <div><label for="hvEngin">Engin</label><select id="hvEngin" onchange="populateHvZones()">${engins.map(e => `<option value="${e}">${e}</option>`).join("")}</select></div>
      <div><label for="hvZone">Zone</label><select id="hvZone" onchange="populateHvItems()"></select></div>
    </div>
    <label for="hvItem">Matériel</label>
    <select id="hvItem"></select>
    <label for="hvComment">Motif</label>
    <textarea id="hvComment" placeholder="Décrivez le défaut ou le manque..."></textarea>
    <label for="hvPhoto">Photo (optionnel)</label>
    <input id="hvPhoto" type="file" accept="image/*" capture="environment">
    <button type="submit" class="btn btn-red btn-block">Transmettre l'anomalie</button>
  `;
  modal.classList.remove("hidden");
  populateHvZones();
}

function closeAnomalyModal() {
  document.getElementById("anomalyModal")?.classList.add("hidden");
  document.getElementById("terrainEngins")?.classList.remove("hidden");
}

function populateHvZones() {
  const engin = document.getElementById("hvEngin")?.value || "";
  const zoneEl = document.getElementById("hvZone");
  if (!zoneEl) return;
  const zones = [...new Set(db.items.filter(i => i.engin === engin).map(i => i.zone))];
  zoneEl.innerHTML = (zones.length ? zones : ["Général"]).map(z => `<option value="${z}">${z}</option>`).join("");
  populateHvItems();
}

function populateHvItems() {
  const engin = document.getElementById("hvEngin")?.value || "";
  const zone = document.getElementById("hvZone")?.value || "Général";
  const itemEl = document.getElementById("hvItem");
  if (!itemEl) return;
  const items = db.items.filter(i => i.engin === engin && i.zone === zone);
  itemEl.innerHTML = items.map(i => `<option value="${i.id}">${i.name}</option>`).join("") + `<option value="AUTRE">Autre matériel</option>`;
}

async function submitHorsVerif() {
  const comment = (document.getElementById("hvComment")?.value || "").trim();
  if (!comment) { toast("Indiquez le motif"); return; }
  const agent = (document.getElementById("hvAgent")?.value || "").trim() || "Non précisé";
  const engin = document.getElementById("hvEngin")?.value || "";
  const zone = document.getElementById("hvZone")?.value || "Général";
  const itemId = document.getElementById("hvItem")?.value || "AUTRE";
  const found = db.items.find(i => i.id === itemId);
  const photo = await compressPhoto(document.getElementById("hvPhoto"));

  db.anomalies.unshift({
    id: uid(), date: new Date().toISOString(), agent, engin, zone,
    itemId: found ? found.id : null, itemName: found ? found.name : "Autre matériel",
    comment, photo, source: "Hors vérif", status: "À faire"
  });
  saveDB();
  toast("Anomalie transmise");
  closeAnomalyModal();
}

// --- 4. Administration, anomalies & suivi ---
function unlockAdmin() {
  const val = (document.getElementById("adminPinInput")?.value || "").trim();
  if (val === String(db.adminPin)) {
    isAdmin = true;
    document.getElementById("adminLock")?.classList.add("hidden");
    document.getElementById("adminPanel")?.classList.remove("hidden");
    switchAdminTab("dash");
  } else toast("Code PIN incorrect");
}

function switchAdminTab(tab) {
  renderAnomalyAlertBanner();
  document.querySelectorAll(".chip").forEach(c => c.classList.toggle("active", c.dataset.tab === tab));
  ["dash", "inv", "anom", "suivi", "hist", "engins", "save"].forEach(t => {
    document.getElementById("admin" + t.charAt(0).toUpperCase() + t.slice(1))?.classList.toggle("hidden", t !== tab);
  });
  if (tab === "dash") renderAdminDash();
  if (tab === "inv") { populateAdminEnginSelects(); renderAdminInventory(); }
  if (tab === "anom") renderAdminAnomalies();
  if (tab === "suivi") renderAdminSuivi();
  if (tab === "hist") renderAdminHistory();
  if (tab === "engins") renderAdminEngins();
}

function getOpenAnomaliesCount() { return (db.anomalies || []).filter(a => a.status === "À faire").length; }

function renderAnomalyAlertBanner() {
  const wrap = document.getElementById("anomAlertBanner");
  if (!wrap) return;
  const count = getOpenAnomaliesCount();
  if (!count) { wrap.classList.add("hidden"); wrap.innerHTML = ""; return; }
  wrap.classList.remove("hidden");
  wrap.innerHTML = `<div class="alert-banner"><div><strong>⚠️ ${count} anomalie(s) à traiter</strong><div class="muted">Action requise.</div></div><button type="button" class="btn btn-red btn-sm" onclick="switchAdminTab('anom')">Voir les anomalies</button></div>`;
}

function renderAdminDash() {
  renderAnomalyAlertBanner();
  const statsEl = document.getElementById("adminStats");
  const sumEl = document.getElementById("adminEnginSummary");
  const openAnom = db.anomalies.filter(a => a.status !== "Géré").length;
  if (statsEl) statsEl.innerHTML = `<div class="stat-box"><strong>${db.items.length}</strong><span>Matériels</span></div><div class="stat-box"><strong>${openAnom}</strong><span>À traiter</span></div><div class="stat-box"><strong>${db.checks.length}</strong><span>Vérifs</span></div>`;
  if (sumEl) {
    sumEl.innerHTML = getEnginsList().map(e => {
      const count = db.items.filter(i => i.engin === e).length;
      const anom = db.anomalies.filter(a => a.engin === e && a.status !== "Géré").length;
      return `<div class="engin-line"><strong>${e}</strong><span class="muted">${count} matériel(s) • ${anom > 0 ? `<span class="badge badge-bad">${anom} anomalie(s)</span>` : `<span class="badge badge-ok">RAS</span>`}</span></div>`;
    }).join("");
  }
}

function autoCheckAri() {
  if (/\bari\b/i.test(document.getElementById("addName")?.value || "")) {
    const el = document.getElementById("addType");
    if (el) { el.value = "pression"; toggleAddTypeFields(); }
  }
}

function toggleAddTypeFields() { document.getElementById("addQtyWrap")?.classList.toggle("hidden", document.getElementById("addType")?.value !== "quantite"); }

async function addItem() {
  const name = (document.getElementById("addName")?.value || "").trim();
  if (!name) { toast("Nom requis"); return; }
  const photo = await compressPhoto(document.getElementById("addPhoto"));
  db.items.unshift({
    id: uid(),
    engin: document.getElementById("addEngin")?.value || "",
    zone: (document.getElementById("addZone")?.value || "").trim() || "Général",
    name,
    type: document.getElementById("addType")?.value || "unitaire",
    expectedQty: parseInt(document.getElementById("addQty")?.value, 10) || 1,
    freq: document.getElementById("addFreq")?.value || "Hebdomadaire",
    photo, lastCheck: null, statut: "Présent", statutNote: "", statutDate: null
  });
  saveDB();
  toast("Ajouté à l'inventaire");
  renderAdminInventory();
}

function deleteItem(id) {
  if (!isAdmin || !confirm("Retirer ce matériel de l'inventaire ?")) return;
  db.items = db.items.filter(i => i.id !== id);
  saveDB();
  renderAdminInventory();
}

function renderAdminInventory() {
  const filter = document.getElementById("invFilterEngin")?.value || "ALL";
  const query = (document.getElementById("invSearchInput")?.value || "").trim().toLowerCase();
  const wrap = document.getElementById("adminInvList");
  if (!wrap) return;
  const list = db.items.filter(i => (filter === "ALL" || i.engin === filter) && (!query || `${i.name} ${i.zone} ${i.engin}`.toLowerCase().includes(query)));
  if (!list.length) { wrap.innerHTML = `<div class="empty-state"><strong>Aucun résultat</strong></div>`; return; }
  wrap.innerHTML = list.map(item => `
    <div class="item-row">
      <div class="item-head">
        <div>
          <strong>${item.name}</strong> <span class="badge badge-blue">${item.statut || "Présent"}</span>
          <div class="item-meta">${item.engin} • ${item.zone} • ${item.freq} • Dernière vérif : ${formatDate(item.lastCheck)}</div>
        </div>
        ${item.photo ? `<img src="${normalizePhotoUrl(item.photo)}" class="item-photo" style="cursor:pointer;" alt="${item.name}" onclick='openPhotoModal(${JSON.stringify(item.photo)}, ${JSON.stringify(item.name)})'>` : ""}
      </div>
      <div class="row-actions"><button type="button" class="btn btn-secondary btn-sm" onclick="deleteItem('${item.id}')">Retirer</button></div>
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
  renderAdminAnomalies();
  renderAnomalyAlertBanner();
}

function saveAnomNote(id) {
  const a = db.anomalies.find(x => x.id === id);
  if (!a) return;
  a.adminNote = (document.getElementById(`anomNote_${id}`)?.value || "").trim();
  saveDB();
  toast("Note enregistrée");
}

function renderAdminAnomalies() {
  const filter = document.getElementById("anomFilterStatus")?.value || "ALL";
  const wrap = document.getElementById("adminAnomList");
  if (!wrap) return;
  const list = filter === "ALL" ? db.anomalies : db.anomalies.filter(a => a.status === filter);
  if (!list.length) { wrap.innerHTML = `<div class="empty-state"><strong>Aucune anomalie</strong></div>`; return; }
  wrap.innerHTML = list.map(a => {
    const bClass = a.status === "Géré" ? "badge-ok" : a.status === "En cours" ? "badge-warn" : "badge-bad";
    return `
      <div class="item-row">
        <div class="item-head">
          <div>
            <strong>${a.itemName}</strong> <span class="badge ${bClass}">${a.status}</span>
            <div class="item-meta">${a.engin} • ${a.zone} • ${a.source} • ${formatDate(a.date)} (${a.agent})</div>
            <p style="margin:6px 0 0;">${a.comment}</p>
          </div>
          ${a.photo ? `<img src="${normalizePhotoUrl(a.photo)}" class="item-photo" style="cursor:pointer;" alt="Photo" onclick='openPhotoModal(${JSON.stringify(a.photo)}, ${JSON.stringify(a.itemName)})'>` : ""}
        </div>
        <div class="anom-followup">
          <textarea id="anomNote_${a.id}" placeholder="Note de suivi...">${a.adminNote || ""}</textarea>
          <div class="row-actions">
            <button type="button" class="btn btn-red btn-sm anom-status-btn ${a.status === "À faire" ? "is-selected" : ""}" onclick="setAnomStatus('${a.id}','À faire')">À faire</button>
            <button type="button" class="btn btn-secondary btn-sm anom-status-btn ${a.status === "En cours" ? "is-selected" : ""}" onclick="setAnomStatus('${a.id}','En cours')">En cours</button>
            <button type="button" class="btn btn-ok btn-sm anom-status-btn ${a.status === "Géré" ? "is-selected" : ""}" onclick="setAnomStatus('${a.id}','Géré')">Géré</button>
            <button type="button" class="btn btn-primary btn-sm" onclick="saveAnomNote('${a.id}')">Enregistrer note</button>
          </div>
        </div>
      </div>
    `;
  }).join("");
}

function setItemStatut(id, statut) {
  const item = db.items.find(i => i.id === id);
  if (!item) return;
  const restricted = !["Présent", "Hôpital"].includes(statut);
  if (restricted && !isAdmin) { toast("Réservé à l'Admin"); return; }
  if (!isAdmin && !isHospitalEligible(item)) { toast("Uniquement attelles et MID sur le terrain"); return; }
  item.statut = statut;
  item.statutNote = (document.getElementById(`suiviNote_${id}`)?.value || "").trim();
  item.statutDate = new Date().toISOString();
  saveDB();
  renderAdminSuivi();
}

function renderAdminSuivi() {
  const wrap = document.getElementById("adminSuiviList");
  if (!wrap) return;
  const filter = document.getElementById("suiviFilterStatut")?.value || "ABSENT";
  const list = db.items.filter(i => filter === "ALL" ? true : (i.statut || "Présent") !== "Présent");
  if (!list.length) { wrap.innerHTML = `<div class="empty-state"><strong>Tout est présent</strong></div>`; return; }
  wrap.innerHTML = list.map(i => {
    const s = i.statut || "Présent";
    return `
      <div class="item-row">
        <strong>${i.name}</strong> <span class="badge ${s === "Présent" ? "badge-ok" : "badge-warn"}">${s}</span>
        <div class="item-meta">${i.engin} • ${i.zone}${i.statutDate ? ` • ${formatDate(i.statutDate)}` : ""}</div>
        <input id="suiviNote_${i.id}" type="text" value="${i.statutNote || ""}" placeholder="Précision (hôpital, atelier...)">
        <div class="row-actions">
          <button type="button" class="btn btn-ok btn-sm" onclick="setItemStatut('${i.id}','Présent')">Présent</button>
          <button type="button" class="btn btn-primary btn-sm" onclick="setItemStatut('${i.id}','Hôpital')">Hôpital</button>
          <button type="button" class="btn btn-secondary btn-sm" onclick="setItemStatut('${i.id}','En réparation')">Réparation</button>
          <button type="button" class="btn btn-secondary btn-sm" onclick="setItemStatut('${i.id}','En révision')">Révision</button>
        </div>
      </div>
    `;
  }).join("");
}

function renderAdminHistory() {
  const wrap = document.getElementById("adminHistList");
  if (!wrap) return;
  wrap.innerHTML = db.checks.length ? db.checks.slice(0, 80).map(c => `
    <div class="item-row">
      <strong>${c.itemName}</strong> <span class="badge ${c.status === "OK" ? "badge-ok" : "badge-bad"}">${c.status}</span>
      <div class="item-meta">${c.engin} • ${c.zone} • ${formatDate(c.date)} • ${c.agent}</div>
      ${c.qty ? `<div class="item-meta">${c.qty}</div>` : ""}
    </div>
  `).join("") : `<div class="empty-state"><strong>Aucune vérification</strong></div>`;
}

function populateAdminEnginSelects() {
  const engins = getEnginsList();
  const addSel = document.getElementById("addEngin");
  if (addSel) addSel.innerHTML = engins.map(e => `<option value="${e}">${e}</option>`).join("");
  const filterSel = document.getElementById("invFilterEngin");
  if (filterSel) filterSel.innerHTML = `<option value="ALL">Tous les engins</option>` + engins.map(e => `<option value="${e}">${e}</option>`).join("");
}

function addEngin() {
  const input = document.getElementById("newEnginName");
  const nom = (input?.value || "").trim();
  if (!nom) return;
  db.engins = Array.isArray(db.engins) ? db.engins : [];
  if (db.engins.some(e => String(e.nom || "").toLowerCase() === nom.toLowerCase())) { toast("Déjà présent"); return; }
  db.engins.push({ id: uid(), nom, actif: true, ordre: db.engins.length + 1 });
  input.value = "";
  saveDB();
  renderAdminEngins();
  populateAdminEnginSelects();
}

function toggleEnginActif(id) {
  const engin = (db.engins || []).find(e => e.id === id);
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
  wrap.innerHTML = list.map(e => `<div class="engin-line"><strong>${e.nom}</strong><button type="button" class="btn btn-secondary btn-sm" onclick="toggleEnginActif('${e.id}')">${isEnginActif(e.actif) ? "Désactiver" : "Activer"}</button></div>`).join("");
}

function updatePin() {
  const input = document.getElementById("newPinInput");
  const np = (input?.value || "").trim();
  if (np.length < 4) { toast("4 caractères minimum"); return; }
  db.adminPin = np;
  input.value = "";
  saveDB();
  toast("PIN mis à jour");
}

// --- 5. Exports & initialisation ---
function downloadFile(filename, content, type) {
  const a = document.createElement("a");
  a.href = URL.createObjectURL(new Blob([content], { type }));
  a.download = filename;
  a.click();
}

function exportJSON() { downloadFile(`sauvegarde_caserne_${new Date().toISOString().slice(0, 10)}.json`, JSON.stringify(db, null, 2), "application/json"); }
function exportCSV() {
  const rows = [["Engin", "Zone", "Matériel", "Statut", "Dernière vérif"]];
  db.items.forEach(i => rows.push([i.engin, i.zone, i.name, i.statut || "Présent", formatDate(i.lastCheck)]));
  downloadFile(`inventaire_caserne_${new Date().toISOString().slice(0, 10)}.csv`, "\uFEFF" + rows.map(r => r.map(v => `"${String(v ?? "").replace(/"/g, '""')}"`).join(";")).join("\n"), "text/csv;charset=utf-8;");
}

function importJSON(e) {
  const file = e.target.files?.[0];
  if (!file) return;
  const reader = new FileReader();
  reader.onload = () => {
    try {
      const parsed = JSON.parse(reader.result);
      if (Array.isArray(parsed.items)) { db = { ...structuredClone(defaultData), ...parsed }; saveDB(); switchAdminTab("dash"); }
    } catch { toast("Fichier invalide"); }
  };
  reader.readAsText(file);
}

document.addEventListener("DOMContentLoaded", () => {
  if (document.getElementById("enginsList")) renderEnginsList();
  const params = new URLSearchParams(window.location.search);
  if (params.get("mode") === "alerte" && document.getElementById("anomalyForm")) openHorsVerifFlow();
  syncFromCloud(false);
});
