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
  clearTimeout(inactivityTimer);
  clearInterval(presenceTimer);
  activeEngin = "";
  activeSession = null;
  applyEnginTheme("");
  document.getElementById("verifSessionSection")?.classList.add("hidden");
  document.getElementById("verifEnginsSection")?.classList.remove("hidden");
  document.getElementById("pageTitle").textContent = "Vérification";
  renderEnginsGrid();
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
        ${["OK", "À compléter", "Anomalie"].map(v => `<option
