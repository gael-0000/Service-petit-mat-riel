// ==========================================================================
// Bilan mensuel imprimable (PDF), vue flotte & archivage / purge sécurisée
// ==========================================================================

function bilanEscape(v) {
  if (typeof escapeHtml === "function") return escapeHtml(v);
  return String(v ?? "").replace(/[&<>"']/g, m => ({
    "&": "&amp;",
    "<": "&lt;",
    ">": "&gt;",
    '"': "&quot;",
    "'": "&#39;"
  }[m]));
}

function getPreviousMonthYm() {
  const d = new Date();
  d.setMonth(d.getMonth() - 1);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}`;
}

function getMonthBounds(ym) {
  const [y, m] = String(ym).split("-").map(Number);
  const start = new Date(y, (m || 1) - 1, 1, 0, 0, 0, 0);
  const end = new Date(y, m || 1, 0, 23, 59, 59, 999);
  return { year: y, month: m, startMs: start.getTime(), endMs: end.getTime(), daysInMonth: end.getDate() };
}

function getExpectedChecksForMonth(item) {
  const available = typeof isItemAvailableForVerif === "function"
    ? isItemAvailableForVerif(item)
    : (!item?.deleted && String(item?.statut || "Présent").toLowerCase() === "présent");
  if (!available) return 0;

  const freqDays = typeof getFreqDays === "function" ? getFreqDays(item.freq) : 14;
  if (freqDays <= 7) return 4;
  if (freqDays <= 14) return 2;
  if (freqDays <= 31) return 1;
  return 0;
}

function formatDurationHours(avgMs) {
  if (!avgMs || avgMs <= 0) return "—";
  const hours = avgMs / (1000 * 60 * 60);
  if (hours < 24) return `${Math.round(hours * 10) / 10} h`;
  return `${Math.round((hours / 24) * 10) / 10} j`;
}

function buildMonthlyReport(ym) {
  const { startMs, endMs } = getMonthBounds(ym);
  const sixMonthsAgoMs = startMs - 180 * 24 * 3600 * 1000;
  const safeDb = (typeof db !== "undefined" && db) ? db : {};

  const activeItems = (safeDb.items || []).filter(i => !i.deleted);
  const checksInMonth = (safeDb.checks || []).filter(c => {
    if (!c || c.deleted) return false;
    const t = toMs(c.date);
    return t >= startMs && t <= endMs;
  });

  const checksByItem = new Map();
  checksInMonth.forEach(c => {
    const key = String(c.itemId || "");
    if (!key) return;
    checksByItem.set(key, (checksByItem.get(key) || 0) + 1);
  });

  const engins = typeof getEnginsList === "function" ? getEnginsList() : [];
  const byEngin = {};
  engins.forEach(e => {
    byEngin[e] = { engin: e, expected: 0, doneCapped: 0, doneRaw: 0, openAnom: 0, closedAnom: 0 };
  });

  let totalExpected = 0;
  let totalDoneCapped = 0;

  activeItems.forEach(item => {
    const exp = getExpectedChecksForMonth(item);
    const raw = checksByItem.get(String(item.id)) || 0;
    const capped = exp > 0 ? Math.min(raw, exp) : 0;

    totalExpected += exp;
    totalDoneCapped += capped;

    const e = String(item.engin || "").trim();
    if (!e) return;
    if (!byEngin[e]) byEngin[e] = { engin: e, expected: 0, doneCapped: 0, doneRaw: 0, openAnom: 0, closedAnom: 0 };
    byEngin[e].expected += exp;
    byEngin[e].doneCapped += capped;
    byEngin[e].doneRaw += raw;
  });

  const anomalies = (safeDb.anomalies || []).filter(a => !a.deleted);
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
      lastReason: "",
      _lastDate: ""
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

  const hospitalItems = activeItems.filter(i => {
    const sup = typeof isHospitalSupport === "function" ? isHospitalSupport(i.engin, i) : false;
    const elig = typeof isHospitalEligible === "function" ? isHospitalEligible(i) : false;
    return sup && elig && String(i.statut || "").toLowerCase().includes("hop");
  });

  const sessionsMonth = (safeDb.verifSessions || []).filter(s => {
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

function getFleetOverview() {
  const safeDb = (typeof db !== "undefined" && db) ? db : {};
  const activeItems = (safeDb.items || []).filter(i => !i.deleted);
  const availableItems = activeItems.filter(i =>
    typeof isItemAvailableForVerif === "function" ? isItemAvailableForVerif(i) : true
  );
  const overdueItems = availableItems.filter(i =>
    typeof isItemOverdue === "function" ? isItemOverdue(i) : false
  );
  const absentItems = activeItems.filter(i =>
    !i.suiviHidden && String(i.statut || "Présent").toLowerCase() !== "présent"
  );
  const openAnomalies = (safeDb.anomalies || []).filter(a => !a.deleted && a.status !== "Géré");
  const closeRequests = openAnomalies.filter(a => a.closeRequested);
  const checks = (safeDb.checks || []).filter(c => c && !c.deleted);

  const engins = typeof getEnginsList === "function" ? getEnginsList() : [];
  const fleet = engins.map(engin => {
    const eItems = activeItems.filter(i => i.engin === engin);
    const eAvail = eItems.filter(i =>
      typeof isItemAvailableForVerif === "function" ? isItemAvailableForVerif(i) : true
    );
    const eOverdue = eAvail.filter(i =>
      typeof isItemOverdue === "function" ? isItemOverdue(i) : false
    );
    const eAbsent = eItems.filter(i =>
      !i.suiviHidden && String(i.statut || "Présent").toLowerCase() !== "présent"
    );
    const eAnom = openAnomalies.filter(a => a.engin === engin);
    const eChecks = checks
      .filter(c => c.engin === engin)
      .sort((a, b) => toMs(b.date) - toMs(a.date));
    const lastCheck = eChecks[0] || null;
    const presence = typeof getRemoteOrLocalPresence === "function"
      ? getRemoteOrLocalPresence(engin)
      : null;

    const compliancePct = eAvail.length > 0
      ? Math.round(((eAvail.length - eOverdue.length) / eAvail.length) * 100)
      : 100;

    let state = "OK";
    let stateLabel = "Opérationnel";
    let stateBadge = "badge-ok";
    if (eAnom.length > 0 || eAbsent.length > 0) {
      state = "WARN";
      stateLabel = "Dégradé";
      stateBadge = "badge-warn";
    }
    if (eOverdue.length > 0) {
      state = eAnom.some(a => a.status === "À faire") ? "BAD" : "LATE";
      stateLabel = state === "BAD" ? "Action requise" : "À vérifier";
      stateBadge = state === "BAD" ? "badge-bad" : "badge-warn";
    }

    return {
      engin,
      state,
      stateLabel,
      stateBadge,
      compliancePct,
      itemsCount: eItems.length,
      overdueCount: eOverdue.length,
      absentCount: eAbsent.length,
      openAnomCount: eAnom.length,
      lastCheckDate: lastCheck?.date || "",
      lastCheckAgent: lastCheck?.agent || "",
      presence
    };
  });

  const globalCompliance = availableItems.length > 0
    ? Math.round(((availableItems.length - overdueItems.length) / availableItems.length) * 100)
    : 100;

  return {
    globalCompliance,
    totalItems: activeItems.length,
    overdueCount: overdueItems.length,
    absentCount: absentItems.length,
    openAnomCount: openAnomalies.length,
    closeRequestsCount: closeRequests.length,
    fleet,
    overdueItems: overdueItems.slice(0, 8),
    absentItems: absentItems.slice(0, 8)
  };
}

function initBilanTab() {
  const input = document.getElementById("bilanMonth");
  if (input && !input.value) {
    input.value = getPreviousMonthYm();
    input.addEventListener("change", renderBilanPreview);
  }
  renderBilanPreview();
}

function renderBilanPreview() {
  const wrap = document.getElementById("bilanPreview");
  const ym = document.getElementById("bilanMonth")?.value || getPreviousMonthYm();
  if (!wrap) return;

  const r = buildMonthlyReport(ym);
  const now = new Date();
  const currentYm = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}`;
  const queueLen = Array.isArray(pendingQueue) ? pendingQueue.length : 0;
  const reasons = [];
  if (!isAdmin || !adminToken) reasons.push("Session Admin requise");
  if (queueLen > 0) reasons.push(`${queueLen} envoi(s) en attente`);
  if (ym >= currentYm) reasons.push("Mois en cours ou futur");

  const canPurge = typeof hasAdminRole_ === "function" ? hasAdminRole_("superadmin") : true;
  const statusHtml = !canPurge
    ? `<span class="badge badge-blue">Consultation / Export</span>`
    : reasons.length
      ? `<span class="badge badge-warn">Purge bloquée : ${bilanEscape(reasons.join(" • "))}</span>`
      : `<span class="badge badge-ok">Purge prête (export JSON auto)</span>`;

  wrap.innerHTML = `
    <div class="item-row">
      <div style="display:flex;justify-content:space-between;align-items:center;gap:8px;flex-wrap:wrap;">
        <strong>Aperçu ${bilanEscape(r.month)}</strong>
        ${statusHtml}
      </div>
      <div class="item-meta" style="margin-top:6px;">
        Taux : <strong>${r.rate}%</strong> (${r.totalDoneCapped} / ${r.totalExpected}) •
        Vérifs brutes : <strong>${r.totalChecksRaw}</strong> •
        Anomalies : <strong>${r.createdAnomCount}</strong> signalées / <strong>${r.closedAnomCount}</strong> réglées •
        Délai moyen : <strong>${bilanEscape(r.avgResolutionLabel)}</strong> •
        Récurrents : <strong>${r.recurrentItems.length}</strong>
      </div>
    </div>
  `;
}

