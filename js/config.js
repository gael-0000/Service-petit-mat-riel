// ==========================================================================
// Configuration, constantes métier & migration de schéma
// ==========================================================================

const STORAGE_KEY = "caserne_nouvion_v5";
const QUEUE_KEY = `${STORAGE_KEY}_queue`;
const CLIENT_ID_KEY = `${STORAGE_KEY}_client_id`;
const AGENT_STORAGE_KEY = `${STORAGE_KEY}_last_agent`;
const PIN_LOCK_KEY = `${STORAGE_KEY}_pin_lock_until`;
const PIN_FAIL_KEY = `${STORAGE_KEY}_pin_fails`;
const ENGIN_COLOR_STORAGE_KEY = `${STORAGE_KEY}_engin_colors_v1`;
const SYNC_EPOCH_STORAGE_KEY = `${STORAGE_KEY}_sync_epoch`;

const SHEET_API_URL = "https://script.google.com/macros/s/AKfycbxLsliPo-HBOcEYo5kSGjzZ87ESVhmLdY6gqply8rTfjl74XO_IBxX57uJ-iz__cz0Cew/exec";

const INACTIVITY_AUTO_SAVE_MS = 15 * 60 * 1000; // 15 min d'inactivité -> envoi auto session INTER
const INTER_LOCK_MS = 15 * 60 * 1000;          // Durée du verrou souple multi-agent

const ENGINS = ["FPTGP", "VTU", "VPA"];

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

const DEFAULT_DB = {
  engins: [],
  lots: [],
  items: [],
  checks: [],
  anomalies: [],
  verifSessions: [],
  sectionOrder: {}
};

function parseBoolConfig_(val, fallback = false) {
  if (val === true || val === false) return val;
  if (val === 1 || val === 0) return Boolean(val);
  if (typeof val === "string") {
    const s = val.trim().toLowerCase();
    if (["true", "1", "oui"].includes(s)) return true;
    if (["false", "0", "non"].includes(s)) return false;
  }
  return fallback;
}

function migrateItem(raw) {
  const item = raw && typeof raw === "object" ? { ...raw } : {};
  const zone = String(item.zone || "Général").trim() || "Général";
  let emplacementType = item.emplacementType || "coffre";
  let sac = String(item.sac || "").trim();
  let sousPartie = String(item.sousPartie || "").trim();

  if (!item.emplacementType && /^sacs?\b/i.test(zone)) {
    emplacementType = "sac";
    const match = zone.match(/^sacs?\s*[-:/]\s*([^-:/]+)(?:\s*[-:/]\s*(.+))?$/i);
    if (match) {
      sac = sac || match[1].trim();
      sousPartie = sousPartie || (match[2] ? match[2].trim() : "");
    } else {
      sac = sac || "Sac principal";
    }
  }

  const deleted = parseBoolConfig_(item.deleted, false);
  const deletedAt = item.deletedAt || null;
  const updatedAt = item.updatedAt || deletedAt || item.statutDate || item.lastCheck || null;
  const suiviHidden = parseBoolConfig_(item.suiviHidden, false);

  return {
    ...item,
    engin: String(item.engin || "").trim(),
    lotId: String(item.lotId || "").trim(),
    emplacementType,
    sac,
    sousPartie,
    zone,
    type: item.type || "unitaire",
    expectedQty: Number(item.expectedQty) || 1,
    freq: item.freq || "Hebdomadaire",
    photo: item.photo || "",
    lastCheck: item.lastCheck || null,
    statut: item.statut || "Présent",
    statutNote: item.statutNote || "",
    statutBy: item.statutBy || "",
    statutDate: item.statutDate || null,
    suiviHidden,
    deleted,
    deletedAt,
    updatedAt
  };
}

function migrateDB(raw) {
  const src = raw && typeof raw === "object" ? raw : {};
  delete src.adminPin;
  delete src.adminPinHash;

  const engins = Array.isArray(src.engins)
    ? src.engins.map((e, idx) =>
        typeof e === "string"
          ? { id: `eng_${idx}`, nom: e, actif: true, ordre: idx + 1 }
          : { ...e, actif: parseBoolConfig_(e.actif, true), ordre: Number(e.ordre) || idx + 1 }
      )
    : [];

  const lots = Array.isArray(src.lots)
    ? src.lots.map(l => ({ ...l, actif: parseBoolConfig_(l.actif, true), freq: l.freq || "Mensuelle" }))
    : [];

  const items = Array.isArray(src.items) ? src.items.map(migrateItem) : [];
  const checks = Array.isArray(src.checks) ? src.checks : [];

  const anomalies = Array.isArray(src.anomalies)
    ? src.anomalies.map(a => {
        const deleted = parseBoolConfig_(a.deleted, false);
        const deletedAt = a.deletedAt || null;
        const updates = Array.isArray(a.updates) ? a.updates : [];
        const lastUpdate = updates.length ? updates[updates.length - 1]?.date : null;
        const status = a.status || "À faire";
        const resolvedAt = a.resolvedAt || (status === "Géré" ? (a.updatedAt || lastUpdate || a.date || null) : null);
        const updatedAt = a.updatedAt || deletedAt || resolvedAt || lastUpdate || a.date || null;
        return {
          ...a,
          status,
          updates,
          deleted,
          deletedAt,
          updatedAt,
          resolvedAt
        };
      })
    : [];

  const verifSessions = Array.isArray(src.verifSessions)
    ? src.verifSessions.map(s => ({
        ...s,
        deleted: parseBoolConfig_(s.deleted, false),
        deletedAt: s.deletedAt || null,
        updatedAt: s.updatedAt || s.deletedAt || s.startedAt || s.createdAt || null
      }))
    : [];

  const sectionOrder =
    src.sectionOrder && typeof src.sectionOrder === "object" && !Array.isArray(src.sectionOrder)
      ? Object.fromEntries(
          Object.entries(src.sectionOrder).map(([k, v]) => [k, Array.isArray(v) ? v.map(String) : []])
        )
      : {};

  return { engins, lots, items, checks, anomalies, verifSessions, sectionOrder };
}

window.addEventListener("error", (e) => {
  console.error("[BUG]", e.message, e.filename, e.lineno);
  const logs = JSON.parse(localStorage.getItem("pm_error_log") || "[]");
  logs.unshift({ at: new Date().toISOString(), msg: e.message, file: e.filename, line: e.lineno });
  localStorage.setItem("pm_error_log", JSON.stringify(logs.slice(0, 20)));
});

window.addEventListener("unhandledrejection", (e) => {
  console.error("[PROMESSE]", e.reason);
});
