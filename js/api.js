// ==========================================================================
// Persistance, migration, synchro Sheets, auth PIN, logs et règles métier
// ==========================================================================

let db = loadDB();
let pendingQueue = loadQueue();
let isAdmin = false;
let adminToken = "";
let remotePresence = {}; // { [engin]: { clientId, agent, updatedAt } }
let lastSyncAt = "";

const SYNC_EPOCH_KEY = (typeof STORAGE_KEY !== "undefined")
  ? `${STORAGE_KEY}_sync_epoch`
  : "caserne_nouvion_v5_sync_epoch";

const ADMIN_LOGS_KEY = (typeof STORAGE_KEY !== "undefined")
  ? `${STORAGE_KEY}_admin_logs`
  : "caserne_nouvion_v5_admin_logs";

function loadAdminLogs() {
  try {
    const raw = localStorage.getItem(ADMIN_LOGS_KEY);
    const arr = raw ? JSON.parse(raw) : [];
    return Array.isArray(arr) ? arr : [];
  } catch {
    return [];
  }
}

let adminLogs = loadAdminLogs();

function logAdminEvent(level, action, message, meta = null) {
  const entry = {
    id: typeof uid === "function" ? uid() : String(Date.now()) + Math.random().toString(36).slice(2, 6),
    date: new Date().toISOString(),
    level: String(level || "INFO").toUpperCase(),
    action: String(action || "system"),
    message: String(message || ""),
    meta: meta || null
  };
  adminLogs = [entry, ...adminLogs].slice(0, 200);
  try {
    localStorage.setItem(ADMIN_LOGS_KEY, JSON.stringify(adminLogs));
  } catch {}
  return entry;
}

function getAdminLogs() {
  return adminLogs;
}

function clearAdminLogs() {
  adminLogs = [];
  try {
    localStorage.removeItem(ADMIN_LOGS_KEY);
  } catch {}
}

// Identifiant client et état local
function getClientId() {
  const key = (typeof CLIENT_ID_KEY !== "undefined") ? CLIENT_ID_KEY : "caserne_nouvion_v5_client_id";
  let id = localStorage.getItem(key);
  if (!id) {
    id = uid();
    localStorage.setItem(key, id);
  }
  return id;
}

function getLocalSyncEpoch() {
  return localStorage.getItem(SYNC_EPOCH_KEY) || "";
}

function setLocalSyncEpoch(epoch) {
  if (epoch) localStorage.setItem(SYNC_EPOCH_KEY, String(epoch));
  else localStorage.removeItem(SYNC_EPOCH_KEY);
}

function loadDB() {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return migrateDB(DEFAULT_DB);
    return migrateDB(JSON.parse(raw));
  } catch {
    return migrateDB(DEFAULT_DB);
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
  const offline = !navigator.onLine;
  el.classList.toggle("offline", offline && !SHEET_API_URL);
  if (overrideText) {
    el.textContent = pendingQueue.length ? `${overrideText} (${pendingQueue.length})` : overrideText;
    return;
  }
  if (!SHEET_API_URL) {
    el.textContent = pendingQueue.length ? `Local (${pendingQueue.length})` : (offline ? "Hors ligne" : "Local");
    return;
  }
  el.textContent = pendingQueue.length ? `En attente (${pendingQueue.length})` : (offline ? "Hors ligne" : "Sheets OK");
}

function saveDB(syncCloud = true) {
  db = migrateDB(db);
  localStorage.setItem(STORAGE_KEY, JSON.stringify(db));
  if (syncCloud && SHEET_API_URL) pushToCloud(false);
  else updateSyncBadge();
}

// Fusion et anti-résurrection
function toMs(v) {
  if (!v) return 0;
  const t = new Date(v).getTime();
  return Number.isNaN(t) ? 0 : t;
}

function mergeArraysById(localArr, cloudArr, dateFields) {
  const allFields = [...dateFields, "deletedAt", "updatedAt"];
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
    const localTs = Math.max(...allFields.map(f => toMs(row[f])));
    const cloudTs = Math.max(...allFields.map(f => toMs(existing[f])));
    const merged = localTs > cloudTs ? { ...existing, ...row } : { ...row, ...existing };

    const localDel = Boolean(row.deleted);
    const cloudDel = Boolean(existing.deleted);
    const localDelMs = toMs(row.deletedAt);
    const cloudDelMs = toMs(existing.deletedAt);
    const maxNonDelMs = Math.max(...dateFields.map(f => Math.max(toMs(row[f]), toMs(existing[f]))));

    if (cloudDel && !localDel && cloudDelMs >= localDelMs && cloudDelMs >= maxNonDelMs) {
      merged.deleted = true;
      merged.deletedAt = existing.deletedAt;
    } else if (localDel && !cloudDel && localDelMs >= cloudDelMs && localDelMs >= maxNonDelMs) {
      merged.deleted = true;
      merged.deletedAt = row.deletedAt;
    } else if (localDel && cloudDel) {
      merged.deleted = true;
      merged.deletedAt = cloudDelMs >= localDelMs ? existing.deletedAt : row.deletedAt;
    } else {
      merged.deleted = false;
    }

    if (row._localOnly) merged._localOnly = true;
    map.set(key, merged);
  });
  return Array.from(map.values());
}

