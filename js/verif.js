// ==========================================================================
// Moteur de vérification : volets, sacs/appareils/sous-parties, INTER et reprise
// ==========================================================================

let activeEngin = "";
let activeSession = null;
let inactivityTimer = null;
let presenceTimer = null;
let isVerifSubmitting = false;

document.addEventListener("DOMContentLoaded", () => {
  updateSyncBadge();
  bindEnginsGridEvents();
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

function bindEnginsGridEvents() {
  const wrap = document.getElementById("enginsList");
  if (!wrap || wrap.dataset.bound === "1") return;
  wrap.dataset.bound = "1";
  wrap.addEventListener("click", e => {
    const btn = e.target.closest("[data-engin-name]");
    if (!btn) return;
    const engin = btn.getAttribute("data-engin-name");
    if (engin) openVerifForEngin(engin);
  });
}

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
    const peer = typeof getActiveEnginPresence === "function" ? getActiveEnginPresence(e) : null;

    const statusBadge = interSess
      ? `<span class="badge badge-warn" style="margin-top:4px;">INTER</span>`
      : (openSess && hasSessionProgress(openSess)
          ? `<span class="badge badge-blue" style="margin-top:4px;">En cours</span>`
          : "");

    const peerBadge = peer
      ? `<span class="badge badge-bad" style="position:absolute;top:8px;right:8px;backdrop-filter:blur(4px);" title="Actif sur ${escapeHtml(peer.agent || "autre poste")}">Autre poste</span>`
      : "";

    return `
      <button type="button" class="engin-tile engin-choice" data-engin="${slug}" data-engin-name="${safeE}" style="--engin-color: ${color};">
        <div class="engin-tile-media">
          ${peerBadge}
          <img src="assets/engins/${slug}.png" alt="${safeE}" loading="lazy">
          <span class="engin-tile-placeholder">${safeE}</span>
        </div>
        <div class="engin-tile-bar">${safeE} ${statusBadge}</div>
      </button>
    `;
  }).join("");
}

function findOpenSessionForEngin(engin) {
  return (db.verifSessions || []).find(
    s => !s.deleted && s.engin === engin && (s.status === "en_cours" || s.status === "inter_interrompue")
  ) || null;
}

function getOrCreateSession(engin, sessionId = null) {
  if (sessionId) {
    const existing = (db.verifSessions || []).find(s => !s.deleted && s.id === sessionId);
    if (existing) return existing;
  }
  const open = findOpenSessionForEngin(engin);
  if (open) return open;

  const now = new Date().toISOString();
  const agent = getLastAgent() || "";
  const sess = {
    id: "sess_" + uid(),
    engin,
    status: "en_cours",
    startedAt: now,
    updatedAt: now,
    startedBy: agent,
    lastAgent: agent,
    contributors: agent ? [agent] : [],
    lockedBy: getClientId(),
    lockedAt: now,
    validatedSections: {},
    vehicleDraft: null,
    itemDrafts: {},
    interNote: "",
    deleted: false,
    deletedAt: null
  };
  db.verifSessions.unshift(sess);
  saveDB(false);
  return sess;
}

function getSectionOrderForEngin(engin) {
  const map = db && typeof db.sectionOrder === "object" && db.sectionOrder ? db.sectionOrder : {};
  const list = map[engin];
  return Array.isArray(list) ? list : [];
}

function buildSectionsForEngin(engin) {
  const items = (db.items || []).filter(i => i.engin === engin && isItemAvailableForVerif(i));
  const vehicleSection = { id: "sec_vehicule", orderKey: "__vehicle__", title: "Contrôle véhicule", kind: "vehicle", groups: [] };

  const fixedByZone = new Map();
  const appareilsMap = new Map();
  const sacsMap = new Map();

  for (const item of items) {
    if (item.emplacementType === "appareil") {
      const appName = (item.sac || item.zone || "Appareil").trim();
      const sub = (item.sousPartie || "Général").trim();
      if (!appareilsMap.has(appName)) appareilsMap.set(appName, new Map());
      const subMap = appareilsMap.get(appName);
      if (!subMap.has(sub)) subMap.set(sub, []);
      subMap.get(sub).push(item);
    } else if (item.emplacementType === "sac" || item.sac) {
      const sacName = (item.sac || "Sac principal").trim();
      const sub = (item.sousPartie || "Général").trim();
      if (!sacsMap.has(sacName)) sacsMap.set(sacName, new Map());
      const subMap = sacsMap.get(sacName);
      if (!subMap.has(sub)) subMap.set(sub, []);
      subMap.get(sub).push(item);
    } else {
      const zone = item.zone || "Général";
      if (!fixedByZone.has(zone)) fixedByZone.set(zone, []);
      fixedByZone.get(zone).push(item);
    }
  }

  const rawSections = [];

  for (const [zone, list] of fixedByZone.entries()) {
    rawSections.push({
      id: `sec_zone_${enginSlug(zone)}`,
      orderKey: zone,
      title: zone,
      kind: "items",
      groups: [{ label: "", items: list }]
    });
  }

  for (const [appName, subMap] of appareilsMap.entries()) {
    const groups = [];
    for (const [sub, list] of subMap.entries()) {
      groups.push({ label: subMap.size > 1 ? sub : "", items: list });
    }
    rawSections.push({
      id: `sec_app_${enginSlug(appName)}`,
      orderKey: `Appareil — ${appName}`,
      title: `Appareil — ${appName}`,
      kind: "items",
      groups
    });
  }

  for (const [sacName, subMap] of sacsMap.entries()) {
    const groups = [];
    for (const [sub, list] of subMap.entries()) {
      groups.push({ label: subMap.size > 1 ? sub : "", items: list });
    }
    rawSections.push({
      id: `sec_sac_${enginSlug(sacName)}`,
      orderKey: `Sac — ${sacName}`,
      title: `Sac — ${sacName}`,
      kind: "items",
      groups
    });
  }

  const savedOrder = getSectionOrderForEngin(engin);
  const rank = key => {
    const idx = savedOrder.indexOf(key);
    return idx === -1 ? Number.MAX_SAFE_INTEGER : idx;
  };

  rawSections.sort((a, b) => {
    const ra = rank(a.orderKey);
    const rb = rank(b.orderKey);
    if (ra !== rb) return ra - rb;
    return a.title.localeCompare(b.title, "fr");
  });

  return [vehicleSection, ...rawSections];
}

function startPresenceHeartbeat(engin) {
  clearInterval(presenceTimer);
  if (typeof touchEnginPresence === "function") {
    touchEnginPresence(engin, getLastAgent());
    presenceTimer = setInterval(() => {
      if (activeEngin && activeSession) {
        touchEnginPresence(activeEngin, activeSession.lastAgent || getLastAgent());
        renderEnginPresenceBanner("verifPresenceBanner", activeEngin);
      }
    }, 60 * 1000);
  }
}

function openVerifForEngin(engin, sessionId = null) {
  activeEngin = engin;
  activeSession = getOrCreateSession(engin, sessionId);
  activeSession.lockedBy = getClientId();
  activeSession.lockedAt = new Date().toISOString();
  applyEnginTheme(engin);

  document.getElementById("verifEnginsSection")?.classList.add("hidden");
  document.getElementById("verifSessionSection")?.classList.remove("hidden");
  document.getElementById("pageTitle").textContent = `Vérification — ${engin}`;

  startPresenceHeartbeat(engin);
  renderVerifSession();
  armInactivityTimer();
}

