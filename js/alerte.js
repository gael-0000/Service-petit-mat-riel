document.addEventListener("DOMContentLoaded", () => {
  updateSyncBadge();
  const agentEl = document.getElementById("alerteAgent");
  if (agentEl) agentEl.value = getLastAgent();
  populateAlerteEngins();
  syncFromCloud(false).then(populateAlerteEngins);
});

function populateAlerteEngins() {
  const sel = document.getElementById("alerteEngin");
  if (!sel) return;
  const engins = getEnginsList();
  sel.innerHTML = engins.map(e => `<option value="${escapeHtml(e)}">${escapeHtml(e)}</option>`).join("");
  onAlerteEnginChange();
}

function onAlerteEnginChange() {
  const engin = document.getElementById("alerteEngin")?.value || "";
  const lotSel = document.getElementById("alerteLot");
  if (!lotSel) return;
  const lots = getLotsForEngin(engin);
  lotSel.innerHTML =
    `<option value="ALL">Tout l'engin</option>` +
    `<option value="FIXED">Matériel fixe</option>` +
    lots.map(l => `<option value="${escapeHtml(l.id)}">${escapeHtml(l.nom)}</option>`).join("");
  onAlerteLotChange();
}

function onAlerteLotChange() {
  const engin = document.getElementById("alerteEngin")?.value || "";
  const lotVal = document.getElementById("alerteLot")?.value || "ALL";
  const itemSel = document.getElementById("alerteItem");
  if (!itemSel) return;
  let items = (db.items || []).filter(i => i.engin === engin);
  if (lotVal === "FIXED") items = items.filter(i => !i.lotId);
  else if (lotVal !== "ALL") items = items.filter(i => i.lotId === lotVal);

  itemSel.innerHTML =
    items.map(i => `<option value="${escapeHtml(i.id)}">${escapeHtml(i.name)}</option>`).join("") +
    `<option value="AUTRE">Autre matériel</option>`;
}

function onAlerteScopeChange() {
  const isLot = document.getElementById("alerteScope")?.value === "LOT";
  document.getElementById("alerteItemWrap")?.classList.toggle("hidden", isLot);
}

async function submitHorsVerif() {
  const comment = (document.getElementById("alerteComment")?.value || "").trim();
  if (!comment) { toast("Indiquez le motif"); return; }

  const agent = (document.getElementById("alerteAgent")?.value || getLastAgent() || "Non précisé").trim();
  saveLastAgent(agent);
  const engin = document.getElementById("alerteEngin")?.value || "";
  const lotVal = document.getElementById("alerteLot")?.value || "ALL";
  const scope = document.getElementById("alerteScope")?.value || "ITEM";
  const lotObj = (lotVal !== "ALL" && lotVal !== "FIXED") ? (db.lots || []).find(l => l.id === lotVal) : null;
  const itemId = document.getElementById("alerteItem")?.value || "AUTRE";
  const found = (db.items || []).find(i => i.id === itemId);
  const photo = await compressPhoto(document.getElementById("alertePhoto"));

  const itemName = scope === "LOT" && lotObj
    ? `Lot : ${lotObj.nom}`
    : (found ? found.name : "Autre matériel");

  db.anomalies.unshift({
    id: uid(),
    date: new Date().toISOString(),
    agent,
    engin,
    zone: lotObj ? lotObj.nom : (found?.zone || "Général"),
    lotId: lotObj ? lotObj.id : "",
    itemId: found ? found.id : null,
    itemName,
    comment,
    photo,
    source: "Hors vérif",
    status: "À faire",
    updates: []
  });
  saveDB(true);
  toast("Alerte transmise");
  document.getElementById("anomalyForm").reset();
  onAlerteEnginChange();
}
