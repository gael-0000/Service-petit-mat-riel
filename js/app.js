// ==========================================================================
// Logique applicative — Sécurité HTML, Terrain (véhicule, vérif, hôpital), Admin
// ==========================================================================

const AGENT_STORAGE_KEY = `${STORAGE_KEY}_last_agent`;
const PIN_LOCK_KEY = `${STORAGE_KEY}_pin_lock_until`;
const PIN_FAIL_KEY = `${STORAGE_KEY}_pin_fails`;
const ENGIN_COLOR_STORAGE_KEY = `${STORAGE_KEY}_engin_colors_v1`;

const FIXED_ENGIN_COLORS = {
  fpt: "#dc2626",
  vsav: "#2563eb",
  vtu: "#16a34a",
  vpa: "#eab308",
  vl: "#7c3aed"
};

const ENGIN_COLOR_POOL = [
  "#ea580c",
  "#0d9488",
  "#db2777",
  "#4f46e5",
  "#65a30d",
  "#0891b2",
  "#9333ea",
  "#475569"
];

let isSubmitting = false;
let currentLotFilter = "ALL";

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

// --- Couleurs auto engins (fixes + pool recyclé) ---
function loadEnginColorsMap() {
  try {
    return JSON.parse(localStorage.getItem(ENGIN_COLOR_STORAGE_KEY) || "{}");
  } catch {
    return {};
  }
}

function saveEnginColorsMap(map) {
  localStorage.setItem(ENGIN_COLOR_STORAGE_KEY, JSON.stringify(map));
}

function getFixedEnginColor(enginName) {
  const s = enginSlug(enginName);
  for (const [key, color] of Object.entries(FIXED_ENGIN_COLORS)) {
    if (s.includes(key)) return color;
  }
  return null;
}

function assignColorForEngin(enginName) {
  const fixed = getFixedEnginColor(enginName);
  if (fixed) return fixed;

  const map = loadEnginColorsMap();
  if (map[enginName]) return map[enginName];

  const used = new Set([
    ...Object.values(FIXED_ENGIN_COLORS),
    ...Object.values(map)
  ]);

  const available = ENGIN_COLOR_POOL.filter(c => !used.has(c));
  const pool = available.length ? available : ENGIN_COLOR_POOL;
  const picked = pool[Math.floor(Math.random() * pool.length)];

  map[enginName] = picked;
  saveEnginColorsMap(map);
  return picked;
}

function releaseColorForEngin(enginName) {
  const map = loadEnginColorsMap();
  if (Object.prototype.hasOwnProperty.call(map, enginName)) {
    delete map[enginName];
    saveEnginColorsMap(map);
  }
}

function hexToSoftBg(hex) {
  const clean = (hex || "#0284c7").replace("#", "");
  const r = parseInt(clean.slice(0, 2), 16) || 2;
  const g = parseInt(clean.slice(2, 4), 16) || 132;
  const b = parseInt(clean.slice(4, 6), 16) || 199;
  return `rgba(${r}, ${g}, ${b}, 0.10)`;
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
  const color = slug ? assignColorForEngin(engin) : "";
  [document.body, document.getElementById("terrainVerif"), document.querySelector("main.container")].forEach((el) => {
    if (!el) return;
    if (slug) el.dataset.engin = slug;
    else delete el.dataset.engin;
  });
  if (slug && color) {
    document.body.style.setProperty("--engin-bg", hexToSoftBg(color));
  } else {
    document.body.style.removeProperty("--engin-bg");
  }
}

