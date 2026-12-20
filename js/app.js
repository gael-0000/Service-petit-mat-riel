// ==========================================================================
// Logique applicative — Sécurité HTML, Terrain (véhicule, vérif, hôpital), Admin
// ==========================================================================

const AGENT_STORAGE_KEY = `${STORAGE_KEY}_last_agent`;
const PIN_LOCK_KEY = `${STORAGE_KEY}_pin_lock_until`;
const PIN_FAIL_KEY = `${STORAGE_KEY}_pin_fails`;

let isSubmitting = false;

// --- 0. Sécurité HTML & helpers ---
function escapeHtml(str) {
  return String(str ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function getLastAgent() {
  return localStorage.getItem(AGENT_STORAGE_KEY) || "";
}

function saveLastAgent(name) {
  const clean = String(name || "").trim();
  if (clean) localStorage.setItem(AGENT_STORAGE_KEY, clean);
}

function renderOverdueBadge(item) {
  if (!item?.lastCheck) return `<span class="badge badge-warn">À vérifier</span>`;
  return isItemOverdue(item)
    ? `<span class="badge badge-bad">En retard</span>`
    : `<span class="badge badge-ok">À jour</span>`;
}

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
    link.href = String(url).startsWith("http") ? url : "#";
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

document.addEventListener("click", (e) => {
  const thumb = e.target.closest("[data-photo-src]");
  if (!thumb) return;
  const src = thumb.getAttribute("data-photo-src") || "";
  const title = thumb.getAttribute("data-photo-title") || "Photo";
  openPhotoModal(src, title);
});

async function compressPhoto(fileInput, maxSide = 520, quality = 0.52, maxChars = 42000) {
  const file = fileInput?.files?.[0];
  if (!file) return "";
  const dataUrl = await new Promise((resolve) => {
    const reader = new FileReader();
    reader.onload = ev => resolve(ev.target.result || "");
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
  wrap.innerHTML = getEnginsList().map(e => {
    const safeE = escapeHtml(e);
    return `<button type="button" class="btn engin-choice" data-engin="${enginSlug(e)}" onclick="openTerrainEngin('${safeE}')">${safeE}</button>`;
  }).join("");
}

function openHospitalFlow() {
  document.getElementById("terrainEngins")?.classList.add("hidden");
  document.getElementById("terrainVerif")?.classList.add("hidden");
  document.getElementById("anomalyModal")?.classList.add("hidden");

  const sec = document.getElementById("hospitalSection");
  if (!sec) return;
  sec.classList.remove("hidden");
  renderHospitalBoard();
}

function closeHospitalFlow() {
  document.getElementById("hospitalSection")?.classList.add("hidden");
  document.getElementById("terrainEngins")?.classList.remove("hidden");
}

function renderHospitalBoard() {
  const wrap = document.getElementById("hospitalBoardList");
  if (!wrap) return;
  const list = db.items.filter(i => isHospitalEligible(i) && isHospitalSupport(i.engin));

  if (!list.length) {
    wrap.innerHTML = `<div class="empty-state"><strong>Aucune attelle ou MID</strong><span class="muted">Vérifiez les affectations VSAV / Lot IUPS dans l'Admin.</span></div>`;
    return;
  }

  const lastAgent = escapeHtml(getLastAgent());
  wrap.innerHTML = `
    <div class="card" style="margin-bottom:10px;">
      <label for="hospAgent">Agent (prêt / retour)</label>
      <input id="hospAgent" type="text" value="${lastAgent}" placeholder="Ex : Dupont" onchange="saveLastAgent(this.value)">
    </div>
  ` + list.map(item => {
    const s = item.statut || "Présent";
    const isHosp = s === "Hôpital";
    const byTxt = item.statutBy ? ` • par ${escapeHtml(item.statutBy)}` : "";
    return `
      <div class="item-row">
        <div class="item-head">
          <div>
            <strong>${escapeHtml(item.name)}</strong>
            <span class="badge ${isHosp ? "badge-blue" : "badge-ok"}">${escapeHtml(s)}</span>
            <div class="item-meta">${escapeHtml(item.engin)} • ${escapeHtml(item.zone)}${item.statutDate ? ` • ${formatDate(item.statutDate)}` : ""}${byTxt}</div>
          </div>
        </div>
        <input id="hospBoardNote_${escapeHtml(item.id)}" type="text" placeholder="Ex : Déposé CH Charleville / Récupéré..." value="${escapeHtml(item.statutNote || "")}">
        <div class="row-actions">
          <button type="button" class="btn btn-primary btn-sm" onclick="toggleHospitalBoardItem('${escapeHtml(item.id)}','Hôpital')">Déposer à l'hôpital</button>
          <button type="button" class="btn btn-ok btn-sm" onclick="toggleHospitalBoardItem('${escapeHtml(item.id)}','Présent')">Récupéré</button>
        </div>
      </div>
    `;
  }).join("");
}

function toggleHospitalBoardItem(itemId, statut) {
  if (!["Présent", "Hôpital"].includes(statut)) return;
  const item = db.items.find(i => i.id === itemId);
  if (!item || !isHospitalEligible(item)) return;
  const agent = (document.getElementById("hospAgent")?.value || getLastAgent() || "Non précisé").trim();
  saveLastAgent(agent);
  const noteEl = document.getElementById(`hospBoardNote_${itemId}`);
  item.statut = statut;
  item.statutNote = noteEl ? noteEl.value.trim() : (item.statutNote || "");
  item.statutBy = agent;
  item.statutDate = new Date().toISOString();
  saveDB();
  toast(statut === "Hôpital" ? `${item.name} noté à l'hôpital` : `${item.name} récupéré`);
  renderHospitalBoard();
}

function openTerrainEngin(engin) {
  currentVerifEngin = engin;
  applyEnginTheme(engin);
  document.getElementById("terrainEngins")?.classList.add("hidden");
  document.getElementById("hospitalSection")?.classList.add("hidden");
  document.getElementById("anomalyModal")?.classList.add("hidden");
  document.getElementById("terrainVerif")?.classList.remove("hidden");
  const title = document.getElementById("verifTitle");
  if (title) title.textContent = `Vérification — ${engin}`;

  const wrap = document.getElementById("verifItems");
  if (!wrap) return;

  const hospitalItems = db.items.filter(i => i.engin === engin && isHospitalEligible(i));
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
                <strong>${escapeHtml(item.name)}</strong>
                <span class="badge ${isHosp ? "badge-blue" : "badge-ok"}">${escapeHtml(s)}</span>
                <div class="item-meta">${escapeHtml(item.zone)}${item.statutNote ? ` • ${escapeHtml(item.statutNote)}` : ""}</div>
              </div>
            </div>
            <input id="hospNote_${escapeHtml(item.id)}" type="text" placeholder="Ex : Déposé à l'hôpital / Récupéré..." value="${escapeHtml(item.statutNote || "")}">
            <div class="row-actions">
              <button type="button" class="btn btn-primary btn-sm" onclick="toggleHospitalItem('${escapeHtml(item.id)}','Hôpital')">Déposer à l'hôpital</button>
              <button type="button" class="btn btn-ok btn-sm" onclick="toggleHospitalItem('${escapeHtml(item.id)}','Présent')">Récupéré</button>
            </div>
          </div>
        `;
      }).join("")}
    </div>
  ` : "";

  const vehiculeBlock = `
    <div class="card vehicule-card">
      <h3 style="margin-top:0;">Contrôle véhicule — ${escapeHtml(engin)}</h3>
      <div class="grid-2">
        <div><label for="vehCarburant">Carburant</label><select id="vehCarburant"><option>Plein (4/4)</option><option>3/4</option><option>1/2</option><option>1/4</option><option>Réserve</option></select></div>
        <div><label for="vehNiveaux">Niveaux</label><select id="vehNiveaux"><option>OK</option><option>À compléter</option><option>Anomalie</option></select></div>
        <div><label for="vehEclairage">Éclairage (phares, clignotants, warning)</label><select id="vehEclairage"><option>OK</option><option value="Défaut">Défaut constaté</option></select></div>
        <div><label for="vehGyro">Gyrophares &amp; 2-tons</label><select id="vehGyro"><option>OK</option><option value="Défaut">Défaut constaté</option></select></div>
      </div>
      <label for="vehComment">Remarque véhicule (optionnel)</label>
      <textarea id="vehComment" placeholder="Ampoule, appoint, bruit..."></textarea>
      <button type="button" class="btn btn-primary btn-block btn-sm" onclick="saveVehiculeCheck('${escapeHtml(engin)}')">Valider le contrôle véhicule</button>
    </div>
  `;

  const itemsHtml = checkItems.length ? checkItems.map(item => {
    const showPressure = isAriItem(item);
    const showQty = item.type === "quantite";
    const safeId = escapeHtml(item.id);
    const photoUrl = normalizePhotoUrl(item.photo);
    return `
      <div class="item-row" id="vcard_${safeId}">
        <div class="item-head">
          <div>
            <strong>${escapeHtml(item.name)}</strong>
            ${renderOverdueBadge(item)}
            <div class="item-meta">${escapeHtml(item.zone)} • ${escapeHtml(item.freq)} • Dernière vérif : ${formatDate(item.lastCheck)}${showQty ? ` • Attendu : ${Number(item.expectedQty) || 1}` : ""}</div>
          </div>
          ${photoUrl ? `<img src="${escapeHtml(photoUrl)}" class="item-photo" style="cursor:pointer;" alt="${escapeHtml(item.name)}" data-photo-src="${escapeHtml(item.photo)}" data-photo-title="${escapeHtml(item.name)}">` : ""}
        </div>
        <div class="grid-2">
          <div><label for="res_${safeId}">État</label><select id="res_${safeId}" onchange="toggleAnomBox('${safeId}')"><option value="OK">OK</option><option value="Anomalie">Anomalie / Absent</option></select></div>
          ${showPressure ? `<div><label for="bar_${safeId}">Pression (bars) — ARI</label><input type="number" id="bar_${safeId}" min="0" max="400" placeholder="Ex : 300"></div>` : ""}
          ${showQty ? `<div><label for="qty_${safeId}">Quantité constatée</label><input type="number" id="qty_${safeId}" value="${Number(item.expectedQty) || 1}" min="0"></div>` : ""}
        </div>
        <div id="anomBox_${safeId}" class="hidden">
          <label for="com_${safeId}">Motif</label>
          <textarea id="com_${safeId}" placeholder="Défaut, manque..."></textarea>
          <label for="pho_${safeId}">Photo (optionnel)</label>
          <input type="file" id="pho_${safeId}" accept="image/*" capture="environment">
        </div>
        <button type="button" class="btn btn-ok btn-block btn-sm" onclick="saveVerif('${safeId}')">Valider</button>
      </div>
    `;
  }).join("") : `<div class="empty-state"><strong>Aucun matériel disponible à vérifier</strong><span class="muted">Tout est vérifié ou hors engin (hôpital / atelier).</span></div>`;

  wrap.innerHTML = `
    <div class="card" style="margin-bottom:12px;">
      <label for="verifAgent">Agent / Vérificateur</label>
      <input id="verifAgent" type="text" value="${escapeHtml(getLastAgent())}" placeholder="Ex : Dupont" onchange="saveLastAgent(this.value)">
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
  const agent = (document.getElementById("verifAgent")?.value || getLastAgent() || "Non précisé").trim();
  saveLastAgent(agent);
  const noteEl = document.getElementById(`hospNote_${itemId}`);
  item.statut = statut;
  item.statutNote = noteEl ? noteEl.value.trim() : (item.statutNote || "");
  item.statutBy = agent;
  item.statutDate = new Date().toISOString();
  saveDB();
  toast(statut === "Hôpital" ? `${item.name} noté à l'hôpital` : `${item.name} récupéré`);
  if (currentVerifEngin) openTerrainEngin(currentVerifEngin);
}

function saveVehiculeCheck(engin) {
  if (isSubmitting) return;
  isSubmitting = true;
  try {
    const agent = (document.getElementById("verifAgent")?.value || getLastAgent() || "Non précisé").trim();
    saveLastAgent(agent);
    const carburant = document.getElementById("vehCarburant")?.value || "";
    const niveaux = document.getElementById("vehNiveaux")?.value || "OK";
    const eclairage = document.getElementById("vehEclairage")?.value || "OK";
    const gyro = document.getElementById("vehGyro")?.value || "OK";
    const comment = (document.getElementById("vehComment")?.value || "").trim();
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
  } finally {
    isSubmitting = false;
  }
}

async function saveVerif(itemId) {
  if (isSubmitting) return;
  const item = db.items.find(i => i.id === itemId);
  if (!item) return;
  isSubmitting = true;
  try {
    const agent = (document.getElementById("verifAgent")?.value || getLastAgent() || "Non précisé").trim();
    saveLastAgent(agent);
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
  } finally {
    isSubmitting = false;
  }
}

// --- 3. Signalement hors vérif ---
function openHorsVerifFlow() {
  document.getElementById("terrainEngins")?.classList.add("hidden");
  document.getElementById("hospitalSection")?.classList.add("hidden");
  document.getElementById("terrainVerif")?.classList.add("hidden");
  const modal = document.getElementById("anomalyModal");
  const form = document.getElementById("anomalyForm");
  if (!modal || !form) return;

  const engins = getEnginsList();
  form.innerHTML = `
    <label for="hvAgent">Agent</label>
    <input id="hvAgent" type="text" value="${escapeHtml(getLastAgent())}" placeholder="Ex : Dupont">
    <div class="grid-2">
      <div><label for="hvEngin">Engin</label><select id="hvEngin" onchange="populateHvZones()">${engins.map(e => `<option value="${escapeHtml(e)}">${escapeHtml(e)}</option>`).join("")}</select></div>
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
  zoneEl.innerHTML = (zones.length ? zones : ["Général"]).map(z => `<option value="${escapeHtml(z)}">${escapeHtml(z)}</option>`).join("");
  populateHvItems();
}

function populateHvItems() {
  const engin = document.getElementById("hvEngin")?.value || "";
  const zone = document.getElementById("hvZone")?.value || "Général";
  const itemEl = document.getElementById("hvItem");
  if (!itemEl) return;
  const items = db.items.filter(i => i.engin === engin && i.zone === zone);
  itemEl.innerHTML = items
