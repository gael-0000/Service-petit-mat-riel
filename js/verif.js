// ==========================================================================
// Moteur de vérification  : volets, sacs/appareils/sous-parties, INTER et reprise
// ==========================================================================

let activeEngin = "";
let activeSession = null;
let inactivityTimer = null;
let isVerifSubmitting = false;

document.addEventListener("DOMContentLoaded", () => {
  updateSyncBadge();
  renderEnginsGrid();
  const params = new URLSearchParams(window.location.search);
  const enginParam = params.get("engin");
  const resumeInter = params.get("resume") === "inter";
  syncFromCloud(false).then(() => {
    renderEnginsGrid();
    if (resumeInter) {
      const pending = (db.verifSessions || []).find(
        s => !s.deleted && s.status === "inter_interrompue"
      );
      if (pending) openVerifForEngin(pending.engin, pending.id);
    } else if (enginParam) {
      openVerifForEngin(enginParam);
    }
  });
});

function findInterSessionForEngin(engin) {
  return (db.verifSessions || []).find(
    s => !s.deleted && s.engin === engin && s.status === "inter_interrompue"
  ) || null;
}

function hasSessionProgress(sess) {
  if (!sess) return false;
  if (sess.status === "inter_interrompue") return true;
  if (Object.keys(sess.validatedSections || {}).length > 0) return true;

  const hasItemDrafts = Object.values(sess.itemDrafts || {}).some(d => {
    if (!d) return false;
    const hasComment = Boolean(d.comment && String(d.comment).trim());
    const hasPressure = d.pressure !== undefined && d.pressure !== null && String(d.pressure).trim() !== "";
    return d.status === "Anomalie" || hasComment || hasPressure;
  });
  if (hasItemDrafts) return true;

  const v = sess.vehicleDraft;
  if (!v) return false;
  return Boolean(
    (v.comment && String(v.comment).trim()) ||
    (v.niveaux && v.niveaux !== "OK") ||
    (v.eclairage && v.eclairage !== "OK") ||
    (v.gyro && v.gyro !== "OK") ||
    (v.adblue && v.adblue !== "OK") ||
    (v.carburant && v.carburant !== "Plein (4/4)")
  );
}

function renderEnginsGrid() {
  const wrap = document.getElementById("enginsList");
  if (!wrap) return;
  const list = getEnginsList();
  wrap.innerHTML = list.map(e => {
    const safeE = escapeHtml(e);
    const slug = enginSlug(e);
    const color = assignColorForEngin(e);
    const interSess = findInterSessionForEngin(e);
    const openSess = findOpenSessionForEngin(e);
    const badge = interSess
      ? `<span class="badge badge-warn" style="margin-top:4px;">INTER</span>`
      : (openSess && hasSessionProgress(openSess)
          ? `<span class="badge badge-blue" style="margin-top:4px;">En cours</span>`
          : "");
    return `
      <button type="button" class="engin-tile engin-choice" data-engin="${slug}" style="--engin-color: ${color};" onclick="openVerifForEngin('${safeE}')">
        <div class="engin-tile-media">
          <img src="assets/engins/${slug}.png" alt="${safeE}" loading="lazy" onerror="this.closest('.engin-tile').classList.add('no-photo'); this.remove();">
          <span class="engin-tile-placeholder">${safeE}</span>
        </div>
        <div class="engin-tile-bar">${safeE} ${badge}</div>
      </button>
    `;
  }).join("");
}

function findOpenSessionForEngin(engin) {
  return (db.verifSessions ||
