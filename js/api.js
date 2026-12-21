// ==========================================================================
// Données par défaut, persistance locale, file d'attente & synchro Sheets
// ==========================================================================

const QUEUE_KEY = `${STORAGE_KEY}_queue`;
const CLIENT_ID_KEY = `${STORAGE_KEY}_client_id`;

const defaultData = {
  lots: [],
  items: [
    { id: "i1", engin: "FPTGP", zone: "Cabine", name: "ARI Dräger n°1", type: "pression", expectedQty: 1, freq: "Hebdomadaire", photo: "", lastCheck: null, statut: "Présent", statutNote: "", statutDate: null, lotId: "" },
    { id: "i2", engin: "FPTGP", zone: "Coffre 1", name: "Lance LDV 500", type: "unitaire", expectedQty: 1, freq: "Hebdomadaire", photo: "", lastCheck: null, statut: "Présent", statutNote: "", statutDate: null, lotId: "" },
    { id: "i3", engin: "VTU", zone: "Lot signalisation", name: "Cônes de Lübeck", type: "quantite", expectedQty: 6, freq: "Mensuelle", photo: "", lastCheck: null, statut: "Présent", statutNote: "", statutDate: null, lotId: "" },
    { id: "i4", engin: "VSAV", zone: "Pharmacie", name: "Attelle dépression membre supérieur", type: "unitaire", expectedQty: 1, freq: "Hebdomadaire", photo: "", lastCheck: null, statut: "Présent", statutNote: "", statutDate: null, lotId: "" },
    { id: "i5", engin: "Lot IUPS", zone: "Pharmacie", name: "MID pédiatrique", type: "unitaire", expectedQty: 1, freq: "Hebdomadaire", photo: "", lastCheck: null, statut: "Présent", statutNote: "", statutDate: null, lotId: "" }
  ],
  checks: [],
  anomalies: []
};

let db = loadDB();
let pendingQueue = loadQueue();
let isAdmin = false;
let adminToken = "";
let currentVerifEngin = "";

function getClientId() {
  let id = localStorage.getItem(CLIENT_ID_KEY);
  if (!id) {
    id = uid();
    localStorage.setItem(CLIENT_ID_KEY, id);
  }
  return id;
}

// --- Stockage & file d'attente ---
function loadDB() {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return structuredClone(defaultData);
    const parsed = JSON.parse(raw);
    const clean = { ...structuredClone(defaultData), ...parsed };
    if (!Array.isArray(clean.lots)) clean.lots = [];
    delete clean.adminPin;
    delete clean.adminPinHash;
    return clean;
  } catch {
    return structuredClone(defaultData);
  }
}

function loadQueue() {
  try {
    const raw = localStorage.getItem(QUEUE_KEY);
    const arr = raw ? JSON.parse(raw) : [];
    return Array.isArray(arr) ? arr : [];
  } catch {
    return [];
  }
}

function saveQueue() {
  localStorage.setItem(QUEUE_KEY, JSON.stringify(pendingQueue));
  updateSyncBadge();
}

function updateSyncBadge(overrideText) {
  const el = document.getElementById("syncPill");
  if (!el) return;
  if (overrideText) {
    el.textContent = pendingQueue.length ? `${overrideText} (${pendingQueue.length})` : overrideText;
    return;
  }
  if (!SHEET_API_URL) {
    el.textContent = pendingQueue.length ? `Local (${pendingQueue.length})` : "Local";
    return;
  }
  el.textContent = pendingQueue.length ? `En attente (${pendingQueue.length})` : "Sheets OK";
}

function setSyncStatus(text) {
  updateSyncBadge(text);
}

function saveDB() {
  delete db.adminPin;
  delete db.adminPinHash;
  localStorage.setItem(STORAGE_KEY, JSON.stringify(db));
  if (SHEET_API_URL) pushToCloud(false);
  else updateSyncBadge("Local");
}

// --- Fusion intelligente par id ---
function toMs(v) {
  if (!v) return 0;
  const t = new Date(v).getTime();
  return Number.isNaN(t) ? 0 : t;
}

function mergeArraysById(localArr, cloudArr, dateFields) {
  const map = new Map();
  (cloudArr || []).forEach(row => {
    if (row && row.id) map.set(String(row.id), { ...row });
  });
  (localArr || []).forEach(row => {
    if (!row || !row.id) return;
    const key = String(row.id);
    const existing = map.get(key);
    if (!existing) {
      map.set(key, { ...row });
      return;
    }
    const localTs = Math.max(...dateFields.map(f => toMs(row[f])));
    const cloudTs = Math.max(...dateFields.map(f => toMs(existing[f])));
    map.set(key, localTs > cloudTs ? { ...existing, ...row } : { ...row, ...existing });
  });
  return Array.from(map.values());
}