// Présence multi-poste (fusion locale + éventuel retour cloud)
function setLocalPresence(engin, agent = "") {
  if (!engin || typeof touchEnginPresence !== "function") return;
  touchEnginPresence(engin, agent);
}

function getRemoteOrLocalPresence(engin, ttlMs = 4 * 60 * 1000) {
  const myId = getClientId();
  const remote = remotePresence?.[engin];
  if (remote && remote.clientId && remote.clientId !== myId) {
    if (Date.now() - toMs(remote.updatedAt) <= ttlMs) return remote;
  }
  if (typeof getActiveEnginPresence === "function") {
    return getActiveEnginPresence(engin, ttlMs);
  }
  return null;
}

// Auth Admin PIN (déléguée à Apps Script)
async function authAdminWithPin(pin) {
  const cleanPin = String(pin || "").trim();
  if (!cleanPin) return { ok: false, error: "Code PIN requis." };
  if (!SHEET_API_URL) return { ok: false, error: "URL Google Apps Script non configurée." };
  try {
    const res = await fetch(SHEET_API_URL, {
      method: "POST",
      headers: { "Content-Type": "text/plain;charset=utf-8" },
      body: JSON.stringify({ action: "verifyPin", pin: cleanPin, clientId: getClientId() })
    });
    const data = await res.json();
    if (data && data.ok && data.token) {
      adminToken = data.token;
      isAdmin = true;
      logAdminEvent("INFO", "verifyPin", `Connexion Admin (${data.role || "superadmin"})`);
      return { ok: true, role: data.role || "superadmin" };
    }
    const errMsg = (data && data.error) || "Code PIN incorrect.";
    logAdminEvent("WARN", "verifyPin", errMsg);
    return { ok: false, error: errMsg };
  } catch {
    logAdminEvent("ERROR", "verifyPin", "Vérification impossible hors ligne.");
    return { ok: false, error: "Vérification impossible hors ligne." };
  }
}

async function remoteUpdatePin(newPin, targetRole = "superadmin") {
  const cleanPin = String(newPin || "").trim();
  if (cleanPin.length < 4) return { ok: false, error: "4 caractères minimum." };
  if (!SHEET_API_URL || !adminToken) return { ok: false, error: "Session Admin requise." };
  try {
    const res = await fetch(SHEET_API_URL, {
      method: "POST",
      headers: { "Content-Type": "text/plain;charset=utf-8" },
      body: JSON.stringify({
        action: "updatePin",
        token: adminToken,
        targetRole,
        newPin: cleanPin,
        clientId: getClientId()
      })
    });
    const data = await res.json();
    if (data && data.ok) {
      logAdminEvent("INFO", "updatePin", `PIN mis à jour pour le rôle ${targetRole}`);
      return { ok: true };
    }
    const errMsg = (data && data.error) || "Erreur PIN.";
    logAdminEvent("ERROR", "updatePin", errMsg, { targetRole });
    return { ok: false, error: errMsg };
  } catch {
    logAdminEvent("ERROR", "updatePin", "Impossible de joindre le serveur.", { targetRole });
    return { ok: false, error: "Impossible de joindre le serveur." };
  }
}

// Synchronisation Google Sheets (file d'attente hors-ligne)
function buildSyncPayload(includeEngins = isAdmin) {
  const isSafePhoto = p => {
    if (!p) return "";
    const s = String(p);
    if (s.startsWith("http://") || s.startsWith("https://")) return s;
    return s.length <= 180000 ? s : "";
  };
  const syncableSessions = (db.verifSessions || [])
    .filter(s => s && !s._localOnly)
    .map(s => {
      const copy = { ...s };
      delete copy._localOnly;
      return copy;
    });

  const activePresence = (typeof activeEngin !== "undefined" && activeEngin)
    ? { engin: activeEngin, agent: (typeof getLastAgent === "function" ? getLastAgent() : ""), updatedAt: new Date().toISOString() }
    : null;

  return {
    action: "sync",
    token: adminToken || "",
    clientId: getClientId(),
    syncEpoch: getLocalSyncEpoch(),
    presence: activePresence,
    engins: includeEngins && Array.isArray(db.engins) ? db.engins : [],
    lots: includeEngins && Array.isArray(db.lots) ? db.lots : undefined,
    sectionOrder: includeEngins && db.sectionOrder && typeof db.sectionOrder === "object"
      ? db.sectionOrder
      : undefined,
    items: (db.items || []).map(i => ({ ...i, photo: isSafePhoto(i.photo) })),
    checks: db.checks || [],
    anomalies: (db.anomalies || []).map(a => ({ ...a, photo: isSafePhoto(a.photo) })),
    verifSessions: syncableSessions
  };
}

