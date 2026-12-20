// Données par défaut, persistance locale & synchronisation Google Sheets

const defaultData = {
  adminPin: "1234",
  items: [
    { id: "i1", engin: "FPTGP", zone: "Cabine", name: "ARI Dräger n°1", type: "pression", expectedQty: 1, freq: "Hebdomadaire", photo: "", lastCheck: null, statut: "Présent", statutNote: "", statutDate: null },
    { id: "i2", engin: "FPTGP", zone: "Coffre 1", name: "Lance LDV 500", type: "unitaire", expectedQty: 1, freq: "Hebdomadaire", photo: "", lastCheck: null, statut: "Présent", statutNote: "", statutDate: null },
    { id: "i3", engin: "VTU", zone: "Lot signalisation", name: "Cônes de Lübeck", type: "quantite", expectedQty: 6, freq: "Mensuelle", photo: "", lastCheck: null, statut: "Présent", statutNote: "", statutDate: null },
    { id: "i4", engin: "VSAV", zone: "Pharmacie", name: "Attelle dépression membre supérieur", type: "unitaire", expectedQty: 1, freq: "Hebdomadaire", photo: "", lastCheck: null, statut: "Présent", statutNote: "", statutDate: null },
    { id: "i5", engin: "VSAV", zone: "Pharmacie", name: "MID pédiatrique", type: "unitaire", expectedQty: 1, freq: "Hebdomadaire", photo: "", lastCheck: null, statut: "Présent", statutNote: "", statutDate: null }
  ],
  checks: [],
  anomalies: []
};

let db = loadDB();
let isAdmin = false;
let currentVerifEngin = "";

// Stockage & synchro
function loadDB() {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return structuredClone(defaultData);
    const parsed = JSON.parse(raw);
    return { ...structuredClone(defaultData), ...parsed, adminPin: String(parsed.adminPin || "1234") };
  } catch {
    return structuredClone(defaultData);
  }
}

function setSyncStatus(text) {
  const el = document.getElementById("syncPill");
  if (el) el.textContent = text;
}

function saveDB() {
  localStorage.setItem(STORAGE_KEY, JSON.stringify(db));
  if (SHEET_API_URL) pushToCloud(false);
  else setSyncStatus("Local");
}

async function syncFromCloud(showToast) {
  if (!SHEET_API_URL) {
    setSyncStatus("Local");
    if (showToast) toast("Mode local actif (URL Sheets non configurée)");
    return;
  }
  setSyncStatus("Synchro...");
  try {
    const res = await fetch(SHEET_API_URL);
    const cloud = await res.json();
    if (cloud && Array.isArray(cloud.items)) {
      db = {
        adminPin: String(cloud.adminPin || db.adminPin || "1234"),
        engins: Array.isArray(cloud.engins) ? cloud.engins : (db.engins || []),
        items: cloud.items.map(i => ({
          ...i,
          expectedQty: Number(i.expectedQty) || 1,
          lastCheck: i.lastCheck || null,
          statut: i.statut || "Présent",
          statutNote: i.statutNote || "",
          statutDate: i.statutDate || null
        })),
        checks: Array.isArray(cloud.checks) ? cloud.checks : [],
        anomalies: Array.isArray(cloud.anomalies) ? cloud.anomalies : []
      };
      localStorage.setItem(STORAGE_KEY, JSON.stringify(db));
      setSyncStatus("Sheets OK");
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
  } catch {
    setSyncStatus("Hors ligne");
    if (showToast) toast("Impossible de joindre Google Sheets");
  }
}

async function pushToCloud(showToast) {
  if (!SHEET_API_URL) return;
  setSyncStatus("Envoi...");
  try {
    const isSafePhoto = (p) => {
      if (!p) return "";
      const s = String(p);
      if (s.startsWith("http://") || s.startsWith("https://")) return s;
      return s.length <= 180000 ? s : "";
    };
    const payload = {
      adminPin: String(db.adminPin || "1234"),
      engins: Array.isArray(db.engins) ? db.engins : [],
      items: (db.items || []).map(i => ({ ...i, photo: isSafePhoto(i.photo) })),
      checks: db.checks || [],
      anomalies: (db.anomalies || []).map(a => ({ ...a, photo: isSafePhoto(a.photo) }))
    };
    await fetch(SHEET_API_URL, {
      method: "POST",
      mode: "no-cors",
      headers: { "Content-Type": "text/plain;charset=utf-8" },
      body: JSON.stringify(payload)
    });
    setSyncStatus("Sheets OK");
    if (showToast) toast("Envoyé vers Sheets & Drive");
  } catch {
    setSyncStatus("En attente");
    if (showToast) toast("Erreur d'envoi Sheets");
  }
}

// Utilitaires & règles métier
function toast(msg) {
  const el = document.getElementById("toast");
  if (!el) return;
  el.textContent = msg;
  el.classList.remove("hidden");
  setTimeout(() => el.classList.add("hidden"), 2500);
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

function isAriItem(item) { return item.type === "pression" || /\bari\b/i.test(item.name || ""); }

function isHospitalEligible(item) { return /\b(atelle|attelle|mid)\b/i.test(`${item.name || ""} ${item.zone || ""}`); }

function isHospitalSupport(engin) {
  const e = String(engin || "").trim().toLowerCase();
  return e === "vsav" || e === "lot iups" || e === "iups";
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