function printMonthlyReport(ym) {
  if (!ym) {
    if (typeof toast === "function") toast("Sélectionne un mois.");
    return;
  }

  let r;
  try {
    r = buildMonthlyReport(ym);
  } catch (err) {
    console.error("buildMonthlyReport error:", err);
    if (typeof logAdminEvent === "function") {
      logAdminEvent("ERROR", "printMonthlyReport", String(err?.message || err || "Erreur génération bilan"));
    }
    if (typeof toast === "function") toast("Erreur lors de la préparation du bilan.");
    return;
  }

  const rateColor = r.rate >= 90 ? "#15803d" : r.rate >= 70 ? "#a16207" : "#b91c1c";
  const win = window.open("", "_blank");
  if (!win) {
    if (typeof toast === "function") toast("Autorise les pop-ups pour ouvrir l'aperçu PDF.");
    return;
  }

  const enginRows = r.byEngin.map(e => {
    const pct = e.expected > 0 ? Math.round((e.doneCapped / e.expected) * 100) : 100;
    return `<tr>
      <td><strong>${bilanEscape(e.engin)}</strong></td>
      <td>${e.doneCapped} / ${e.expected} (${pct}%)</td>
      <td>${e.doneRaw}</td>
      <td>${e.openAnom}</td>
      <td>${e.closedAnom}</td>
    </tr>`;
  }).join("");

  const recurRows = r.recurrentItems.length
    ? r.recurrentItems.map(i => `<tr>
        <td>${bilanEscape(i.engin)} — ${bilanEscape(i.zone)}</td>
        <td><strong>${bilanEscape(i.name)}</strong></td>
        <td>${i.countMonth}</td>
        <td>${i.count6m}</td>
        <td>${bilanEscape(i.lastReason || "—")}</td>
      </tr>`).join("")
    : `<tr><td colspan="5" style="color:#64748b;text-align:center;">Aucun matériel récurrent sur la période.</td></tr>`;

  const html = `<!DOCTYPE html>
<html lang="fr">
<head>
  <meta charset="UTF-8" />
  <title>Bilan mensuel ${bilanEscape(r.month)} — Nouvion-sur-Meuse</title>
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
      <h1>Sapeurs-Pompiers Nouvion-sur-Meuse — Bilan mensuel (${bilanEscape(r.month)})</h1>
      <div class="sub">Édité le ${bilanEscape(new Date(r.generatedAt).toLocaleString("fr-FR"))}</div>
    </div>
    <button type="button" onclick="window.print()" style="padding:8px 14px;cursor:pointer;">🖨️ Imprimer / PDF</button>
  </div>

  <div class="kpis">
    <div class="kpi"><strong style="color:${rateColor}">${r.rate}%</strong><span>Réalisation (${r.totalDoneCapped} / ${r.totalExpected})</span></div>
    <div class="kpi"><strong>${r.totalChecksRaw}</strong><span>Vérifs brutes saisies</span></div>
    <div class="kpi"><strong>${r.createdAnomCount} / ${r.closedAnomCount}</strong><span>Anomalies signalées / réglées</span></div>
    <div class="kpi"><strong>${bilanEscape(r.avgResolutionLabel)}</strong><span>Délai moyen de clôture</span></div>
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

  <h2>Suivi Pharmacie / Hôpital (VSAV &amp; IUPS)</h2>
  <p style="font-size:12px;">Matériels actuellement marqués « Hôpital » : <strong>${r.hospitalItems.length}</strong>${r.hospitalItems.length ? " — " + r.hospitalItems.map(i => bilanEscape(i.name)).join(", ") : ""}</p>
</body>
</html>`;

  win.document.open();
  win.document.write(html);
  win.document.close();
}