async function flushQueue() {
  if (!SHEET_API_URL || !pendingQueue.length || !navigator.onLine) return;
  const localEpoch = getLocalSyncEpoch();
  const remaining = [];
  for (const job of pendingQueue) {
    if (localEpoch && job.syncEpoch && job.syncEpoch !== localEpoch) {
      logAdminEvent("WARN", "flushQueue", "Job ignoré (epoch obsolète)", { jobEpoch: job.syncEpoch, localEpoch });
      continue;
    }
    try {
      await fetch(SHEET_API_URL, {
        method: "POST",
        mode: "no-cors",
        headers: { "Content-Type": "text/plain;charset=utf-8" },
        body: JSON.stringify({ ...job, token: adminToken || job.token || "" })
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
    updateSyncBadge();
    if (showToast) toast("Mode local actif");
    return;
  }
  updateSyncBadge("Synchro...");
  try {
    const res = await fetch(SHEET_API_URL, { cache: "no-store" });
    const cloud = await res.json();
    if (cloud && cloud.presence && typeof cloud.presence === "object") {
      remotePresence = cloud.presence;
    }
    if (cloud && Array.isArray(cloud.items)) {
      const migratedCloud = migrateDB(cloud);
      const cloudEpoch = String(cloud.syncEpoch || "");
      const localEpoch = getLocalSyncEpoch();
      const epochChanged = Boolean(cloudEpoch && cloudEpoch !== localEpoch);

      if (epochChanged) {
        pendingQueue = [];
        saveQueue();
        db = migratedCloud;
        setLocalSyncEpoch(cloudEpoch);
        localStorage.setItem(STORAGE_KEY, JSON.stringify(db));
        lastSyncAt = new Date().toISOString();
        updateSyncBadge("Sheets OK");
        logAdminEvent("INFO", "syncFromCloud", "Base réinitialisée depuis Sheets", { cloudEpoch });
        if (showToast) toast("Base réinitialisée depuis Sheets");
        return;
      }

      if (cloudEpoch) setLocalSyncEpoch(cloudEpoch);

      if (pendingQueue.length > 0) {
        await flushQueue();
      }

      const mergedSectionOrder = {
        ...(db.sectionOrder || {}),
        ...(migratedCloud.sectionOrder || {})
      };
      db = migrateDB({
        engins: migratedCloud.engins.length ? migratedCloud.engins : db.engins,
        lots: migratedCloud.lots.length ? migratedCloud.lots : db.lots,
        sectionOrder: mergedSectionOrder,
        items: mergeArraysById(db.items, migratedCloud.items, ["lastCheck", "statutDate", "updatedAt"]),
        checks: mergeArraysById(db.checks, migratedCloud.checks, ["date"]),
        anomalies: mergeArraysById(db.anomalies, migratedCloud.anomalies, ["date", "updatedAt"]),
        verifSessions: mergeArraysById(db.verifSessions, migratedCloud.verifSessions, ["updatedAt"])
      });
      localStorage.setItem(STORAGE_KEY, JSON.stringify(db));
      lastSyncAt = new Date().toISOString();
      updateSyncBadge("Sheets OK");
      if (showToast) toast("Données synchronisées");
    }
  } catch (err) {
    console.error("syncFromCloud error:", err);
    updateSyncBadge("Hors ligne");
    logAdminEvent("ERROR", "syncFromCloud", String(err?.message || err || "Erreur synchro réseau"));
    if (showToast) toast("Erreur synchro : réseau");
  }
}

async function pushToCloud(showToast) {
  if (!SHEET_API_URL) return;
  const payload = buildSyncPayload(isAdmin);
  if (!navigator.onLine) {
    pendingQueue.push(payload);
    saveQueue();
    logAdminEvent("WARN", "pushToCloud", "Hors ligne : ajout en file d'attente");
    if (showToast) toast("Hors ligne : mis en file d'attente");
    return;
  }
  updateSyncBadge("Envoi...");
  try {
    await fetch(SHEET_API_URL, {
      method: "POST",
      mode: "no-cors",
      headers: { "Content-Type": "text/plain;charset=utf-8" },
      body: JSON.stringify(payload)
    });
    await flushQueue();
    lastSyncAt = new Date().toISOString();
    updateSyncBadge("Sheets OK");
    if (showToast) toast("Envoyé vers Sheets");
  } catch {
    pendingQueue.push(payload);
    saveQueue();
    logAdminEvent("ERROR", "pushToCloud", "Envoi différé (file d'attente)");
    if (showToast) toast("Envoi différé (file d'attente)");
  }
}

async function forcePushToCloud() {
  if (!SHEET_API_URL) { toast("Aucune URL Apps Script"); return; }
  if (!isAdmin || !adminToken) { toast("Connexion Admin requise"); return; }
  if (!confirm("Forcer l'envoi vers Google Sheets et écraser l'état actuel du classeur avec cet appareil ?")) return;

  const nextEpoch = new Date().toISOString();
  const payload = {
    ...buildSyncPayload(true),
    syncEpoch: nextEpoch,
    forceReplace: true
  };
  updateSyncBadge("Force...");
  try {
    await fetch(SHEET_API_URL, {
      method: "POST",
      mode: "no-cors",
      headers: { "Content-Type": "text/plain;charset=utf-8" },
      body: JSON.stringify(payload)
    });
    pendingQueue = [];
    saveQueue();
    setLocalSyncEpoch(nextEpoch);
    logAdminEvent("WARN", "forcePushToCloud", "Écrasement forcé de Google Sheets", { nextEpoch });
    toast("Envoi forcé lancé — synchro dans 4 s");
    setTimeout(() => syncFromCloud(true), 4000);
  } catch {
    logAdminEvent("ERROR", "forcePushToCloud", "Échec de l'envoi forcé");
    toast("Échec de l'envoi forcé");
    updateSyncBadge("Erreur");
  }
}

window.addEventListener("online", () => {
  flushQueue().then(() => setTimeout(() => syncFromCloud(false), 1500));
});
window.addEventListener("offline", () => updateSyncBadge());

// Règles métier communes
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
  return ENGINS;
}

function getLotsForEngin(engin) {
  const target = String(engin || "").trim().toLowerCase();
  return (db.lots || []).filter(l => String(l.engin || "").trim().toLowerCase() === target);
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
  return (Date.now() - ts) > getFreqDays(item.freq) * 24 * 3600 * 1000;
}

function getLotStatus(lot) {
  if (!lot) return { label: "Inconnu", cls: "badge-warn" };
  if (!isEnginActif(lot.actif)) return { label: "Indisponible", cls: "badge-bad" };
  const items = (db.items || []).filter(i => !i.deleted && i.lotId === lot.id);
  if (!items.length) return { label: "Vide", cls: "badge-warn" };
  if (items.some(i => !i.lastCheck)) return { label: "À vérifier", cls: "badge-warn" };
  const oldestTs = Math.min(...items.map(i => toMs(i.lastCheck)));
  if (!oldestTs || (Date.now() - oldestTs) > getFreqDays(lot.freq) * 24 * 3600 * 1000) {
    return { label: "En retard", cls: "badge-bad" };
  }
  return { label: "À jour", cls: "badge-ok" };
}

function isAriItem(item) { return item.type === "pression" || /\bari\b/i.test(item.name || ""); }
function isHospitalEligible(item) {
  if (!item || item.deleted || item.suiviHidden) return false;
  const name = String(item.name || "");
  if (/\bact\b/i.test(name)) return false;
  return /\b(atelle|attelle|mid)\b/i.test(name);
}
function isHospitalSupport(engin, item = null) {
  const e = String(engin || "").trim().toLowerCase();
  if (e === "vsav" || e === "lot iups" || e === "iups" || e === "q iups" || e === "q-iups") return true;
  if (item && item.lotId && Array.isArray(db?.lots)) {
    const lot = db.lots.find(l => String(l.id) === String(item.lotId));
    if (lot && /\bq?iups\b/i.test(String(lot.nom || ""))) return true;
  }
  return false;
}
function hasAdblue(engin) {
  const s = enginSlug(engin);
  return s.includes("vsav") || s.includes("fpt") || s.includes("fourgon") || s.includes("mpr");
}

function isItemAvailableForVerif(item) {
  if (!item || item.deleted) return false;
  const statut = String(item.statut || "Présent").trim().toLowerCase();
  if (statut !== "présent" && statut !== "present") return false;
  if (item.lotId) {
    const lot = (db.lots || []).find(l => l.id === item.lotId);
    if (lot && !isEnginActif(lot.actif)) return false;
  }
  return true;
}

function getOpenAnomalyForItem(itemId) {
  if (!itemId) return null;
  return (db.anomalies || []).find(a => !a.deleted && a.itemId === itemId && a.status !== "Géré") || null;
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