function resetVerifUiState({ clearQuery = false } = {}) {
  clearTimeout(inactivityTimer);
  clearInterval(presenceTimer);
  activeEngin = "";
  activeSession = null;
  applyEnginTheme("");

  const content = document.getElementById("verifContent");
  if (content) content.innerHTML = "";
  const interNote = document.getElementById("interNote");
  if (interNote) interNote.value = "";

  document.getElementById("verifSessionSection")?.classList.add("hidden");
  document.getElementById("verifEnginsSection")?.classList.remove("hidden");
  document.getElementById("pageTitle").textContent = "Vérification";

  if (clearQuery && window.location.search) {
    window.history.replaceState({}, "", window.location.pathname);
  }
  renderEnginsGrid();
}

function closeVerifSession() {
  captureDraftsToSession();
  if (activeSession && activeSession.status === "en_cours" && !hasSessionProgress(activeSession)) {
    const now = new Date().toISOString();
    activeSession.status = "archivee";
    activeSession.deleted = true;
    activeSession.deletedAt = now;
    activeSession.updatedAt = now;
  }
  saveDB(false);
  resetVerifUiState({ clearQuery: true });
}

function armInactivityTimer() {
  clearTimeout(inactivityTimer);
  inactivityTimer = setTimeout(() => {
    if (!activeSession) return;
    captureDraftsToSession();
    activeSession.status = "inter_interrompue";
    activeSession.interNote = activeSession.interNote || "Envoi auto après 15 min d'inactivité";
    activeSession.updatedAt = new Date().toISOString();
    saveDB(true);
    toast("Inactivité 15 min : session enregistrée en INTER");
    renderVerifSession();
  }, INACTIVITY_AUTO_SAVE_MS);
}

["pointerdown", "keydown", "input"].forEach(ev => {
  document.addEventListener(ev, () => {
    if (activeSession) {
      armInactivityTimer();
      if (typeof touchEnginPresence === "function") {
        touchEnginPresence(activeEngin, activeSession.lastAgent || getLastAgent());
      }
    }
  }, { passive: true });
});

window.addEventListener("visibilitychange", () => {
  if (document.hidden && activeSession) {
    captureDraftsToSession();
    activeSession.updatedAt = new Date().toISOString();
    saveDB(false);
  }
});

function captureDraftsToSession() {
  if (!activeSession) return;
  const agentEl = document.getElementById("verifAgent");
  if (agentEl) {
    const val = agentEl.value.trim();
    if (val) {
      activeSession.lastAgent = val;
      saveLastAgent(val);
      if (!activeSession.startedBy) activeSession.startedBy = val;
      if (!activeSession.contributors.includes(val)) activeSession.contributors.push(val);
    }
  }

  const carb = document.getElementById("vehCarburant");
  if (carb) {
    activeSession.vehicleDraft = {
      carburant: carb.value,
      niveaux: document.getElementById("vehNiveaux")?.value || "OK",
      adblue: document.getElementById("vehAdblue")?.value ?? null,
      eclairage: document.getElementById("vehEclairage")?.value || "OK",
      gyro: document.getElementById("vehGyro")?.value || "OK",
      comment: document.getElementById("vehComment")?.value || ""
    };
  }

  document.querySelectorAll("[data-item-draft]").forEach(el => {
    const id = el.getAttribute("data-item-draft");
    if (!id) return;
    activeSession.itemDrafts[id] = {
      status: document.getElementById(`res_${id}`)?.value || "OK",
      pressure: document.getElementById(`bar_${id}`)?.value ?? "",
      qty: document.getElementById(`qty_${id}`)?.value ?? "",
      anomMode: document.getElementById(`anomMode_${id}`)?.value || "update",
      comment: document.getElementById(`com_${id}`)?.value ?? ""
    };
  });
  activeSession.updatedAt = new Date().toISOString();
}

function renderVehicleDraftHtml(engin) {
  const d = activeSession?.vehicleDraft || {};
  const adblueHtml = hasAdblue(engin)
    ? `<div><label for="vehAdblue">AdBlue</label><select id="vehAdblue">
        ${["OK", "À compléter", "Anomalie"].map(v => `<option ${d.adblue === v ? "selected" : ""}>${v}</option>`).join("")}
      </select></div>`
    : "";

  return `
    <div class="grid-2">
      <div><label for="vehCarburant">Carburant</label><select id="vehCarburant">
        ${["Plein (4/4)", "3/4", "1/2", "1/4", "Réserve"].map(v => `<option ${d.carburant === v ? "selected" : ""}>${v}</option>`).join("")}
      </select></div>
      <div><label for="vehNiveaux">Niveaux</label><select id="vehNiveaux">
        ${["OK", "À compléter", "Anomalie"].map(v => `<option ${d.niveaux === v ? "selected" : ""}>${v}</option>`).join("")}
      </select></div>
      ${adblueHtml}
      <div><label for="vehEclairage">Éclairage</label><select id="vehEclairage">
        <option value="OK" ${d.eclairage !== "Défaut" ? "selected" : ""}>OK</option>
        <option value="Défaut" ${d.eclairage === "Défaut" ? "selected" : ""}>Défaut constaté</option>
      </select></div>
      <div><label for="vehGyro">Gyrophares / 2-tons</label><select id="vehGyro">
        <option value="OK" ${d.gyro !== "Défaut" ? "selected" : ""}>OK</option>
        <option value="Défaut" ${d.gyro === "Défaut" ? "selected" : ""}>Défaut constaté</option>
      </select></div>
    </div>
    <label for="vehComment">Remarque véhicule</label>
    <textarea id="vehComment" placeholder="Appoint, voyant, bruit...">${escapeHtml(d.comment || "")}</textarea>
  `;
}

