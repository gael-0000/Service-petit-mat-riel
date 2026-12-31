// ==========================================================================
// Bilan mensuel imprimable (PDF) & archivage / purge sécurisée
// Dépend de : db, pendingQueue, isAdmin, adminToken, SHEET_API_URL,
//             getClientId, getLocalSyncEpoch, setLocalSyncEpoch,
//             isItemAvailableForVerif, getFreqDays, isHospitalSupport,
//             isHospitalEligible, getEnginsList, toMs
// ==========================================================================

function getMonthBounds(ym) {
  // ym format: "YYYY-MM"
  const [y, m] = String(ym).split("-").map(Number);
  const start = new Date(y, m - 1, 1, 0, 0, 0, 0);
  const end = new Date(y, m, 0, 23, 59, 59, 999);
  const daysInMonth = end.getDate();
  return { year: y, month: m, startMs: start.getTime(), endMs: end.getTime(), daysInMonth };
}

function getExpectedChecksForMonth(item, daysInMonth) {
  if (!isItemAvailableForVerif(item)) return 0;
  const freqDays = getFreqDays(item.freq);
  if (freqDays <= 7) return 4; // Hebdo : 4 contrôles attendus / mois
  if (freqDays <= 14) return 2; // Bimensuel : 2
  if (freqDays <= 31) return 1; // Mensuel : 1
  if (freqDays <= 95) return 0; // Trimestriel : hors quota mensuel strict
  return 0;
}

function formatDurationHours(avgMs) {
  if (!avgMs || avgMs <= 0) return "—";
  const hours = avgMs / (1000 * 60 * 60);
  if (hours < 24) return `${Math.round(hours * 10) / 10} h`;
  return `${Math.round((hours / 24) * 10) / 10} j`;
}

function buildMonthlyReport(ym) {
  const { startMs, endMs, daysInMonth } = getMonthBounds(ym);
  const sixMonthsAgoMs = startMs - 180 * 24 * 3600 * 1000;

  const activeItems = (db.items || []).filter(i => !i.deleted);
  const checksInMonth = (db.checks || []).filter(c => {
    const t = toMs(c.date);
    return t >= startMs && t <= endMs;
  });

  // 1. Calcul Faites / Attendues plafonné par item (anti > 100%)
  const checksByItem = new Map();
  checksInMonth.forEach(c => {
    const key = String(c.itemId || "");
    if (!key) return;
    checksByItem.set(key, (checksByItem.get(key) || 0) + 1);
  });

  const engins = getEnginsList();
  const byEngin = {};
  engins.forEach(e => {
    byEngin[e] = { engin: e, expected: 0, doneCapped: 0, doneRaw: 0, openAnom: 0, closedAnom: 0 };
  });

  let totalExpected = 0;
  let totalDoneCapped = 0;

  activeItems.forEach(item => {
    const exp = getExpectedChecksForMonth(item, daysInMonth);
    const raw = checksByItem.get(String(item.id)) || 0;
    const capped = exp > 0 ? Math.min(raw, exp) : 0;

    totalExpected += exp;
    totalDoneCapped += capped;

    const e = String(item.engin || "").trim();
    if (!byEngin[e]) byEngin[e] = { engin: e, expected: 0, doneCapped: 0, doneRaw: 0, openAnom: 0, closedAnom: 0 };
    byEngin[e].expected += exp;
    byEngin[e].doneCapped += capped;
    byEngin[e].doneRaw += raw;
  });

  // 2. Anomalies du mois, temps moyen de résolution & récurrence (6 mois)
  const anomalies = (db.anomalies || []).filter(a => !a.deleted);
  const createdInMonth = anomalies.filter(a => {
    const t = toMs(a.date);
    return t >= startMs && t <= endMs;
  });
  const closedInMonth = anomalies.filter(a => {
    if (a.status !== "Géré") return false;
    const t = toMs(a.updatedAt || a.date);
    return t >= startMs && t <= endMs;
  });
  const openAll = anomalies.filter(a => a.status !== "Géré");

  let resolutionSumMs = 0;
  let resolutionCount = 0;
  closedInMonth.forEach(a => {
    const start = toMs(a.date);
    const end = toMs(a.updatedAt);
    if (start && end && end >= start) {
      resolutionSumMs += (end - start);
      resolutionCount += 1;
    }
    const e = String(a.engin || "").trim();
    if (byEngin[e]) byEngin[e].closedAnom += 1;
  });

  openAll.forEach(a => {
    const e = String(a.engin || "").trim();
    if (byEngin[e]) byEngin[e].openAnom += 1;
  });

  // Détecteur de récurrence par itemId (mois + 6 mois glissants)
  const recurMap = new Map();
  anomalies.forEach(a => {
    const t = toMs(a.date);
    if (!a.itemId || t < sixMonthsAgoMs || t > endMs) return;
    const key = String(a.itemId);
    const entry = recurMap.get(key) || {
      itemId: key,
      name: a.itemName || a.name || "Matériel inconnu",
      engin: a.engin || "",
      zone: a.zone || "",
      countMonth: 0,
      count6m: 0,
      lastReason: ""
    };
    entry.count6m += 1;
    if (t >= startMs) entry.countMonth += 1;
    if (!entry.lastReason || t >= toMs(entry._lastDate)) {
      entry.lastReason = a.comment || a.motif || "";
      entry._lastDate = a.date;
    }
    recurMap.set(key, entry);
  });

  const recurrentItems = Array.from(recurMap.values())
    .filter(r => r.countMonth >= 2 || r.count6m >= 3)
    .sort((a, b) => (b.countMonth - a.countMonth) || (b.count6m - a.count6m));

  // 3. Suivi Pharmacie / Hôpital (VSAV / IUPS)
  const hospitalItems = activeItems.filter(i =>
    isHospitalSupport(i.engin, i) &&
    isHospitalEligible(i) &&
    String(i.statut || "").toLowerCase().includes("hop")
  );

  // 4. Sessions terminées sur le mois
  const sessionsMonth = (db.verifSessions || []).filter(s => {
    if (s.deleted) return false;
    const t = toMs(s.updatedAt || s.createdAt);
    return t >= startMs && t <= endMs;
  });

  const rate = totalExpected > 0 ? Math.round((totalDoneCapped / totalExpected) * 100) : 100;

  return {
    month: ym,
    generatedAt: new Date().toISOString(),
    rate,
    totalExpected,
    totalDoneCapped,
    totalChecksRaw: checksInMonth.length,
    sessionsCount: sessionsMonth.length,
    createdAnomCount: createdInMonth.length,
    closedAnomCount: closedInMonth.length,
    openAnomCount: openAll.length,
    avgResolutionLabel: formatDurationHours(resolutionCount ? resolutionSumMs / resolutionCount : 0),
    byEngin: Object.values(byEngin),
    openAnomalies: openAll,
    recurrentItems,
    hospitalItems
  };
}