async function triggerArchiveAndPurge(ym) {
  if (typeof hasAdminRole_ === "function" && !hasAdminRole_("superadmin")) {
    toast("Droits Super-Admin requis pour purger.");
    return;
  }
  if (!isAdmin || !adminToken) { toast("Connexion Admin requise."); return; }
  if (!ym) { toast("Choisis un mois à archiver."); return; }
  if (pendingQueue.length > 0) { toast("Vide d'abord la file hors-ligne avant de purger."); return; }

  const now = new Date();
  const currentYm = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}`;
  if (ym >= currentYm) { toast("Impossible de purger le mois en cours ou futur."); return; }

  const ok = typeof confirmDialog === "function"
    ? await confirmDialog({
        title: "Archiver et purger",
        message: `Archiver sur Drive et purger les checks de ${ym} (sessions > 30 j / anomalies Géré > 6 mois) ?`,
        confirmText: "Archiver & purger",
        danger: true
      })
    : confirm(`Archiver sur Drive et purger les checks de ${ym} (sessions > 30 j / anomalies Géré > 6 mois) ?`);
  if (!ok) return;

  const report = buildMonthlyReport(ym);
  const blob = new Blob([JSON.stringify({ report, snapshotDate: new Date().toISOString(), db }, null, 2)], { type: "application/json" });
  const a = document.createElement("a");
  a.href = URL.createObjectURL(blob);
  a.download = `archive_caserne_${ym}.json`;
  a.click();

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
      if (typeof logAdminEvent === "function") {
        logAdminEvent("WARN", "archiveAndPurge", `Archivage & purge du mois ${ym}`);
      }
      toast(`Archivage ${ym} terminé !`);
      renderBilanPreview();
      setTimeout(() => syncFromCloud(true), 1500);
    } else {
      if (typeof logAdminEvent === "function") {
        logAdminEvent("ERROR", "archiveAndPurge", (data && data.error) || "Erreur serveur lors de la purge.");
      }
      toast((data && data.error) || "Erreur serveur lors de la purge.");
    }
  } catch {
    if (typeof logAdminEvent === "function") {
      logAdminEvent("ERROR", "archiveAndPurge", "Impossible de joindre le serveur pour la purge.");
    }
    toast("Impossible de joindre le serveur pour la purge.");
  }
}