function renderVerifSession() {
  const wrap = document.getElementById("verifContent");
  if (!wrap || !activeSession) return;

  const sections = buildSectionsForEngin(activeEngin);
  const doneCount = sections.filter(s => Boolean(activeSession.validatedSections?.[s.id])).length;
  const pct = sections.length ? Math.round((doneCount / sections.length) * 100) : 0;
  const allDone = doneCount === sections.length;

  const isInter = activeSession.status === "inter_interrompue";
  const otherContributors = (activeSession.contributors || []).filter(c => c && c !== activeSession.lastAgent);

  const interBanner = isInter ? `
    <div class="card inter-banner">
      <strong>⚠️ Vérification interrompue (INTER)</strong>
      <div class="item-meta">Dernier agent : ${escapeHtml(activeSession.lastAgent || "Non précisé")} • ${formatDate(activeSession.updatedAt)}${activeSession.interNote ? ` • ${escapeHtml(activeSession.interNote)}` : ""}</div>
      <div class="muted" style="margin-top:4px;">Indique le nom de l'agent qui reprend pour verrouiller les prochains volets à son nom.</div>
    </div>
  ` : "";

  const sectionsHtml = sections.map(sec => {
    const lockInfo = activeSession.validatedSections?.[sec.id];
    const isLocked = Boolean(lockInfo);
    const bodyHtml = sec.kind === "vehicle"
      ? renderVehicleDraftHtml(activeEngin)
      : sec.groups.map((grp, gIdx) => {
          const rows = grp.items.map(item => {
            const safeId = escapeHtml(item.id);
            const draft = activeSession.itemDrafts[item.id] || {};
            const status = draft.status || "OK";
            const openAnom = getOpenAnomalyForItem(item.id);
            const photoUrl = normalizePhotoUrl(item.photo);
            const showPressure = isAriItem(item);
            const showQty = item.type === "quantite";

            const anomBadge = openAnom
              ? `<span class="badge badge-warn" title="Anomalie en cours de traitement par le service">* En cours</span>`
              : "";
            const anomNote = openAnom
              ? `<div class="anom-open-note"><strong>* Anomalie en cours de traitement par le service</strong> — ${escapeHtml(openAnom.comment)} (${formatDate(openAnom.date)})${openAnom.closeRequested ? ` • <em>Clôture demandée</em>` : ""}</div>`
              : "";

            return `
              <div class="item-row ${openAnom ? "has-open-anom" : ""}" data-item-draft="${safeId}">
                <div class="item-head">
                  <div>
                    <strong>${escapeHtml(item.name)}</strong> ${anomBadge}
                    <div class="item-meta">${escapeHtml(item.freq)} • Dernière vérif : ${formatDate(item.lastCheck)}${showQty ? ` • Attendu : ${Number(item.expectedQty) || 1}` : ""}</div>
                  </div>
                  ${photoUrl ? `<img src="${escapeHtml(photoUrl)}" class="item-photo" alt="${escapeHtml(item.name)}" data-photo-src="${escapeHtml(item.photo)}" data-photo-title="${escapeHtml(item.name)}">` : ""}
                </div>
                ${anomNote}
                <div class="grid-2">
                  <div>
                    <label for="res_${safeId}">État</label>
                    <select id="res_${safeId}" ${isLocked ? "disabled" : ""} onchange="onItemStatusChange('${safeId}')">
                      <option value="OK" ${status === "OK" ? "selected" : ""}>OK</option>
                      <option value="Anomalie" ${status === "Anomalie" ? "selected" : ""}>Anomalie / Absent</option>
                    </select>
                  </div>
                  ${showPressure ? `<div><label for="bar_${safeId}">Pression (bars)</label><input type="number" id="bar_${safeId}" min="0" max="400" ${isLocked ? "disabled" : ""} value="${escapeHtml(draft.pressure ?? "")}"></div>` : ""}
                  ${showQty ? `<div><label for="qty_${safeId}">Quantité</label><input type="number" id="qty_${safeId}" min="0" ${isLocked ? "disabled" : ""} value="${escapeHtml(draft.qty ?? (Number(item.expectedQty) || 1))}"></div>` : ""}
                </div>
                <div id="anomBox_${safeId}" class="${status === "Anomalie" ? "" : "hidden"}">
                  ${openAnom ? `
                    <label for="anomMode_${safeId}">Suivi de l'anomalie ouverte</label>
                    <select id="anomMode_${safeId}" ${isLocked ? "disabled" : ""}>
                      <option value="update" ${draft.anomMode === "update" ? "selected" : ""}>Constat identique / mise à jour</option>
                      <option value="worsened" ${draft.anomMode === "worsened" ? "selected" : ""}>Aggravation constatée</option>
                      <option value="resolved" ${draft.anomMode === "resolved" ? "selected" : ""}>Résolu (demander clôture admin)</option>
                    </select>
                  ` : `<input type="hidden" id="anomMode_${safeId}" value="new">`}
                  <label for="com_${safeId}">Motif / constat actuel</label>
                  <textarea id="com_${safeId}" ${isLocked ? "disabled" : ""} placeholder="Défaut, manque, évolution...">${escapeHtml(draft.comment || "")}</textarea>
                  ${!isLocked ? `<label for="pho_${safeId}">Photo (optionnel)</label><input type="file" id="pho_${safeId}" accept="image/*" capture="environment">` : ""}
                </div>
              </div>
            `;
          }).join("");

          if (!grp.label) return rows;

          const okCount = grp.items.filter(it => (activeSession.itemDrafts[it.id]?.status || "OK") === "OK").length;
          return `
            <details class="card verif-subvolet" style="margin:8px 0;border-left:3px solid var(--engin-color, #2563eb);">
              <summary style="cursor:pointer;display:flex;justify-content:space-between;align-items:center;gap:8px;">
                <strong>${escapeHtml(grp.label)}</strong>
                <span class="badge badge-blue">${okCount}/${grp.items.length} OK</span>
              </summary>
              <div style="margin-top:10px;">
                ${rows}
                ${!isLocked ? `
                  <div class="row-actions">
                    <button type="button" class="btn btn-secondary btn-sm" onclick="markSubgroupAllOk('${sec.id}', ${gIdx})">Tout OK (${escapeHtml(grp.label)})</button>
                  </div>
                ` : ""}
              </div>
            </details>
          `;
        }).join("");

    return `
      <details class="card verif-volet ${isLocked ? "is-locked" : ""}" ${!isLocked && sec.id === "sec_vehicule" ? "open" : ""}>
        <summary>
          <div>
            <strong>${escapeHtml(sec.title)}</strong>
            ${isLocked ? `<div class="item-meta">🔒 Validé par ${escapeHtml(lockInfo.by)} • ${formatDate(lockInfo.at)}</div>` : ""}
          </div>
          <span class="badge ${isLocked ? "badge-ok" : "badge-warn"}">${isLocked ? "Validé" : "À faire"}</span>
        </summary>
        <div style="margin-top:12px;">
          ${bodyHtml}
          <div class="row-actions">
            ${!isLocked && sec.kind === "items" ? `<button type="button" class="btn btn-secondary btn-sm" onclick="markSectionAllOk('${sec.id}')">Tout OK</button>` : ""}
            ${!isLocked ? `<button type="button" class="btn btn-ok btn-sm" onclick="validateSection('${sec.id}')">Confirmer ce volet</button>` : `<span class="muted">Volet verrouillé (non modifiable par un autre agent)</span>`}
          </div>
        </div>
      </details>
    `;
  }).join("");

  const currentAgentValue = activeSession.lastAgent || getLastAgent() || "";

  wrap.innerHTML = `
    <div class="card verif-sticky">
      <div class="row" style="justify-content:space-between;">
        <strong>Progression ${escapeHtml(activeEngin)}</strong>
        <span class="badge ${allDone ? "badge-ok" : "badge-blue"}">${doneCount} / ${sections.length} volets (${pct}%)</span>
      </div>
      <div class="verif-progress-bar"><div class="verif-progress-fill" style="width:${pct}%;"></div></div>
      <label for="verifAgent">${otherContributors.length ? "Agent qui reprend / vérifie" : "Agent / Vérificateur"}</label>
      <input id="verifAgent" type="text" value="${escapeHtml(currentAgentValue)}" placeholder="Ex : Dupont" onchange="captureDraftsToSession()">
    </div>
    <div id="verifPresenceBanner" class="hidden"></div>
    ${interBanner}
    ${sectionsHtml}
    <div class="card">
      <button type="button" class="btn btn-primary btn-block" ${allDone ? "" : "disabled"} onclick="confirmFullVerification()">
        ${allDone ? `Confirmer la vérification complète — ${escapeHtml(activeEngin)}` : `Validez tous les volets pour confirmer (${doneCount}/${sections.length})`}
      </button>
    </div>
  `;

  if (typeof renderEnginPresenceBanner === "function") {
    renderEnginPresenceBanner("verifPresenceBanner", activeEngin);
  }
}

function onItemStatusChange(id) {
  const val = document.getElementById(`res_${id}`)?.value;
  document.getElementById(`anomBox_${id}`)?.classList.toggle("hidden", val !== "Anomalie");
  captureDraftsToSession();
}

