document.addEventListener("DOMContentLoaded", () => {
  updateSyncBadge();
  renderInterBanner();
  syncFromCloud(false).then(() => renderInterBanner());
});

function renderInterBanner() {
  const banner = document.getElementById("interAlertBanner");
  if (!banner) return;
  const pending = (db.verifSessions || []).filter(s => s.status === "inter_interrompue" || s.status === "en_cours");
  if (!pending.length) {
    banner.classList.add("hidden");
    return;
  }
  const latest = pending[0];
  document.getElementById("interAlertText").textContent =
    `${pending.length} vérification(s) interrompue(s) — ${latest.engin}`;
  document.getElementById("interAlertSub").textContent =
    `Dernier agent : ${latest.lastAgent || "Non précisé"} • ${formatDate(latest.updatedAt)}`;
  banner.classList.remove("hidden");
}
