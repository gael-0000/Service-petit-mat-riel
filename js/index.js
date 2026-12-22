// ============
//   Accueil 
// ============

// Initialisation de la page d'accueil et synchro silencieuse au chargement
document.addEventListener("DOMContentLoaded", () => {
  updateSyncBadge();
  renderInterBanner();
  syncFromCloud(false).then(() => renderInterBanner());
});

// Affiche le bandeau uniquement s'il existe au moins une session INTER active
function renderInterBanner() {
  const banner = document.getElementById("interAlertBanner");
  if (!banner) return;

  const pending = (db.verifSessions || []).filter(
    s => s && !s.deleted && s.status === "inter_interrompue"
  );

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