function markSubgroupAllOk(sectionId, groupIndex) {
  captureDraftsToSession();
  const sections = buildSectionsForEngin(activeEngin);
  const sec = sections.find(s => s.id === sectionId);
  const grp = sec?.groups?.[groupIndex];
  if (!grp) return;
  for (const item of grp.items) {
    activeSession.itemDrafts[item.id] = {
      ...(activeSession.itemDrafts[item.id] || {}),
      status: "OK",
      comment: ""
    };
  }
  saveDB(false);
  renderVerifSession();
  toast(`${grp.label} passé en OK`);
}

function markSectionAllOk(sectionId) {
  captureDraftsToSession();
  const sections = buildSectionsForEngin(activeEngin);
  const sec = sections.find(s => s.id === sectionId);
  if (!sec) return;
  for (const grp of sec.groups) {
    for (const item of grp.items) {
      activeSession.itemDrafts[item.id] = {
        ...(activeSession.itemDrafts[item.id] || {}),
        status: "OK",
        comment: ""
      };
    }
  }
  saveDB(false);
  renderVerifSession();
  toast(`${sec.title} passé en OK`);
}

function requestAnomalyClosure(openAnom, agent, now, note) {
  openAnom.updates = Array.isArray(openAnom.updates) ? openAnom.updates : [];
  openAnom.closeRequested = true;
  openAnom.updatedAt = now;
  openAnom.closeRequest = {
    date: now,
    agent,
    sessionId: activeSession?.id || "",
    note: note || "Présence / état OK constaté en vérification"
  };
  openAnom.updates.push({
    date: now,
    agent,
    mode: "close_request",
    note: `Demande de clôture : ${openAnom.closeRequest.note}`
  });
}

async function validateSection(sectionId) {
  if (isVerifSubmitting || !activeSession) return;
  captureDraftsToSession();
  const agent = (activeSession.lastAgent || "Non précisé").trim();
  const sections = buildSectionsForEngin(activeEngin);
  const sec = sections.find(s => s.id === sectionId);
  if (!sec) return;

  isVerifSubmitting = true;
  try {
    const now = new Date().toISOString();
    if (sec.kind === "vehicle") {
      const d = activeSession.vehicleDraft || {};
      const adblueIssue = d.adblue !== null && d.adblue !== undefined && d.adblue !== "OK";
      const hasIssue = (d.niveaux || "OK") !== "OK" || adblueIssue || (d.eclairage || "OK") !== "OK" || (d.gyro || "OK") !== "OK" || d.carburant === "Réserve";
      const parts = [`Niveaux: ${d.niveaux || "OK"}`];
      if (d.adblue !== null && d.adblue !== undefined) parts.push(`AdBlue: ${d.adblue}`);
      parts.push(`Éclairage: ${d.eclairage || "OK"}`, `Gyro: ${d.gyro || "OK"}`);

      db.checks.unshift({
        id: uid(), sessionId: activeSession.id, date: now, agent, engin: activeEngin, zone: "Véhicule", itemId: null,
        itemName: `Contrôle véhicule (${d.carburant || "Plein (4/4)"})`,
        status: hasIssue ? "Anomalie" : "OK", pressure: null, qty: parts.join(" | "), source: "Vérification"
      });
      if (hasIssue) {
        db.anomalies.unshift({
          id: uid(), date: now, updatedAt: now, agent, engin: activeEngin, zone: "Véhicule", itemId: null,
          itemName: `Véhicule ${activeEngin}`,
          comment: (d.comment || "").trim() || `Carburant: ${d.carburant}, ${parts.join(", ")}`,
          photo: "", source: "Vérification", status: "À faire", updates: [],
          closeRequested: false, closeRequest: null, deleted: false, deletedAt: null
        });
      }
    } else {
      for (const grp of sec.groups) {
        for (const item of grp.items) {
          const draft = activeSession.itemDrafts[item.id] || {};
          const status = draft.status || "OK";
          const photo = status === "Anomalie" ? await compressPhoto(document.getElementById(`pho_${item.id}`)) : "";
          item.lastCheck = now;
          item.updatedAt = now;

          db.checks.unshift({
            id: uid(), sessionId: activeSession.id, date: now, agent, engin: item.engin, zone: item.zone, itemId: item.id,
            itemName: item.name, status, pressure: draft.pressure || null, qty: draft.qty || null,
            source: "Vérification"
          });

          const openAnom = getOpenAnomalyForItem(item.id);
          if (status === "OK") {
            if (openAnom) {
              requestAnomalyClosure(openAnom, agent, now, "Présence / état OK validé lors de la vérification");
            }
          } else {
            const note = (draft.comment || "").trim() || "Anomalie signalée en vérification";
            if (openAnom) {
              openAnom.updates = Array.isArray(openAnom.updates) ? openAnom.updates : [];
              openAnom.updatedAt = now;
              if (draft.anomMode === "resolved") {
                requestAnomalyClosure(openAnom, agent, now, note);
              } else {
                openAnom.closeRequested = false;
                openAnom.closeRequest = null;
                openAnom.updates.push({ date: now, agent, mode: draft.anomMode || "update", note });
                if (draft.anomMode === "worsened") {
                  openAnom.comment = `${openAnom.comment} — [Aggravation ${formatDate(now)}] ${note}`;
                }
              }
            } else {
              db.anomalies.unshift({
                id: uid(), date: now, updatedAt: now, agent, engin: item.engin, zone: item.zone, itemId: item.id,
                itemName: item.name, comment: note, photo, source: "Vérification", status: "À faire",
                updates: [], closeRequested: false, closeRequest: null, deleted: false, deletedAt: null
              });
            }
          }
        }
      }
    }

    activeSession.validatedSections[sectionId] = { by: agent, at: now };
    activeSession.status = "en_cours";
    activeSession.updatedAt = now;
    saveDB(true);
    toast(`${sec.title} validé`);
    renderVerifSession();
  } finally {
    isVerifSubmitting = false;
  }
}

function openInterConfirmModal() {
  document.getElementById("interConfirmModal")?.classList.remove("hidden");
}

function closeInterConfirmModal() {
  document.getElementById("interConfirmModal")?.classList.add("hidden");
}

function confirmInterDeparture() {
  if (!activeSession) return;
  captureDraftsToSession();
  activeSession.status = "inter_interrompue";
  activeSession.interNote = (document.getElementById("interNote")?.value || "").trim() || "Départ en intervention";
  activeSession.updatedAt = new Date().toISOString();
  saveDB(true);
  closeInterConfirmModal();
  toast("Session enregistrée en INTER");
  closeVerifSession();
}

function confirmFullVerification() {
  if (!activeSession || isVerifSubmitting) return;
  const sections = buildSectionsForEngin(activeEngin);
  const allDone = sections.every(s => Boolean(activeSession.validatedSections?.[s.id]));
  if (!allDone) {
    toast("Validez tous les volets avant confirmation");
    return;
  }

  isVerifSubmitting = true;
  try {
    const agent = (activeSession.lastAgent || getLastAgent() || "Non précisé").trim();
    const contributors = (activeSession.contributors || []).join(", ") || agent;
    const now = new Date().toISOString();
    db.checks.unshift({
      id: uid(), sessionId: activeSession.id, date: now, agent, engin: activeEngin, zone: "Synthèse", itemId: null,
      itemName: `Vérification complète validée (${contributors})`, status: "OK",
      pressure: null, qty: null, source: "Synthèse"
    });
    activeSession.status = "validee";
    activeSession.validatedAt = now;
    activeSession.updatedAt = now;
    saveDB(true);
    toast(`Vérification complète de ${activeEngin} confirmée`);
    resetVerifUiState({ clearQuery: true });
  } finally {
    isVerifSubmitting = false;
  }
}// ==========================================================================
// Moteur de vérification : volets, sacs/appareils/sous-parties, INTER et reprise
// ==========================================================================

