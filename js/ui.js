// ==========================================================================
// Helpers UI, médias, couleurs engins & thèmes
// ==========================================================================

function escapeHtml(str) {
  return String(str ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function toast(msg) {
  const el = document.getElementById("toast");
  if (!el) return;
  el.textContent = msg;
  el.classList.remove("hidden");
  clearTimeout(toast._timer);
  toast._timer = setTimeout(() => el.classList.add("hidden"), 2600);
}

function uid() {
  return Date.now().toString(36) + Math.random().toString(36).slice(2, 7);
}

function formatDate(iso) {
  if (!iso) return "Jamais";
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? String(iso) : d.toLocaleString("fr-FR", { dateStyle: "short", timeStyle: "short" });
}

function getLastAgent() {
  return localStorage.getItem(AGENT_STORAGE_KEY) || "";
}

function saveLastAgent(name) {
  const clean = String(name || "").trim();
  if (clean) localStorage.setItem(AGENT_STORAGE_KEY, clean);
}

function enginSlug(engin) {
  return String(engin || "").trim().toLowerCase().replace(/[^a-z0-9]+/g, "-");
}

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

  const used = new Set([...Object.values(FIXED_ENGIN_COLORS), ...Object.values(map)]);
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

function applyEnginTheme(engin) {
  const slug = enginSlug(engin);
  const color = slug ? assignColorForEngin(engin) : "";
  [document.body, document.querySelector("main.container")].forEach(el => {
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

document.addEventListener("keydown", e => {
  if (e.key === "Escape") {
    closePhotoModal();
    if (typeof closeInterConfirmModal === "function") closeInterConfirmModal();
  }
});

document.addEventListener("click", e => {
  const thumb = e.target.closest("[data-photo-src]");
  if (!thumb) return;
  openPhotoModal(thumb.getAttribute("data-photo-src") || "", thumb.getAttribute("data-photo-title") || "Photo");
});

async function compressPhoto(fileInput, maxSide = 520, quality = 0.52, maxChars = 42000) {
  const file = fileInput?.files?.[0];
  if (!file) return "";
  const dataUrl = await new Promise(resolve => {
    const reader = new FileReader();
    reader.onload = ev => resolve(ev.target.result || "");
    reader.readAsDataURL(file);
  });
  const img = await new Promise(resolve => {
    const image = new Image();
    image.onload = () => resolve(image);
    image.onerror = () => resolve(null);
    image.src = dataUrl;
  });
  if (!img) return "";

  let side = maxSide;
  let q = quality;
  let result = "";
  for (let i = 0; i < 5; i++) {
    const canvas = document.createElement("canvas");
    let w = img.width;
    let h = img.height;
    if (w > side || h > side) {
      if (w > h) { h = Math.round((h * side) / w); w = side; }
      else { w = Math.round((w * side) / h); h = side; }
    }
    canvas.width = w;
    canvas.height = h;
    canvas.getContext("2d").drawImage(img, 0, 0, w, h);
    result = canvas.toDataURL("image/jpeg", q);
    if (result.length <= maxChars) break;
    side = Math.round(side * 0.78);
    q = Math.max(0.28, q - 0.08);
  }
  toast(`Photo compressée (~${Math.round((result.length * 0.75) / 1024)} Ko)`);
  return result;
}