function printMonthlyReport(ym) {
  if (!ym) { toast("Sélectionne un mois."); return; }
  const r = buildMonthlyReport(ym);
  const rateColor = r.rate >= 90 ? "#15803d" : r.rate >= 70 ? "#a16207" : "#b91c1c";

  const win = window.open("", "_blank");
  if (!win) { toast("Autorise les pop-ups pour imprimer le bilan."); return; }

  const enginRows = r.byEngin.map(e => {
    const pct = e.expected > 0 ? Math.round((e.doneCapped / e.expected) * 100) : 100;
    return `<tr>
      <td><strong>${e.engin}</strong></td>
      <td>${e.doneCapped} / ${e.expected} (${pct}%)</td>
      <td>${e.doneRaw}</td>
      <td>${e.openAnom}</td>
      <td>${e.closedAnom}</td>
    </tr>`;
  }).join("");

  const recurRows = r.recurrentItems.length
    ? r.recurrentItems.map(i => `<tr>
        <td>${i.engin} — ${i.zone}</td>
        <td><strong>${i.name}</strong></td>
        <td>${i.countMonth}</td>
        <td>${i.count6m}</td>
        <td>${i.lastReason || "—"}</td>
      </tr>`).join("")
    : `<tr><td colspan="5" style="color:#64748b;text-align:center;">Aucun matériel récurrent sur la période.</td></tr>`;

  win.document.write(`<!DOCTYPE html>
<html lang="fr">
<head>
  <meta charset="UTF-8" />
  <title>Bilan mensuel ${r.month} — Nouvion-sur-Meuse</title>
  <style>
    body { font-family: Arial, sans-serif; color: #0f172a; margin: 20px; }
    h1 { margin: 0; font-size: 18px; }
    .sub { color: #475569; font-size: 12px; margin-bottom: 16px; }
    .kpis { display: grid; grid-template-columns: repeat(4, 1fr); gap: 10px; margin-bottom: 18px; }
    .kpi { border: 1px solid #cbd5e1; border-radius: 8px; padding: 10px; text-align: center; }
    .kpi strong { display: block; font-size: 20px; margin-bottom: 2px; }
    .kpi span { font-size: 11px; color: #475569; }
    h2 { font-size: 14px; border-bottom: 2px solid #075985; padding-bottom: 4px; margin: 18px 0 8px; }
    table { width: 100%; border-collapse: collapse; font-size: 12px; }
    th, td { border: 1px solid #cbd5e1; padding: 6px 8px; text-align: left; }
    th { background: #f1f5f9; }
    @media print { body { margin: 10mm; } button { display: none; } }
  </style>
</head>
<body>
  <div style="display:flex;justify-content:space-between;align-items:center;">
    <div>
      <h1>Sapeurs-Pompiers Nouvion-sur-Meuse — Bilan mensuel (${r.month})</h1>
      <div class="sub">Édité le ${new Date(r.generatedAt).toLocaleString("fr-FR")}</div>
    </div>
    <button onclick="window.print()" style="padding:8px 14px;cursor:pointer;">🖨️ Imprimer / PDF</button>
  </div>

  <div class="kpis">
    <div class="kpi"><strong style="color:${rateColor}">${r.rate}%</strong><span>Réalisation (${r.totalDoneCapped} / ${r.totalExpected})</span></div>
    <div class="kpi"><strong>${r.totalChecksRaw}</strong><span>Vérifs brutes saisies</span></div>
    <div class="kpi"><strong>${r.createdAnomCount} / ${r.closedAnomCount}</strong><span>Anomalies signalées / réglées</span></div>
    <div class="kpi"><strong>${r.avgResolutionLabel}</strong><span>Délai moyen de clôture</span></div>
  </div>

  <h2>État par engin</h2>
  <table>
    <thead><tr><th>Engin</th><th>Faites / Attendues</th><th>Saisies brutes</th><th>Anom. ouvertes</th><th>Anom. réglées</th></tr></thead>
    <tbody>${enginRows}</tbody>
  </table>

  <h2>Matériels à surveiller (récurrence ≥ 2 ce mois ou ≥ 3 sur 6 mois)</h2>
  <table>
    <thead><tr><th>Engin / Zone</th><th>Matériel</th><th>Ce mois</th><th>6 mois</th><th>Dernier motif</th></tr></thead>
    <tbody>${recurRows}</tbody>
  </table>

  <h2>Suivi Pharmacie / Hôpital (VSAV & IUPS)</h2>
  <p style="font-size:12px;">Matériels actuellement marqués « Hôpital » : <strong>${r.hospitalItems.length}</strong>${r.hospitalItems.length ? " — " + r.hospitalItems.map(i => i.name).join(", ") : ""}</p>
</body>
</html>`);
  win.document.close();
}