let activeEngin = "";
let activeSession = null;
let inactivityTimer = null;
let presenceTimer = null;
let isVerifSubmitting = false;

document.addEventListener("DOMContentLoaded", () => {
  updateSyncBadge();
  bindEnginsGridEvents();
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

function bindEnginsGridEvents() {
  const wrap = document.getElementById("enginsList");
  if (!wrap || wrap.dataset.bound === "1") return;
  wrap.dataset.bound = "1";
  wrap.addEventListener("click", e => {
    const btn = e.target.closest("[data-engin-name]");
    if (!btn) return;
    const engin = btn.getAttribute("data-engin-name");
    if (engin) openVerifForEngin(engin);
  });
}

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
    const peer = typeof getActiveEnginPresence === "function" ? getActiveEnginPresence(e) : null;

    const statusBadge = interSess
      ? `<span class="badge badge-warn" style="margin-top:4px;">INTER</span>`
      : (openSess && hasSessionProgress(openSess)
          ? `<span class="badge badge-blue" style="margin-top:4px;">En cours</span>`
          : "");

    const peerBadge = peer
      ? `<span class="badge badge-bad" style="position:absolute;top:8px;right:8px;backdrop-filter:blur(4px);" title="Actif sur ${escapeHtml(peer.agent || "autre poste")}">Autre poste</span>`
      : "";

    return `
      <button type="button" class="engin-tile engin-choice" data-engin="${slug}" data-engin-name="${safeE}" style="--engin-color: ${color};">
        <div class="engin-tile-media">
          ${peerBadge}
          <img src="assets/engins/${slug}.png" alt="${safeE}" loading="lazy">
          <span class="engin-tile-placeholder">${safeE}</span>
        </div>
        <div class="engin-tile-bar">${safeE} ${statusBadge}</div>
      </button>
    `;
  }).join("");
}

function findOpenSessionForEngin(engin) {
  return (db.verifSessions || []).find(
    s => !s.deleted && s.engin === engin && (s.status === "en_cours" || s.status === "inter_interrompue")
  ) || null;
}

function getOrCreateSession(engin, sessionId = null) {
  if (sessionId) {
    const existing = (db.verifSessions || []).find(s => !s.deleted && s.id === sessionId);
    if (existing) return existing;
  }
  const open = findOpenSessionForEngin(engin);
  if (open) return open;

  const now = new Date().toISOString();
  const agent = getLastAgent() || "";
  const sess = {
    id: "sess_" + uid(),
    engin,
    status: "en_cours",
    startedAt: now,
    updatedAt: now,
    startedBy: agent,
    lastAgent: agent,
    contributors: agent ? [agent] : [],
    lockedBy: getClientId(),
    lockedAt: now,
    validatedSections: {},
    vehicleDraft: null,
    itemDrafts: {},
    interNote: "",
    deleted: false,
    deletedAt: null
  };
  db.verifSessions.unshift(sess);
  saveDB(false);
  return sess;
}

function getSectionOrderForEngin(engin) {
  const map = db && typeof db.sectionOrder === "object" && db.sectionOrder ? db.sectionOrder : {};
  const list = map[engin];
  return Array.isArray(list) ? list : [];
}

function buildSectionsForEngin(engin) {
  const items = (db.items || []).filter(i => i.engin === engin && isItemAvailableForVerif(i));
  const vehicleSection = { id: "sec_vehicule", orderKey: "__vehicle__", title: "Contrôle véhicule", kind: "vehicle", groups: [] };

  const fixedByZone = new Map();
  const appareilsMap = new Map();
  const sacsMap = new Map();

  for (const item of items) {
    if (item.emplacementType === "appareil") {
      const appName = (item.sac || item.zone || "Appareil").trim();
      const sub = (item.sousPartie || "Général").trim();
      if (!appareilsMap.has(appName)) appareilsMap.set(appName, new Map());
      const subMap = appareilsMap.get(appName);
      if (!subMap.has(sub)) subMap.set(sub, []);
      subMap.get(sub).push(item);
    } else if (item.emplacementType === "sac" || item.sac) {
      const sacName = (item.sac || "Sac principal").trim();
      const sub = (item.sousPartie || "Général").trim();
      if (!sacsMap.has(sacName)) sacsMap.set(sacName, new Map());
      const subMap = sacsMap.get(sacName);
      if (!subMap.has(sub)) subMap.set(sub, []);
      subMap.get(sub).push(item);
    } else {
      const zone = item.zone || "Général";
      if (!fixedByZone.has(zone)) fixedByZone.set(zone, []);
      fixedByZone.get(zone).push(item);
    }
  }

  const rawSections = [];

  for (const [zone, list] of fixedByZone.entries()) {
    rawSections.push({
      id: `sec_zone_${enginSlug(zone)}`,
      orderKey: zone,
      title: zone,
      kind: "items",
      groups: [{ label: "", items: list }]
    });
  }

  for (const [appName, subMap] of appareilsMap.entries()) {
    const groups = [];
    for (const [sub, list] of subMap.entries()) {
      groups.push({ label: subMap.size > 1 ? sub : "", items: list });
    }
    rawSections.push({
      id: `sec_app_${enginSlug(appName)}`,
      orderKey: `Appareil — ${appName}`,
      title: `Appareil — ${appName}`,
      kind: "items",
      groups
    });
  }

  for (const [sacName, subMap] of sacsMap.entries()) {
    const groups = [];
    for (const [sub, list] of subMap.entries()) {
      groups.push({ label: subMap.size > 1 ? sub : "", items: list });
    }
    rawSections.push({
      id: `sec_sac_${enginSlug(sacName)}`,
      orderKey: `Sac — ${sacName}`,
      title: `Sac — ${sacName}`,
      kind: "items",
      groups
    });
  }

  const savedOrder = getSectionOrderForEngin(engin);
  const rank = key => {
    const idx = savedOrder.indexOf(key);
    return idx === -1 ? Number.MAX_SAFE_INTEGER : idx;
  };

  rawSections.sort((a, b) => {
    const ra = rank(a.orderKey);
    const rb = rank(b.orderKey);
    if (ra !== rb) return ra - rb;
    return a.title.localeCompare(b.title, "fr");
  });

  return [vehicleSection, ...rawSections];
}

function startPresenceHeartbeat(engin) {
  clearInterval(presenceTimer);
  if (typeof touchEnginPresence === "function") {
    touchEnginPresence(engin, getLastAgent());
    presenceTimer = setInterval(() => {
      if (activeEngin && activeSession) {
        touchEnginPresence(activeEngin, activeSession.lastAgent || getLastAgent());
        renderEnginPresenceBanner("verifPresenceBanner", activeEngin);
      }
    }, 60 * 1000);
  }
}

function openVerifForEngin(engin, sessionId = null) {
  activeEngin = engin;
  activeSession = getOrCreateSession(engin, sessionId);
  activeSession.lockedBy = getClientId();
  activeSession.lockedAt = new Date().toISOString();
  applyEnginTheme(engin);

  document.getElementById("verifEnginsSection")?.classList.add("hidden");
  document.getElementById("verifSessionSection")?.classList.remove("hidden");
  document.getElementById("pageTitle").textContent = `Vérification — ${engin}`;

  startPresenceHeartbeat(engin);
  renderVerifSession();
  armInactivityTimer();
}