// --- Authentification Admin côté Apps Script ---
async function authAdminWithPin(pin) {
  const cleanPin = String(pin || "").trim();
  if (!cleanPin) return { ok: false, error: "Code PIN requis." };
  if (!SHEET_API_URL) {
    return { ok: false, error: "URL Google Apps Script non configurée." };
  }
  try {
    const res = await fetch(SHEET_API_URL, {
      method: "POST",
      headers: { "Content-Type": "text/plain;charset=utf-8" },
      body: JSON.stringify({
        action: "verifyPin",
        pin: cleanPin,
        clientId: getClientId()
      })
    });
    const data = await res.json();
    if (data && data.ok && data.token) {
      adminToken = data.token;
      isAdmin = true;
      return { ok: true };
    }
    return { ok: false, error: (data && data.error) || "Code PIN incorrect." };
  } catch {
    return { ok: false, error: "Vérification impossible hors ligne." };
  }
}

async function remoteUpdatePin(newPin) {
  const cleanPin = String(newPin || "").trim();
  if (cleanPin.length < 4) return { ok: false, error: "4 caractères minimum." };
  if (!SHEET_API_URL || !adminToken) {
    return { ok: false, error: "Session Admin requise." };
  }
  try {
    const res = await fetch(SHEET_API_URL, {
      method: "POST",
      headers: { "Content-Type": "text/plain;charset=utf-8" },
      body: JSON.stringify({
        action: "updatePin",
        token: adminToken,
        newPin: cleanPin,
        clientId: getClientId()
      })
    });
    const data = await res.json();
    return data && data.ok ? { ok: true } : { ok: false, error: (data && data.error) || "Erreur PIN." };
  } catch {
    return { ok: false, error: "Impossible de joindre le serveur." };
  }
}

// --- Synchronisation & file d'attente ---
function buildSyncPayload(includeEngins = isAdmin) {
  const isSafePhoto = (p) => {
    if (!p) return "";
    const s = String(p);
    if (s.startsWith("http://") || s.startsWith("https://")) return s;
    return s.length <= 180000 ? s : "";
  };
  return {
    action: "sync",
    token: adminToken || "",
    clientId: getClientId(),
    engins: includeEngins && Array.isArray(db.engins) ? db.engins : [],
    lots: includeEngins && Array.isArray(db.lots) ? db.lots : undefined,
    items: (db.items || []).map(i => ({ ...i, lotId: i.lotId || "", photo: isSafePhoto(i.photo) })),
    checks: db.checks || [],
    anomalies: (db.anomalies || []).map(a => ({ ...a, photo: isSafePhoto(a.photo) }))
  };
}

async function flushQueue() {
  if (!SHEET_API_URL || !pendingQueue.length || !navigator.onLine) return;
  const remaining = [];
  for (const job of pendingQueue) {
    try {
      const payload = { ...job, token: adminToken || job.token || "" };
      await fetch(SHEET_API_URL, {
        method: "POST",
        mode: "no-cors",
        headers: { "Content-Type": "text/plain;charset=utf-8" },
        body: JSON.stringify(payload)
      });
    } catch {
      remaining.push(job);
    }
  }
  pendingQueue = remaining;
  saveQueue();
}

async function syncFromCloud(showToast) {
  if (!SHEET_API_URL) {
    updateSyncBadge("Local");
    if (showToast) toast("Mode local actif");
    return;
  }
  await flushQueue();
  setSyncStatus("Synchro...");
  try {
    const res = await fetch(SHEET_API_URL, { cache: "no-store" });
    const cloud = await res.json();
    if (cloud && Array.isArray(cloud.items)) {
      const cloudItems = cloud.items.map(i => ({
        ...i,
        expectedQty: Number(i.expectedQty) || 1,
        lastCheck: i.lastCheck || null,
        statut: i.statut || "Présent",
        statutNote: i.statutNote || "",
        statutDate: i.statutDate || null,
        lotId: String(i.lotId || "").trim()
      }));

      db = {
        engins: Array.isArray(cloud.engins) && cloud.engins.length ? cloud.engins : (db.engins || []),
        lots: Array.isArray(cloud.lots) ? cloud.lots : (db.lots || []),
        items: mergeArraysById(db.items, cloudItems, ["lastCheck", "statutDate"]),
        checks: mergeArraysById(db.checks, Array.isArray(cloud.checks) ? cloud.checks : [], ["date"]),
        anomalies: mergeArraysById(db.anomalies, Array.isArray(cloud.anomalies) ? cloud.anomalies : [], ["date"])
      };
      localStorage.setItem(STORAGE_KEY, JSON.stringify(db));
      updateSyncBadge("Sheets OK");

      if (typeof renderAnomalyAlertBanner === "function") renderAnomalyAlertBanner();
      if (typeof renderEnginsList === "function" && document.getElementById("enginsList")) renderEnginsList();
      if (document.getElementById("hospitalSection") && !document.getElementById("hospitalSection").classList.contains("hidden")) {
        renderHospitalBoard();
      }
      if (isAdmin) {
        const activeTab = document.querySelector(".chip.active")?.dataset.tab || "dash";
        switchAdminTab(activeTab);
      } else if (currentVerifEngin && !document.getElementById("terrainVerif")?.classList.contains("hidden")) {
        openTerrainEngin(currentVerifEngin);
      }
      if (showToast) toast("Données synchronisées");
    }
  } catch (err) {
    console.error("syncFromCloud error:", err);
    updateSyncBadge("Hors ligne");
    if (showToast) toast("Erreur synchro : " + (err?.message || "réseau"));
  }
}