// Archivage JSON local obligatoire + appel serveur archiveAndPurge
async function triggerArchiveAndPurge(ym) {
  if (!isAdmin || !adminToken) { toast("Connexion Admin requise."); return; }
  if (!ym) { toast("Choisis un mois à archiver."); return; }
  if (pendingQueue.length > 0) { toast("Vide d'abord la file hors-ligne avant de purger."); return; }

  const now = new Date();
  const currentYm = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}`;
  if (ym >= currentYm) { toast("Impossible de purger le mois en cours ou futur."); return; }

  if (!confirm(`Archiver sur Drive et purger les checks de ${ym} (et vieilles sessions > 30 j / anomalies Géré > 6 mois) ?`)) return;

  // 1. Export de secours local immédiat
  const report = buildMonthlyReport(ym);
  const blob = new Blob([JSON.stringify({ report, snapshotDate: new Date().toISOString(), db }, null, 2)], { type: "application/json" });
  const a = document.createElement("a");
  a.href = URL.createObjectURL(blob);
  a.download = `archive_caserne_${ym}.json`;
  a.click();

  // 2. Appel Apps Script (le serveur fait aussi une copie JSON sur Drive avant purge)
  const nextEpoch = new Date().toISOString();
  try {
    const res = await fetch(SHEET_API_URL, {
      method: "POST",
      headers: { "Content-Type": "text/plain;charset=utf-8" },
      body: JSON.stringify({
        action: "archiveAndPurge",
        token: adminToken,
        clientId: getClientId(),
        month: ym,
        nextEpoch
      })
    });
    const data = await res.json();
    if (data && data.ok) {
      setLocalSyncEpoch(nextEpoch);
      toast(`Archivage ${ym} terminé !`);
      setTimeout(() => syncFromCloud(true), 1500);
    } else {
      toast((data && data.error) || "Erreur serveur lors de la purge.");
    }
  } catch {
    toast("Impossible de joindre le serveur pour la purge.");
  }
}