function resetVerifUiState({ clearQuery = false } = {}) {
  clearTimeout(inactivityTimer);
  clearInterval(presenceTimer);
  activeEngin = "";
  activeSession = null;
  applyEnginTheme("");

  const content = document.getElementById("verifContent");
  if (content) content.innerHTML = "";
  const interNote = document.getElementById("interNote");
  if (interNote) interNote.value = "";

  document.getElementById("verifSessionSection")?.classList.add("hidden");
  document.getElementById("verifEnginsSection")?.classList.remove("hidden");
  document.getElementById("pageTitle").textContent = "Vérification";

  if (clearQuery && window.location.search) {
    window.history.replaceState({}, "", window.location.pathname);
  }
  renderEnginsGrid();
}

function closeVerifSession() {
  captureDraftsToSession();
  if (activeSession && activeSession.status === "en_cours" && !hasSessionProgress(activeSession)) {
    const now = new Date().toISOString();
    activeSession.status = "archivee";
    activeSession.deleted = true;
    activeSession.deletedAt = now;
    activeSession.updatedAt = now;
  }
  saveDB(false);
  resetVerifUiState({ clearQuery: true });
}

function armInactivityTimer() {
  clearTimeout(inactivityTimer);
  inactivityTimer = setTimeout(() => {
    if (!activeSession) return;
    captureDraftsToSession();
    activeSession.status = "inter_interrompue";
    activeSession.interNote = activeSession.interNote || "Envoi auto après 15 min d'inactivité";
    activeSession.updatedAt = new Date().toISOString();
    saveDB(true);
    toast("Inactivité 15 min : session enregistrée en INTER");
    renderVerifSession();
  }, INACTIVITY_AUTO_SAVE_MS);
}

["pointerdown", "keydown", "input"].forEach(ev => {
  document.addEventListener(ev, () => {
    if (activeSession) {
      armInactivityTimer();
      if (typeof touchEnginPresence === "function") {
        touchEnginPresence(activeEngin, activeSession.lastAgent || getLastAgent());
      }
    }
  }, { passive: true });
});

window.addEventListener("visibilitychange", () => {
  if (document.hidden && activeSession) {
    captureDraftsToSession();
    activeSession.updatedAt = new Date().toISOString();
    saveDB(false);
  }
});

function captureDraftsToSession() {
  if (!activeSession) return;
  const agentEl = document.getElementById("verifAgent");
  if (agentEl) {
    const val = agentEl.value.trim();
    if (val) {
      activeSession.lastAgent = val;
      saveLastAgent(val);
      if (!activeSession.startedBy) activeSession.startedBy = val;
      if (!activeSession.contributors.includes(val)) activeSession.contributors.push(val);
    }
  }

  const carb = document.getElementById("vehCarburant");
  if (carb) {
    activeSession.vehicleDraft = {
      carburant: carb.value,
      niveaux: document.getElementById("vehNiveaux")?.value || "OK",
      adblue: document.getElementById("vehAdblue")?.value ?? null,
      eclairage: document.getElementById("vehEclairage")?.value || "OK",
      gyro: document.getElementById("vehGyro")?.value || "OK",
      comment: document.getElementById("vehComment")?.value || ""
    };
  }

  document.querySelectorAll("[data-item-draft]").forEach(el => {
    const id = el.getAttribute("data-item-draft");
    if (!id) return;
    activeSession.itemDrafts[id] = {
      status: document.getElementById(`res_${id}`)?.value || "OK",
      pressure: document.getElementById(`bar_${id}`)?.value ?? "",
      qty: document.getElementById(`qty_${id}`)?.value ?? "",
      anomMode: document.getElementById(`anomMode_${id}`)?.value || "update",
      comment: document.getElementById(`com_${id}`)?.value ?? ""
    };
  });
  activeSession.updatedAt = new Date().toISOString();
}

function renderVehicleDraftHtml(engin) {
  const d = activeSession?.vehicleDraft || {};
  const adblueHtml = hasAdblue(engin)
    ? `<div><label for="vehAdblue">AdBlue</label><select id="vehAdblue">
        ${["OK", "À compléter", "Anomalie"].map(v => `<option ${d.adblue === v ? "selected" : ""}>${v}</option>`).join("")}
      </select></div>`
    : "";

  return `
    <div class="grid-2">
      <div><label for="vehCarburant">Carburant</label><select id="vehCarburant">
        ${["Plein (4/4)", "3/4", "1/2", "1/4", "Réserve"].map(v => `<option ${d.carburant === v ? "selected" : ""}>${v}</option>`).join("")}
      </select></div>
      <div><label for="vehNiveaux">Niveaux</label><select id="vehNiveaux">
        ${["OK", "À compléter", "Anomalie"].map(v => `<option ${d.niveaux === v ? "selected" : ""}>${v}</option>`).join("")}
      </select></div>
      ${adblueHtml}
      <div><label for="vehEclairage">Éclairage</label><select id="vehEclairage">
        <option value="OK" ${d.eclairage !== "Défaut" ? "selected" : ""}>OK</option>
        <option value="Défaut" ${d.eclairage === "Défaut" ? "selected" : ""}>Défaut constaté</option>
      </select></div>
      <div><label for="vehGyro">Gyrophares / 2-tons</label><select id="vehGyro">
        <option value="OK" ${d.gyro !== "Défaut" ? "selected" : ""}>OK</option>
        <option value="Défaut" ${d.gyro === "Défaut" ? "selected" : ""}>Défaut constaté</option>
      </select></div>
    </div>
    <label for="vehComment">Remarque véhicule</label>
    <textarea id="vehComment" placeholder="Appoint, voyant, bruit...">${escapeHtml(d.comment || "")}</textarea>
  `;
}

