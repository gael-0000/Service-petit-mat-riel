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
  const checks = (safeDb.checks || []).filter(c => !c.deleted);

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