async function pushToCloud(showToast) {
  if (!SHEET_API_URL) return;
  const payload = buildSyncPayload(isAdmin);

  if (!navigator.onLine) {
    pendingQueue.push(payload);
    saveQueue();
    if (showToast) toast("Hors ligne : mis en file d'attente");
    return;
  }

  setSyncStatus("Envoi...");
  try {
    await fetch(SHEET_API_URL, {
      method: "POST",
      mode: "no-cors",
      headers: { "Content-Type": "text/plain;charset=utf-8" },
      body: JSON.stringify(payload)
    });
    await flushQueue();
    updateSyncBadge("Sheets OK");
    if (showToast) toast("Envoyé vers Sheets & Drive");
  } catch {
    pendingQueue.push(payload);
    saveQueue();
    if (showToast) toast("Envoi différé (file d'attente)");
  }
}

window.addEventListener("online", () => {
  flushQueue().then(() => syncFromCloud(false));
});

// --- Utilitaires & règles métier ---
function toast(msg) {
  const el = document.getElementById("toast");
  if (!el) return;
  el.textContent = msg;
  el.classList.remove("hidden");
  clearTimeout(toast._timer);
  toast._timer = setTimeout(() => el.classList.add("hidden"), 2500);
}

function uid() { return Date.now().toString(36) + Math.random().toString(36).slice(2, 7); }

function formatDate(iso) {
  if (!iso) return "Jamais";
  const d = new Date(iso);
  return isNaN(d.getTime()) ? String(iso) : d.toLocaleString("fr-FR", { dateStyle: "short", timeStyle: "short" });
}

function isEnginActif(val) {
  if (val === false || val === 0) return false;
  if (typeof val === "string") {
    const s = val.trim().toLowerCase();
    if (["false", "0", "non", "inactif"].includes(s)) return false;
  }
  return true;
}

function getEnginsList() {
  if (Array.isArray(db.engins) && db.engins.length) {
    return [...db.engins]
      .filter(e => isEnginActif(e.actif))
      .sort((a, b) => (Number(a.ordre) || 999) - (Number(b.ordre) || 999))
      .map(e => String(e.nom || e.id || "").trim())
      .filter(Boolean);
  }
  return typeof ENGINS !== "undefined" ? ENGINS : [];
}

function getLotsForEngin(engin) {
  const target = String(engin || "").trim().toLowerCase();
  return (Array.isArray(db.lots) ? db.lots : [])
    .filter(l => String(l.engin || "").trim().toLowerCase() === target);
}

function getLotStatus(lot) {
  if (!lot) return { label: "Inconnu", cls: "badge-warn" };
  if (!isEnginActif(lot.actif)) return { label: "Indisponible", cls: "badge-bad" };

  const items = (db.items || []).filter(i => i.lotId === lot.id);
  if (!items.length) return { label: "Vide", cls: "badge-warn" };

  const unchecked = items.some(i => !i.lastCheck);
  if (unchecked) return { label: "À vérifier", cls: "badge-warn" };

  const maxAgeMs = getFreqDays(lot.freq || "Mensuelle") * 24 * 3600 * 1000;
  const oldestTs = Math.min(...items.map(i => toMs(i.lastCheck)));
  if (!oldestTs || (Date.now() - oldestTs) > maxAgeMs) {
    return { label: "En retard", cls: "badge-bad" };
  }
  return { label: "À jour", cls: "badge-ok" };
}

function isAriItem(item) { return item.type === "pression" || /\bari\b/i.test(item.name || ""); }
function isHospitalEligible(item) { return /\b(atelle|attelle|mid)\b/i.test(`${item.name || ""} ${item.zone || ""}`); }
function isHospitalSupport(engin) {
  const e = String(engin || "").trim().toLowerCase();
  return e === "vsav" || e === "lot iups" || e === "iups";
}

function getFreqDays(freq) {
  const f = String(freq || "").toLowerCase();
  if (f.startsWith("hebdo")) return 7;
  if (f.startsWith("mens")) return 30;
  if (f.startsWith("trim")) return 90;
  return 14;
}

function isItemOverdue(item) {
  if (!item || !item.lastCheck) return true;
  const ts = toMs(item.lastCheck);
  if (!ts) return true;
  const maxAgeMs = getFreqDays(item.freq) * 24 * 3600 * 1000;
  return (Date.now() - ts) > maxAgeMs;
}

function normalizePhotoUrl(url) {
  if (!url) return "";
  const s = String(url).trim();
  if (s.startsWith("data:image/")) return s;
  const mUc = s.match(/[?&]id=([a-zA-Z0-9_-]+)/);
  if (s.includes("drive.google.com") && mUc) return `https://drive.google.com/thumbnail?id=${mUc[1]}&sz=w1200`;
  const mFile = s.match(/drive\.google\.com\/file\/d\/([a-zA-Z0-9_-]+)/);
  if (mFile) return `https://drive.google.com/thumbnail?id=${mFile[1]}&sz=w1200`;
  return s;
}