function renderVerifSession() {
  const wrap = document.getElementById("verifContent");
  if (!wrap || !activeSession) return;

  const sections = buildSectionsForEngin(activeEngin);
  const doneCount = sections.filter(s => Boolean(activeSession.validatedSections?.[s.id])).length;
  const pct = sections.length ? Math.round((doneCount / sections.length) * 100) : 0;
  const allDone = doneCount === sections.length;

  const isInter = activeSession.status === "inter_interrompue";
  const otherContributors = (activeSession.contributors || []).filter(c => c && c !== activeSession.lastAgent);

  const interBanner = isInter ? `
    <div class="card inter-banner">
      <strong>⚠️ Vérification interrompue (INTER)</strong>
      <div class="item-meta">Dernier agent : ${escapeHtml(activeSession.lastAgent || "Non précisé")} • ${formatDate(activeSession.updatedAt)}${activeSession.interNote ? ` • ${escapeHtml(activeSession.interNote)}` : ""}</div>
      <div class="muted" style="margin-top:4px;">Indique le nom de l'agent qui reprend pour verrouiller les prochains volets à son nom.</div>
    </div>
  ` : "";

  const sectionsHtml = sections.map(sec => {
    const lockInfo = activeSession.validatedSections?.[sec.id];
    const isLocked = Boolean(lockInfo);
    const bodyHtml = sec.kind === "vehicle"
      ? renderVehicleDraftHtml(activeEngin)
      : sec.groups.map((grp, gIdx) => {
          const rows = grp.items.map(item => {
            const safeId = escapeHtml(item.id);
            const draft = activeSession.itemDrafts[item.id] || {};
            const status = draft.status || "OK";
            const openAnom = getOpenAnomalyForItem(item.id);
            const photoUrl = normalizePhotoUrl(item.photo);
            const showPressure = isAriItem(item);
            const showQty = item.type === "quantite";

            const anomBadge = openAnom
              ? `<span class="badge badge-warn" title="Anomalie en cours de traitement par le service">* En cours</span>`
              : "";
            const anomNote = openAnom
              ? `<div class="anom-open-note"><strong>* Anomalie en cours de traitement par le service</strong> — ${escapeHtml(openAnom.comment)} (${formatDate(openAnom.date)})${openAnom.closeRequested ? ` • <em>Clôture demandée</em>` : ""}</div>`
              : "";

            return `
              <div class="item-row ${openAnom ? "has-open-anom" : ""}" data-item-draft="${safeId}">
                <div class="item-head">
                  <div>
                    <strong>${escapeHtml(item.name)}</strong> ${anomBadge}
                    <div class="item-meta">${escapeHtml(item.freq)} • Dernière vérif : ${formatDate(item.lastCheck)}${showQty ? ` • Attendu : ${Number(item.expectedQty) || 1}` : ""}</div>
                  </div>
                  ${photoUrl ? `<img src="${escapeHtml(photoUrl)}" class="item-photo" alt="${escapeHtml(item.name)}" data-photo-src="${escapeHtml(item.photo)}" data-photo-title="${escapeHtml(item.name)}">` : ""}
                </div>
                ${anomNote}
                <div class="grid-2">
                  <div>
                    <label for="res_${safeId}">État</label>
                    <select id="res_${safeId}" ${isLocked ? "disabled" : ""} onchange="onItemStatusChange('${safeId}')">
                      <option value="OK" ${status === "OK" ? "selected" : ""}>OK</option>
                      <option value="Anomalie" ${status === "Anomalie" ? "selected" : ""}>Anomalie / Absent</option>
                    </select>
                  </div>
                  ${showPressure ? `<div><label for="bar_${safeId}">Pression (bars)</label><input type="number" id="bar_${safeId}" min="0" max="400" ${isLocked ? "disabled" : ""} value="${escapeHtml(draft.pressure ?? "")}"></div>` : ""}
                  ${showQty ? `<div><label for="qty_${safeId}">Quantité</label><input type="number" id="qty_${safeId}" min="0" ${isLocked ? "disabled" : ""} value="${escapeHtml(draft.qty ?? (Number(item.expectedQty) || 1))}"></div>` : ""}
                </div>
                <div id="anomBox_${safeId}" class="${status === "Anomalie" ? "" : "hidden"}">
                  ${openAnom ? `
                    <label for="anomMode_${safeId}">Suivi de l'anomalie ouverte</label>
                    <select id="anomMode_${safeId}" ${isLocked ? "disabled" : ""}>
                      <option value="update" ${draft.anomMode === "update" ? "selected" : ""}>Constat identique / mise à jour</option>
                      <option value="worsened" ${draft.anomMode === "worsened" ? "selected" : ""}>Aggravation constatée</option>
                      <option value="resolved" ${draft.anomMode === "resolved" ? "selected" : ""}>Résolu (demander clôture admin)</option>
                    </select>
                  ` : `<input type="hidden" id="anomMode_${safeId}" value="new">`}
                  <label for="com_${safeId}">Motif / constat actuel</label>
                  <textarea id="com_${safeId}" ${isLocked ? "disabled" : ""} placeholder="Défaut, manque, évolution...">${escapeHtml(draft.comment || "")}</textarea>
                  ${!isLocked ? `<label for="pho_${safeId}">Photo (optionnel)</label><input type="file" id="pho_${safeId}" accept="image/*" capture="environment">` : ""}
                </div>
              </div>
            `;
          }).join("");

          if (!grp.label) return rows;

          const okCount = grp.items.filter(it => (activeSession.itemDrafts[it.id]?.status || "OK") === "OK").length;
          return `
            <details class="card verif-subvolet" style="margin:8px 0;border-left:3px solid var(--engin-color, #2563eb);">
              <summary style="cursor:pointer;display:flex;justify-content:space-between;align-items:center;gap:8px;">
                <strong>${escapeHtml(grp.label)}</strong>
                <span class="badge badge-blue">${okCount}/${grp.items.length} OK</span>
              </summary>
              <div style="margin-top:10px;">
                ${rows}
                ${!isLocked ? `
                  <div class="row-actions">
                    <button type="button" class="btn btn-secondary btn-sm" onclick="markSubgroupAllOk('${sec.id}', ${gIdx})">Tout OK (${escapeHtml(grp.label)})</button>
                  </div>
                ` : ""}
              </div>
            </details>
          `;
        }).join("");

    return `
      <details class="card verif-volet ${isLocked ? "is-locked" : ""}" ${!isLocked && sec.id === "sec_vehicule" ? "open" : ""}>
        <summary>
          <div>
            <strong>${escapeHtml(sec.title)}</strong>
            ${isLocked ? `<div class="item-meta">🔒 Validé par ${escapeHtml(lockInfo.by)} • ${formatDate(lockInfo.at)}</div>` : ""}
          </div>
          <span class="badge ${isLocked ? "badge-ok" : "badge-warn"}">${isLocked ? "Validé" : "À faire"}</span>
        </summary>
        <div style="margin-top:12px;">
          ${bodyHtml}
          <div class="row-actions">
            ${!isLocked && sec.kind === "items" ? `<button type="button" class="btn btn-secondary btn-sm" onclick="markSectionAllOk('${sec.id}')">Tout OK</button>` : ""}
            ${!isLocked ? `<button type="button" class="btn btn-ok btn-sm" onclick="validateSection('${sec.id}')">Confirmer ce volet</button>` : `<span class="muted">Volet verrouillé (non modifiable par un autre agent)</span>`}
          </div>
        </div>
      </details>
    `;
  }).join("");

  const currentAgentValue = activeSession.lastAgent || getLastAgent() || "";

  wrap.innerHTML = `
    <div class="card verif-sticky">
      <div class="row" style="justify-content:space-between;">
        <strong>Progression ${escapeHtml(activeEngin)}</strong>
        <span class="badge ${allDone ? "badge-ok" : "badge-blue"}">${doneCount} / ${sections.length} volets (${pct}%)</span>
      </div>
      <div class="verif-progress-bar"><div class="verif-progress-fill" style="width:${pct}%;"></div></div>
      <label for="verifAgent">${otherContributors.length ? "Agent qui reprend / vérifie" : "Agent / Vérificateur"}</label>
      <input id="verifAgent" type="text" value="${escapeHtml(currentAgentValue)}" placeholder="Ex : Dupont" onchange="captureDraftsToSession()">
    </div>
    <div id="verifPresenceBanner" class="hidden"></div>
    ${interBanner}
    ${sectionsHtml}
    <div class="card">
      <button type="button" class="btn btn-primary btn-block" ${allDone ? "" : "disabled"} onclick="confirmFullVerification()">
        ${allDone ? `Confirmer la vérification complète — ${escapeHtml(activeEngin)}` : `Validez tous les volets pour confirmer (${doneCount}/${sections.length})`}
      </button>
    </div>
  `;

  if (typeof renderEnginPresenceBanner === "function") {
    renderEnginPresenceBanner("verifPresenceBanner", activeEngin);
  }
}

function onItemStatusChange(id) {
  const val = document.getElementById(`res_${id}`)?.value;
  document.getElementById(`anomBox_${id}`)?.classList.toggle("hidden", val !== "Anomalie");
  captureDraftsToSession();
}

