document.addEventListener("DOMContentLoaded", () => {
  updateSyncBadge();
  populateHospitalEngins();
  renderHospitalBoard();
  syncFromCloud(false).then(() => {
    populateHospitalEngins();
    renderHospitalBoard();
  });
});

function isIupsLotName_(name) {
  return /\bq?iups\b/i.test(String(name || ""));
}

function getIupsLotIds_() {
  return new Set(
    (db.lots || [])
      .filter(l => isIupsLotName_(l.nom))
      .map(l => String(l.id))
  );
}

function isItemInIupsLot(item) {
  if (!item) return false;
  const lotIds = getIupsLotIds_();
  if (item.lotId && lotIds.has(String(item.lotId))) return true;
  return isIupsLotName_(item.engin) || isIupsLotName_(item.zone);
}

function populateHospitalEngins() {
  const sel = document.getElementById("hospitalEnginFilter");
  if (!sel) return;
  const current = sel.value || "ALL";
  const engins = getEnginsList().filter(e => isHospitalSupport(e));
  const hasIups = (db.lots || []).some(l => isIupsLotName_(l.nom)) ||
    (db.items || []).some(i => !i.deleted && isItemInIupsLot(i));
  const options = [...engins];
  if (hasIups && !options.some(e => isIupsLotName_(e))) {
    options.push("Lot IUPS");
  }
  sel.innerHTML = `<option value="ALL">Tous les engins</option>` +
    options.map(e => `<option value="${escapeHtml(e)}">${escapeHtml(e)}</option>`).join("");
  sel.value = Array.from(sel.options).some(o => o.value === current) ? current : "ALL";
}

function renderHospitalBoard() {
  const wrap = document.getElementById("hospitalBoardList");
  const hist = document.getElementById("hospitalHistoryList");
  if (!wrap) return;

  const enginFilter = document.getElementById("hospitalEnginFilter")?.value || "ALL";
  const statusFilter = document.getElementById("hospitalStatusFilter")?.value || "ALL";

  const base = (db.items || []).filter(i =>
    !i.deleted &&
    !i.suiviHidden &&
    isHospitalEligible(i) &&
    (isHospitalSupport(i.engin, i) || isItemInIupsLot(i))
  );
  const atHospital = base.filter(i => (i.statut || "Présent") === "Hôpital");
  const badge = document.getElementById("hospitalCountBadge");
  if (badge) badge.textContent = `${atHospital.length} à l'hôpital`;

  const list = base.filter(i => {
    const okEngin =
      enginFilter === "ALL" ||
      i.engin === enginFilter ||
      (isIupsLotName_(enginFilter) && isItemInIupsLot(i));
    const okStatus = statusFilter === "ALL" || (i.statut || "Présent") === statusFilter;
    return okEngin && okStatus;
  });

  wrap.innerHTML = `
    <div class="card" style="margin-top:10px;">
      <label for="hospAgent">Agent (prêt / retour)</label>
      <input id="hospAgent" type="text" value="${escapeHtml(getLastAgent())}" placeholder="Ex : Dupont" onchange="saveLastAgent(this.value)">
    </div>
  ` + (list.length ? list.map(item => {
    const s = item.statut || "Présent";
    const isHosp = s === "Hôpital";
    const lot = (db.lots || []).find(l => String(l.id) === String(item.lotId));
    const lotLabel = lot ? ` • ${lot.nom}` : "";
    return `
      <div class="item-row">
        <div class="item-head">
          <div>
            <strong>${escapeHtml(item.name)}</strong>
            <span class="badge ${isHosp ? "badge-blue" : "badge-ok"}">${escapeHtml(s)}</span>
            <div class="item-meta">${escapeHtml(item.engin || "Lot")}${escapeHtml(lotLabel)} • ${escapeHtml(item.zone)}${item.statutDate ? ` • ${formatDate(item.statutDate)}` : ""}${item.statutBy ? ` • ${escapeHtml(item.statutBy)}` : ""}</div>
          </div>
        </div>
        <input id="hospNote_${escapeHtml(item.id)}" type="text" value="${escapeHtml(item.statutNote || "")}" placeholder="Destination / remarque...">
        <div class="row-actions">
          <button type="button" class="btn btn-primary btn-sm" onclick="setHospitalStatut('${escapeHtml(item.id)}','Hôpital')">Déposer hôpital</button>
          <button type="button" class="btn btn-ok btn-sm" onclick="setHospitalStatut('${escapeHtml(item.id)}','Présent')">Récupéré</button>
        </div>
      </div>
    `;
  }).join("") : `<div class="empty-state"><strong>Aucune attelle ou MID dans ce filtre</strong></div>`);

  if (hist) {
    const moved = base.filter(i => i.statutDate).sort((a, b) => toMs(b.statutDate) - toMs(a.statutDate)).slice(0, 10);
    hist.innerHTML = moved.length
      ? moved.map(i => `<div class="engin-line"><div><strong>${escapeHtml(i.name)}</strong> <span class="muted">(${escapeHtml(i.statut || "Présent")})</span></div><span class="muted">${formatDate(i.statutDate)} • ${escapeHtml(i.statutBy || "-")}</span></div>`).join("")
      : `<div class="muted">Aucun mouvement enregistré.</div>`;
  }
}

function setHospitalStatut(itemId, statut) {
  const item = (db.items || []).find(i => i.id === itemId);
  if (!item) return;
  const now = new Date().toISOString();
  const agent = (document.getElementById("hospAgent")?.value || getLastAgent() || "Non précisé").trim();
  saveLastAgent(agent);
  item.statut = statut;
  item.suiviHidden = false;
  item.statutNote = (document.getElementById(`hospNote_${itemId}`)?.value || "").trim();
  item.statutBy = agent;
  item.statutDate = now;
  item.updatedAt = now;
  saveDB(true);
  toast(`${item.name} → ${statut}`);
  renderHospitalBoard();
}