function renderEnginsList() {
  const wrap = document.getElementById("enginsList");
  if (!wrap) return;
  wrap.innerHTML = getEnginsList().map(e => {
    const safeE = escapeHtml(e);
    const slug = enginSlug(e);
    const color = assignColorForEngin(e);
    return `
      <button type="button" class="engin-tile engin-choice" data-engin="${slug}" style="--engin-color: ${color};" onclick="openTerrainEngin('${safeE}')">
        <div class="engin-tile-media">
          <img src="assets/engins/${slug}.png" alt="${safeE}" loading="lazy" onerror="this.closest('.engin-tile').classList.add('no-photo'); this.remove();">
          <span class="engin-tile-placeholder">${safeE}</span>
        </div>
        <div class="engin-tile-bar">${safeE}</div>
      </button>
    `;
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

function setLotFilter(lotId) {
  currentLotFilter = lotId || "ALL";
  if (currentVerifEngin) openTerrainEngin(currentVerifEngin);
}

function openTerrainEngin(engin, resetFilter = false) {
  if (resetFilter || currentVerifEngin !== engin) currentLotFilter = "ALL";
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

  const lots = getLotsForEngin(engin);
  const lotsMap = new Map((db.lots || []).map(l => [l.id, l]));

  const lotsBlock = lots.length ? `
    <div class="card">
      <h3 style="margin-top:0;">Lots rattachés à ${escapeHtml(engin)}</h3>
      <div class="row" style="flex-wrap:wrap;gap:6px;margin-bottom:10px;">
        <button type="button" class="chip ${currentLotFilter === "ALL" ? "active" : ""}" onclick="setLotFilter('ALL')">Tout</button>
        <button type="button" class="chip ${currentLotFilter === "FIXED" ? "active" : ""}" onclick="setLotFilter('FIXED')">Matériel fixe</button>
        ${lots.map(l => {
          const st = getLotStatus(l);
          return `<button type="button" class="chip ${currentLotFilter === l.id ? "active" : ""}" onclick="setLotFilter('${escapeHtml(l.id)}')">${escapeHtml(l.nom)} <span class="badge ${st.cls}">${escapeHtml(st.label)}</span></button>`;
        }).join("")}
      </div>
      ${lots.map(l => {
        const st = getLotStatus(l);
        return `<div class="item-meta">${escapeHtml(l.nom)} • ${escapeHtml(l.freq || "Mensuelle")}${l.note ? ` • <em>${escapeHtml(l.note)}</em>` : ""}</div>`;
      }).join("")}
    </div>
  ` : "";

  const hospitalItems = db.items.filter(i => i.engin === engin && isHospitalEligible(i));
  let checkItems = db.items.filter(i => i.engin === engin && (!i.statut || i.statut === "Présent"));
  if (currentLotFilter === "FIXED") {
    checkItems = checkItems.filter(i => !i.lotId);
  } else if (currentLotFilter !== "ALL") {
    checkItems = checkItems.filter(i => i.lotId === currentLotFilter);
  }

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
        <div><label for="vehEclairage">Éclairage (phares, clignotants)</label><select id="vehEclairage"><option>OK</option><option value="Défaut">Défaut constaté</option></select></div>
        <div><label for="vehGyro">Gyrophares/2-tons</label><select id="vehGyro"><option>OK</option><option value="Défaut">Défaut constaté</option></select></div>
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
    const lotObj = item.lotId ? lotsMap.get(item.lotId) : null;
    const lotBadge = lotObj ? `<span class="badge badge-blue">${escapeHtml(lotObj.nom)}</span>` : "";
    return `
      <div class="item-row" id="vcard_${safeId}">
        <div class="item-head">
          <div>
            <strong>${escapeHtml(item.name)}</strong>
            ${lotBadge}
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
  }).join("") : `<div class="empty-state"><strong>Aucun matériel disponible à vérifier</strong><span class="muted">Tout est vérifié ou hors engin (hôpital / atelier / filtre).</span></div>`;

  wrap.innerHTML = `
    <div class="card" style="margin-bottom:12px;">
      <label for="verifAgent">Agent / Vérificateur</label>
      <input id="verifAgent" type="text" value="${escapeHtml(getLastAgent())}" placeholder="Ex : Dupont" onchange="saveLastAgent(this.value)">
    </div>
    ${lotsBlock}
    ${hospitalBlock}
    ${vehiculeBlock}
    ${itemsHtml}
  `;
}

function closeVerif() {
  currentVerifEngin = "";
  currentLotFilter = "ALL";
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
      <div><label for="hvEngin">Engin</label><select id="hvEngin" onchange="populateHvLots(); populateHvZones();">${engins.map(e => `<option value="${escapeHtml(e)}">${escapeHtml(e)}</option>`).join("")}</select></div>
      <div><label for="hvLot">Lot (optionnel)</label><select id="hvLot" onchange="populateHvZones()"></select></div>
    </div>
    <div class="grid-2">
      <div><label for="hvZone">Zone</label><select id="hvZone" onchange="populateHvItems()"></select></div>
      <div><label for="hvItem">Matériel</label><select id="hvItem"></select></div>
    </div>
    <label for="hvComment">Motif</label>
    <textarea id="hvComment" placeholder="Décrivez le défaut ou le manque..."></textarea>
    <label for="hvPhoto">Photo (optionnel)</label>
    <input id="hvPhoto" type="file" accept="image/*" capture="environment">
    <button type="submit" class="btn btn-red btn-block">Transmettre l'anomalie</button>
  `;
  modal.classList.remove("hidden");
  populateHvLots();
  populateHvZones();
}

function closeAnomalyModal() {
  document.getElementById("anomalyModal")?.classList.add("hidden");
  document.getElementById("terrainEngins")?.classList.remove("hidden");
}

function populateHvLots() {
  const engin = document.getElementById("hvEngin")?.value || "";
  const lotEl = document.getElementById("hvLot");
  if (!lotEl) return;
  const allLots = Array.isArray(db?.lots) ? db.lots : [];
  const lots = typeof getLotsForEngin === "function"
    ? getLotsForEngin(engin)
    : allLots.filter(l => !l.engin || l.engin === engin);
  lotEl.innerHTML =
    `<option value="">Tous / Hors lot</option>` +
    `<option value="FIXED">Matériel fixe uniquement</option>` +
    lots.map(l => `<option value="${escapeHtml(l.id)}">${escapeHtml(l.nom)}</option>`).join("");
}

function getHvScopedItems(engin, lotFilter) {
  let list = db.items.filter(i => i.engin === engin);
  if (lotFilter === "FIXED") {
    list = list.filter(i => !i.lotId);
  } else if (lotFilter && lotFilter !== "ALL") {
    list = list.filter(i => i.lotId === lotFilter);
  }
  return list;
}

function populateHvZones() {
  const engin = document.getElementById("hvEngin")?.value || "";
  const lotFilter = document.getElementById("hvLot")?.value || "";
  const zoneEl = document.getElementById("hvZone");
  if (!zoneEl) return;
  const scoped = getHvScopedItems(engin, lotFilter);
  const zones = [...new Set(scoped.map(i => i.zone))];
  if (lotFilter && lotFilter !== "ALL" && lotFilter !== "FIXED") {
    zoneEl.innerHTML = `<option value="Lot">Lot complet</option>` + zones.map(z => `<option value="${escapeHtml(z)}">${escapeHtml(z)}</option>`).join("");
  } else {
    zoneEl.innerHTML = (zones.length ? zones : ["Général"]).map(z => `<option value="${escapeHtml(z)}">${escapeHtml(z)}</option>`).join("");
  }
  populateHvItems();
}

function populateHvItems() {
  const engin = document.getElementById("hvEngin")?.value || "";
  const lotFilter = document.getElementById("hvLot")?.value || "";
  const zone = document.getElementById("hvZone")?.value || "Général";
  const itemEl = document.getElementById("hvItem");
  if (!itemEl) return;
  const scoped = getHvScopedItems(engin, lotFilter);
  const items = zone === "Lot" ? scoped : scoped.filter(i => i.zone === zone);

  let options = "";
  if (lotFilter && lotFilter !== "ALL" && lotFilter !== "FIXED") {
    options += `<option value="LOT_GLOBAL">Lot entier (anomalie sur le lot)</option>`;
  }
  options += items.map(i => `<option value="${escapeHtml(i.id)}">${escapeHtml(i.name)}</option>`).join("");
  options += `<option value="AUTRE">Autre matériel</option>`;
  itemEl.innerHTML = options;
}

async function submitHorsVerif() {
  if (isSubmitting) return;
  const comment = (document.getElementById("hvComment")?.value || "").trim();
  if (!comment) { toast("Indiquez le motif"); return; }
  isSubmitting = true;
  try {
    const agent = (document.getElementById("hvAgent")?.value || getLastAgent() || "Non précisé").trim();
    saveLastAgent(agent);
    const engin = document.getElementById("hvEngin")?.value || "";
    const lotId = document.getElementById("hvLot")?.value || "";
    const lotObj = (lotId && lotId !== "FIXED") ? (db.lots || []).find(l => l.id === lotId) : null;
    const zone = document.getElementById("hvZone")?.value || (lotObj ? lotObj.nom : "Général");
    const itemId = document.getElementById("hvItem")?.value || "AUTRE";
    const found = db.items.find(i => i.id === itemId);
    const photo = await compressPhoto(document.getElementById("hvPhoto"));

    let itemName = "Autre matériel";
    if (found) itemName = found.name;
    else if (itemId === "LOT_GLOBAL" && lotObj) itemName = `Lot : ${lotObj.nom}`;

    const finalComment = lotObj && itemId !== "LOT_GLOBAL"
      ? `[${lotObj.nom}] ${comment}`
      : comment;

    db.anomalies.unshift({
      id: uid(), date: new Date().toISOString(), agent, engin, zone,
      lotId: lotObj ? lotObj.id : "",
      itemId: found ? found.id : null, itemName,
      comment: finalComment, photo, source: "Hors vérif", status: "À faire"
    });
    saveDB();
    toast("Anomalie transmise");
    closeAnomalyModal();
  } finally {
    isSubmitting = false;
  }
}

// --- 4. Administration (PIN serveur + verrouillage), anomalies, lots & suivi ---
async function unlockAdmin() {
  const lockUntil = Number(localStorage.getItem(PIN_LOCK_KEY) || 0);
  if (Date.now() < lockUntil) {
    const secLeft = Math.ceil((lockUntil - Date.now()) / 1000);
    toast(`Verrouillé : réessayez dans ${secLeft} s`);
    return;
  }

  const input = document.getElementById("adminPinInput");
  const val = (input?.value || "").trim();
  const res = await authAdminWithPin(val);

  if (res.ok) {
    localStorage.removeItem(PIN_FAIL_KEY);
    localStorage.removeItem(PIN_LOCK_KEY);
    if (input) input.value = "";
    document.getElementById("adminLock")?.classList.add("hidden");
    document.getElementById("adminPanel")?.classList.remove("hidden");
    switchAdminTab("dash");
    return;
  }

  const fails = (Number(localStorage.getItem(PIN_FAIL_KEY) || 0)) + 1;
  localStorage.setItem(PIN_FAIL_KEY, String(fails));
  if (fails >= 5) {
    localStorage.setItem(PIN_LOCK_KEY, String(Date.now() + 30000));
    toast("Trop d'essais : verrouillage 30 s");
  } else {
    toast(res.error || "Code PIN incorrect");
  }
}

function switchAdminTab(tab) {
  renderAnomalyAlertBanner();
  document.querySelectorAll(".chip").forEach(c => c.classList.toggle("active", c.dataset.tab === tab));
  ["dash", "inv", "anom", "suivi", "hist", "engins", "lots", "save"].forEach(t => {
    document.getElementById("admin" + t.charAt(0).toUpperCase() + t.slice(1))?.classList.toggle("hidden", t !== tab);
  });
  if (tab === "dash") renderAdminDash();
  if (tab === "inv") { populateAdminEnginSelects(); populateAdminLotSelects(); renderAdminInventory(); }
  if (tab === "anom") renderAdminAnomalies();
  if (tab === "suivi") renderAdminSuivi();
  if (tab === "hist") renderAdminHistory();
  if (tab === "engins") renderAdminEngins();
  if (tab === "lots") { populateAdminEnginSelects(); renderAdminLots(); }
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
      return `<div class="engin-line"><strong>${escapeHtml(e)}</strong><span class="muted">${count} matériel(s) • ${anom > 0 ? `<span class="badge badge-bad">${anom} anomalie(s)</span>` : `<span class="badge badge-ok">RAS</span>`}</span></div>`;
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
  if (!isAdmin) { toast("Session Admin requise"); return; }
  const name = (document.getElementById("addName")?.value || "").trim();
  if (!name) { toast("Nom requis"); return; }
  const photo = await compressPhoto(document.getElementById("addPhoto"));
  db.items.unshift({
    id: uid(),
    engin: document.getElementById("addEngin")?.value || "",
    lotId: document.getElementById("addLot")?.value || "",
    zone: (document.getElementById("addZone")?.value || "").trim() || "Général",
    name,
    type: document.getElementById("addType")?.value || "unitaire",
    expectedQty: parseInt(document.getElementById("addQty")?.value, 10) || 1,
    freq: document.getElementById("addFreq")?.value || "Hebdomadaire",
    photo, lastCheck: null, statut: "Présent", statutNote: "", statutBy: "", statutDate: null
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
  const lotsMap = new Map((db.lots || []).map(l => [l.id, l]));
  const list = db.items.filter(i => (filter === "ALL" || i.engin === filter) && (!query || `${i.name} ${i.zone} ${i.engin}`.toLowerCase().includes(query)));
  if (!list.length) { wrap.innerHTML = `<div class="empty-state"><strong>Aucun résultat</strong></div>`; return; }
  wrap.innerHTML = list.map(item => {
    const photoUrl = normalizePhotoUrl(item.photo);
    const lotName = item.lotId ? lotsMap.get(item.lotId)?.nom : "";
    return `
      <div class="item-row">
        <div class="item-head">
          <div>
            <strong>${escapeHtml(item.name)}</strong>
            <span class="badge badge-blue">${escapeHtml(item.statut || "Présent")}</span>
            ${lotName ? `<span class="badge badge-warn">${escapeHtml(lotName)}</span>` : ""}
            ${renderOverdueBadge(item)}
            <div class="item-meta">${escapeHtml(item.engin)} • ${escapeHtml(item.zone)} • ${escapeHtml(item.freq)} • Dernière vérif : ${formatDate(item.lastCheck)}</div>
          </div>
          ${photoUrl ? `<img src="${escapeHtml(photoUrl)}" class="item-photo" style="cursor:pointer;" alt="${escapeHtml(item.name)}" data-photo-src="${escapeHtml(item.photo)}" data-photo-title="${escapeHtml(item.name)}">` : ""}
        </div>
        <div class="row-actions"><button type="button" class="btn btn-secondary btn-sm" onclick="deleteItem('${escapeHtml(item.id)}')">Retirer</button></div>
      </div>
    `;
  }).join("");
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
    const photoUrl = normalizePhotoUrl(a.photo);
    return `
      <div class="item-row">
        <div class="item-head">
          <div>
            <strong>${escapeHtml(a.itemName)}</strong> <span class="badge ${bClass}">${escapeHtml(a.status)}</span>
            <div class="item-meta">${escapeHtml(a.engin)} • ${escapeHtml(a.zone)} • ${escapeHtml(a.source)} • ${formatDate(a.date)} (${escapeHtml(a.agent)})</div>
            <p style="margin:6px 0 0;">${escapeHtml(a.comment)}</p>
          </div>
          ${photoUrl ? `<img src="${escapeHtml(photoUrl)}" class="item-photo" style="cursor:pointer;" alt="Photo" data-photo-src="${escapeHtml(a.photo)}" data-photo-title="${escapeHtml(a.itemName)}">` : ""}
        </div>
        <div class="anom-followup">
          <textarea id="anomNote_${escapeHtml(a.id)}" placeholder="Note de suivi...">${escapeHtml(a.adminNote || "")}</textarea>
          <div class="row-actions">
            <button type="button" class="btn btn-red btn-sm anom-status-btn ${a.status === "À faire" ? "is-selected" : ""}" onclick="setAnomStatus('${escapeHtml(a.id)}','À faire')">À faire</button>
            <button type="button" class="btn btn-secondary btn-sm anom-status-btn ${a.status === "En cours" ? "is-selected" : ""}" onclick="setAnomStatus('${escapeHtml(a.id)}','En cours')">En cours</button>
            <button type="button" class="btn btn-ok btn-sm anom-status-btn ${a.status === "Géré" ? "is-selected" : ""}" onclick="setAnomStatus('${escapeHtml(a.id)}','Géré')">Géré</button>
            <button type="button" class="btn btn-primary btn-sm" onclick="saveAnomNote('${escapeHtml(a.id)}')">Enregistrer note</button>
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
  item.statutBy = isAdmin ? "Admin" : (getLastAgent() || "Terrain");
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
        <strong>${escapeHtml(i.name)}</strong> <span class="badge ${s === "Présent" ? "badge-ok" : "badge-warn"}">${escapeHtml(s)}</span>
        <div class="item-meta">${escapeHtml(i.engin)} • ${escapeHtml(i.zone)}${i.statutDate ? ` • ${formatDate(i.statutDate)}` : ""}${i.statutBy ? ` • ${escapeHtml(i.statutBy)}` : ""}</div>
        <input id="suiviNote_${escapeHtml(i.id)}" type="text" value="${escapeHtml(i.statutNote || "")}" placeholder="Précision (hôpital, atelier...)">
        <div class="row-actions">
          <button type="button" class="btn btn-ok btn-sm" onclick="setItemStatut('${escapeHtml(i.id)}','Présent')">Présent</button>
          <button type="button" class="btn btn-primary btn-sm" onclick="setItemStatut('${escapeHtml(i.id)}','Hôpital')">Hôpital</button>
          <button type="button" class="btn btn-secondary btn-sm" onclick="setItemStatut('${escapeHtml(i.id)}','En réparation')">Réparation</button>
          <button type="button" class="btn btn-secondary btn-sm" onclick="setItemStatut('${escapeHtml(i.id)}','En révision')">Révision</button>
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
      <strong>${escapeHtml(c.itemName)}</strong> <span class="badge ${c.status === "OK" ? "badge-ok" : "badge-bad"}">${escapeHtml(c.status)}</span>
      <div class="item-meta">${escapeHtml(c.engin)} • ${escapeHtml(c.zone)} • ${formatDate(c.date)} • ${escapeHtml(c.agent)}</div>
      ${c.qty ? `<div class="item-meta">${escapeHtml(c.qty)}</div>` : ""}
    </div>
  `).join("") : `<div class="empty-state"><strong>Aucune vérification</strong></div>`;
}

function populateAdminEnginSelects() {
  const engins = getEnginsList();
  const addSel = document.getElementById("addEngin");
  if (addSel) addSel.innerHTML = engins.map(e => `<option value="${escapeHtml(e)}">${escapeHtml(e)}</option>`).join("");
  const lotEnginSel = document.getElementById("newLotEngin");
  if (lotEnginSel) {
    lotEnginSel.innerHTML = `<option value="">Non affecté</option>` + engins.map(e => `<option value="${escapeHtml(e)}">${escapeHtml(e)}</option>`).join("");
  }
  const filterSel = document.getElementById("invFilterEngin");
  if (filterSel) filterSel.innerHTML = `<option value="ALL">Tous les engins</option>` + engins.map(e => `<option value="${escapeHtml(e)}">${escapeHtml(e)}</option>`).join("");
}

function populateAdminLotSelects() {
  const sel = document.getElementById("addLot");
  if (!sel) return;
  const lots = Array.isArray(db.lots) ? db.lots : [];
  sel.innerHTML = `<option value="">Matériel fixe (hors lot)</option>` + lots.map(l =>
    `<option value="${escapeHtml(l.id)}">${escapeHtml(l.nom)}${l.engin ? ` (${escapeHtml(l.engin)})` : ""}</option>`
  ).join("");
}

function addLot() {
  if (!isAdmin) { toast("Session Admin requise"); return; }
  const nameEl = document.getElementById("newLotName");
  const nom = (nameEl?.value || "").trim();
  if (!nom) { toast("Nom du lot requis"); return; }
  const engin = document.getElementById("newLotEngin")?.value || "";
  const freq = document.getElementById("newLotFreq")?.value || "Mensuelle";
  const noteEl = document.getElementById("newLotNote");
  const note = (noteEl?.value || "").trim();

  db.lots = Array.isArray(db.lots) ? db.lots : [];
  db.lots.push({ id: "lot_" + uid(), nom, engin, freq, actif: true, note });
  nameEl.value = "";
  if (noteEl) noteEl.value = "";
  saveDB();
  toast("Lot ajouté");
  renderAdminLots();
  populateAdminLotSelects();
}

function updateLotEngin(lotId, engin) {
  if (!isAdmin) { toast("Session Admin requise"); return; }
  const lot = (db.lots || []).find(l => l.id === lotId);
  if (!lot) return;
  lot.engin = engin;
  saveDB();
  toast(`Lot affecté à ${engin || "aucun véhicule"}`);
  renderAdminLots();
  populateAdminLotSelects();
}

function toggleLotActif(lotId) {
  if (!isAdmin) { toast("Session Admin requise"); return; }
  const lot = (db.lots || []).find(l => l.id === lotId);
  if (!lot) return;
  lot.actif = !isEnginActif(lot.actif);
  const noteEl = document.getElementById(`lotNote_${lotId}`);
  if (noteEl) lot.note = noteEl.value.trim();
  saveDB();
  renderAdminLots();
}

function saveLotNote(lotId) {
  if (!isAdmin) { toast("Session Admin requise"); return; }
  const lot = (db.lots || []).find(l => l.id === lotId);
  if (!lot) return;
  lot.note = (document.getElementById(`lotNote_${lotId}`)?.value || "").trim();
  saveDB();
  toast("Note enregistrée");
}

function renderAdminLots() {
  const wrap = document.getElementById("adminLotsList");
  if (!wrap) return;
  const lots = Array.isArray(db.lots) ? db.lots : [];
  const engins = getEnginsList();
  if (!lots.length) {
    wrap.innerHTML = `<div class="empty-state"><strong>Aucun lot configuré</strong></div>`;
    return;
  }
  wrap.innerHTML = lots.map(l => {
    const st = getLotStatus(l);
    const count = (db.items || []).filter(i => i.lotId === l.id).length;
    return `
      <div class="item-row">
        <div class="item-head">
          <div>
            <strong>${escapeHtml(l.nom)}</strong>
            <span class="badge ${st.cls}">${escapeHtml(st.label)}</span>
            <div class="item-meta">Fréquence : ${escapeHtml(l.freq || "Mensuelle")} • ${count} matériel(s)</div>
          </div>
          <button type="button" class="btn btn-secondary btn-sm" onclick="toggleLotActif('${escapeHtml(l.id)}')">
            ${isEnginActif(l.actif) ? "Marquer indisponible" : "Réactiver"}
          </button>
        </div>
        <label for="lotEngin_${escapeHtml(l.id)}">Véhicule support</label>
        <select id="lotEngin_${escapeHtml(l.id)}" onchange="updateLotEngin('${escapeHtml(l.id)}', this.value)">
          <option value="">Non affecté</option>
          ${engins.map(e => `<option value="${escapeHtml(e)}" ${l.engin === e ? "selected" : ""}>${escapeHtml(e)}</option>`).join("")}
        </select>
        <input id="lotNote_${escapeHtml(l.id)}" type="text" value="${escapeHtml(l.note || "")}" placeholder="Motif d'indisponibilité ou remarque...">
        <div class="row-actions">
          <button type="button" class="btn btn-primary btn-sm" onclick="saveLotNote('${escapeHtml(l.id)}')">Enregistrer note</button>
        </div>
      </div>
    `;
  }).join("");
}

function addEngin() {
  if (!isAdmin) { toast("Session Admin requise"); return; }
  const input = document.getElementById("newEnginName");
  const nom = (input?.value || "").trim();
  if (!nom) return;
  db.engins = Array.isArray(db.engins) ? db.engins : [];
  if (db.engins.some(e => String(e.nom || "").toLowerCase() === nom.toLowerCase())) { toast("Déjà présent"); return; }
  db.engins.push({ id: uid(), nom, actif: true, ordre: db.engins.length + 1 });
  assignColorForEngin(nom);
  input.value = "";
  saveDB();
  renderAdminEngins();
  populateAdminEnginSelects();
  if (document.getElementById("enginsList")) renderEnginsList();
}

function toggleEnginActif(id) {
  if (!isAdmin) { toast("Session Admin requise"); return; }
  const engin = (db.engins || []).find(e => e.id === id);
  if (!engin) return;
  engin.actif = !isEnginActif(engin.actif);
  saveDB();
  renderAdminEngins();
  populateAdminEnginSelects();
  if (document.getElementById("enginsList")) renderEnginsList();
}

function deleteEngin(id) {
  if (!isAdmin) { toast("Session Admin requise"); return; }
  const engin = (db.engins || []).find(e => e.id === id);
  if (!engin) return;
  if (!confirm(`Supprimer définitivement le véhicule "${engin.nom}" ?`)) return;
  releaseColorForEngin(engin.nom);
  db.engins = (db.engins || []).filter(e => e.id !== id);
  saveDB();
  toast(`${engin.nom} supprimé (couleur libérée)`);
  renderAdminEngins();
  populateAdminEnginSelects();
  if (document.getElementById("enginsList")) renderEnginsList();
}

function renderAdminEngins() {
  const wrap = document.getElementById("adminEnginsList");
  if (!wrap) return;
  const list = Array.isArray(db.engins) ? db.engins : [];
  wrap.innerHTML = list.map(e => {
    const color = assignColorForEngin(e.nom);
    return `
      <div class="engin-line">
        <span style="display:inline-flex;align-items:center;gap:8px;">
          <span style="width:12px;height:12px;border-radius:999px;background:${escapeHtml(color)};display:inline-block;"></span>
          <strong>${escapeHtml(e.nom)}</strong>
        </span>
        <div class="row-actions" style="margin-top:0;">
          <button type="button" class="btn btn-secondary btn-sm" onclick="toggleEnginActif('${escapeHtml(e.id)}')">${isEnginActif(e.actif) ? "Désactiver" : "Activer"}</button>
          <button type="button" class="btn btn-red btn-sm" onclick="deleteEngin('${escapeHtml(e.id)}')">Supprimer</button>
        </div>
      </div>
    `;
  }).join("");
}

async function updatePin() {
  const input = document.getElementById("newPinInput");
  const np = (input?.value || "").trim();
  const res = await remoteUpdatePin(np);
  if (res.ok) {
    if (input) input.value = "";
    toast("PIN mis à jour côté serveur");
  } else {
    toast(res.error || "Erreur PIN");
  }
}

// --- 5. Exports & initialisation ---
function downloadFile(filename, content, type) {
  const a = document.createElement("a");
  a.href = URL.createObjectURL(new Blob([content], { type }));
  a.download = filename;
  a.click();
}

function exportJSON() {
  const bundle = { exportedAt: new Date().toISOString(), pendingCount: pendingQueue.length, ...db };
  downloadFile(`sauvegarde_caserne_${new Date().toISOString().slice(0, 10)}.json`, JSON.stringify(bundle, null, 2), "application/json");
}

function exportCSV() {
  const rows = [["Engin", "Zone", "Matériel", "Statut", "Dernière vérif", "Retard"]];
  db.items.forEach(i => rows.push([i.engin, i.zone, i.name, i.statut || "Présent", formatDate(i.lastCheck), isItemOverdue(i) ? "Oui" : "Non"]));
  downloadFile(`inventaire_caserne_${new Date().toISOString().slice(0, 10)}.csv`, "\uFEFF" + rows.map(r => r.map(v => `"${String(v ?? "").replace(/"/g, '""')}"`).join(";")).join("\n"), "text/csv;charset=utf-8;");
}

function importJSON(e) {
  if (!isAdmin) { toast("Session Admin requise"); return; }
  const file = e.target.files?.[0];
  if (!file) return;
  const reader = new FileReader();
  reader.onload = () => {
    try {
      const parsed = JSON.parse(reader.result);
      if (Array.isArray(parsed.items)) {
        const clean = { ...structuredClone(defaultData), ...parsed };
        if (!Array.isArray(clean.lots)) clean.lots = [];
        delete clean.adminPin;
        delete clean.adminPinHash;
        db = clean;
        saveDB();
        switchAdminTab("dash");
      }
    } catch { toast("Fichier invalide"); }
  };
  reader.readAsText(file);
}

document.addEventListener("DOMContentLoaded", () => {
  updateSyncBadge();
  if (document.getElementById("enginsList")) renderEnginsList();

  const pinInput = document.getElementById("adminPinInput");
  if (pinInput) {
    pinInput.addEventListener("keydown", (e) => {
      if (e.key === "Enter") {
        e.preventDefault();
        unlockAdmin();
      }
    });
  }

  const mode = new URLSearchParams(window.location.search).get("mode");
  if (mode === "alerte" && document.getElementById("anomalyForm")) openHorsVerifFlow();
  if (mode === "hopital" && document.getElementById("hospitalSection")) openHospitalFlow();
  syncFromCloud(false);
});