function markSubgroupAllOk(sectionId, groupIndex) {
  captureDraftsToSession();
  const sections = buildSectionsForEngin(activeEngin);
  const sec = sections.find(s => s.id === sectionId);
  const grp = sec?.groups?.[groupIndex];
  if (!grp) return;
  for (const item of grp.items) {
    activeSession.itemDrafts[item.id] = {
      ...(activeSession.itemDrafts[item.id] || {}),
      status: "OK",
      comment: ""
    };
  }
  saveDB(false);
  renderVerifSession();
  toast(`${grp.label} passé en OK`);
}

function markSectionAllOk(sectionId) {
  captureDraftsToSession();
  const sections = buildSectionsForEngin(activeEngin);
  const sec = sections.find(s => s.id === sectionId);
  if (!sec) return;
  for (const grp of sec.groups) {
    for (const item of grp.items) {
      activeSession.itemDrafts[item.id] = {
        ...(activeSession.itemDrafts[item.id] || {}),
        status: "OK",
        comment: ""
      };
    }
  }
  saveDB(false);
  renderVerifSession();
  toast(`${sec.title} passé en OK`);
}

function requestAnomalyClosure(openAnom, agent, now, note) {
  openAnom.updates = Array.isArray(openAnom.updates) ? openAnom.updates : [];
  openAnom.closeRequested = true;
  openAnom.updatedAt = now;
  openAnom.closeRequest = {
    date: now,
    agent,
    sessionId: activeSession?.id || "",
    note: note || "Présence / état OK constaté en vérification"
  };
  openAnom.updates.push({
    date: now,
    agent,
    mode: "close_request",
    note: `Demande de clôture : ${openAnom.closeRequest.note}`
  });
}

async function validateSection(sectionId) {
  if (isVerifSubmitting || !activeSession) return;
  captureDraftsToSession();
  const agent = (activeSession.lastAgent || "Non précisé").trim();
  const sections = buildSectionsForEngin(activeEngin);
  const sec = sections.find(s => s.id === sectionId);
  if (!sec) return;

  isVerifSubmitting = true;
  try {
    const now = new Date().toISOString();
    if (sec.kind === "vehicle") {
      const d = activeSession.vehicleDraft || {};
      const adblueIssue = d.adblue !== null && d.adblue !== undefined && d.adblue !== "OK";
      const hasIssue = (d.niveaux || "OK") !== "OK" || adblueIssue || (d.eclairage || "OK") !== "OK" || (d.gyro || "OK") !== "OK" || d.carburant === "Réserve";
      const parts = [`Niveaux: ${d.niveaux || "OK"}`];
      if (d.adblue !== null && d.adblue !== undefined) parts.push(`AdBlue: ${d.adblue}`);
      parts.push(`Éclairage: ${d.eclairage || "OK"}`, `Gyro: ${d.gyro || "OK"}`);

      db.checks.unshift({
        id: uid(), sessionId: activeSession.id, date: now, agent, engin: activeEngin, zone: "Véhicule", itemId: null,
        itemName: `Contrôle véhicule (${d.carburant || "Plein (4/4)"})`,
        status: hasIssue ? "Anomalie" : "OK", pressure: null, qty: parts.join(" | "), source: "Vérification"
      });
      if (hasIssue) {
        db.anomalies.unshift({
          id: uid(), date: now, updatedAt: now, agent, engin: activeEngin, zone: "Véhicule", itemId: null,
          itemName: `Véhicule ${activeEngin}`,
          comment: (d.comment || "").trim() || `Carburant: ${d.carburant}, ${parts.join(", ")}`,
          photo: "", source: "Vérification", status: "À faire", updates: [],
          closeRequested: false, closeRequest: null, deleted: false, deletedAt: null
        });
      }
    } else {
      for (const grp of sec.groups) {
        for (const item of grp.items) {
          const draft = activeSession.itemDrafts[item.id] || {};
          const status = draft.status || "OK";
          const photo = status === "Anomalie" ? await compressPhoto(document.getElementById(`pho_${item.id}`)) : "";
          item.lastCheck = now;
          item.updatedAt = now;

          db.checks.unshift({
            id: uid(), sessionId: activeSession.id, date: now, agent, engin: item.engin, zone: item.zone, itemId: item.id,
            itemName: item.name, status, pressure: draft.pressure || null, qty: draft.qty || null,
            source: "Vérification"
          });

          const openAnom = getOpenAnomalyForItem(item.id);
          if (status === "OK") {
            if (openAnom) {
              requestAnomalyClosure(openAnom, agent, now, "Présence / état OK validé lors de la vérification");
            }
          } else {
            const note = (draft.comment || "").trim() || "Anomalie signalée en vérification";
            if (openAnom) {
              openAnom.updates = Array.isArray(openAnom.updates) ? openAnom.updates : [];
              openAnom.updatedAt = now;
              if (draft.anomMode === "resolved") {
                requestAnomalyClosure(openAnom, agent, now, note);
              } else {
                openAnom.closeRequested = false;
                openAnom.closeRequest = null;
                openAnom.updates.push({ date: now, agent, mode: draft.anomMode || "update", note });
                if (draft.anomMode === "worsened") {
                  openAnom.comment = `${openAnom.comment} — [Aggravation ${formatDate(now)}] ${note}`;
                }
              }
            } else {
              db.anomalies.unshift({
                id: uid(), date: now, updatedAt: now, agent, engin: item.engin, zone: item.zone, itemId: item.id,
                itemName: item.name, comment: note, photo, source: "Vérification", status: "À faire",
                updates: [], closeRequested: false, closeRequest: null, deleted: false, deletedAt: null
              });
            }
          }
        }
      }
    }

    activeSession.validatedSections[sectionId] = { by: agent, at: now };
    activeSession.status = "en_cours";
    activeSession.updatedAt = now;
    saveDB(true);
    toast(`${sec.title} validé`);
    renderVerifSession();
  } finally {
    isVerifSubmitting = false;
  }
}

function openInterConfirmModal() {
  document.getElementById("interConfirmModal")?.classList.remove("hidden");
}

function closeInterConfirmModal() {
  document.getElementById("interConfirmModal")?.classList.add("hidden");
}

function confirmInterDeparture() {
  if (!activeSession) return;
  captureDraftsToSession();
  activeSession.status = "inter_interrompue";
  activeSession.interNote = (document.getElementById("interNote")?.value || "").trim() || "Départ en intervention";
  activeSession.updatedAt = new Date().toISOString();
  saveDB(true);
  closeInterConfirmModal();
  toast("Session enregistrée en INTER");
  closeVerifSession();
}

function confirmFullVerification() {
  if (!activeSession || isVerifSubmitting) return;
  const sections = buildSectionsForEngin(activeEngin);
  const allDone = sections.every(s => Boolean(activeSession.validatedSections?.[s.id]));
  if (!allDone) {
    toast("Validez tous les volets avant confirmation");
    return;
  }

  isVerifSubmitting = true;
  try {
    const agent = (activeSession.lastAgent || getLastAgent() || "Non précisé").trim();
    const contributors = (activeSession.contributors || []).join(", ") || agent;
    const now = new Date().toISOString();
    db.checks.unshift({
      id: uid(), sessionId: activeSession.id, date: now, agent, engin: activeEngin, zone: "Synthèse", itemId: null,
      itemName: `Vérification complète validée (${contributors})`, status: "OK",
      pressure: null, qty: null, source: "Synthèse"
    });
    activeSession.status = "validee";
    activeSession.validatedAt = now;
    activeSession.updatedAt = now;
    saveDB(true);
    toast(`Vérification complète de ${activeEngin} confirmée`);
    resetVerifUiState({ clearQuery: true });
  } finally {
    isVerifSubmitting = false;
  }
}
