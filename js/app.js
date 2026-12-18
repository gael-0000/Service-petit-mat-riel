function initApp() {
  // 1. Page Terrain : afficher les boutons d'engins
  const enginsList = document.getElementById("enginsList");
  if (enginsList) {
    renderEnginsList();
  }

  // 2. Page Admin : rien d'autre à afficher tant que le PIN n'est pas validé
  const adminPanel = document.getElementById("adminPanel");
  if (adminPanel && isAdmin) {
    switchAdminTab("dash");
  }

  // 3. Synchro silencieuse au chargement (commune aux 3 pages)
  syncFromCloud(false);
}

// --- TERRAIN ---
function renderEnginsList() {
  const container = document.getElementById("enginsList");
  if (!container) return;

  const engins = getEnginsList();
  container.innerHTML = engins
    .map(
      (engin) =>
        `<button type="button" class="btn primary" onclick="openVerif('${engin}')">${engin}</button>`
    )
    .join("");
}

function openVerif(engin) {
  currentVerifEngin = engin;
  const enginsSection = document.getElementById("terrainEngins");
  const verifSection = document.getElementById("terrainVerif");
  const title = document.getElementById("verifTitle");

  if (title) title.textContent = `Vérification — ${engin}`;
  if (enginsSection) enginsSection.classList.add("hidden");
  if (verifSection) verifSection.classList.remove("hidden");

  renderVerifItems();
}

function closeVerif() {
  currentVerifEngin = "";
  const enginsSection = document.getElementById("terrainEngins");
  const verifSection = document.getElementById("terrainVerif");

  if (verifSection) verifSection.classList.add("hidden");
  if (enginsSection) enginsSection.classList.remove("hidden");
}

function renderVerifItems() {
  const container = document.getElementById("verifItems");
  if (!container || !currentVerifEngin) return;

  const items = (db.items || []).filter((i) => i.engin === currentVerifEngin);
  if (!items.length) {
    container.innerHTML = `<p>Aucun matériel configuré pour ${currentVerifEngin}.</p>`;
    return;
  }

  container.innerHTML = items
    .map(
      (i) => `
      <div class="card">
        <strong>${i.name}</strong> — ${i.zone || "Zone non précisée"}<br>
        <small>Attendu : ${i.expectedQty} | Dernière vérif : ${formatDate(i.lastCheck)}</small>
      </div>`
    )
    .join("");
}

// --- ADMIN ---
function unlockAdmin() {
  const input = document.getElementById("adminPinInput");
  const pin = input ? input.value.trim() : "";

  if (pin !== String(db.adminPin || "1234")) {
    toast("Code PIN incorrect");
    return;
  }

  isAdmin = true;
  if (input) input.value = "";
  document.getElementById("adminLock")?.classList.add("hidden");
  document.getElementById("adminPanel")?.classList.remove("hidden");
  switchAdminTab("dash");
}

function switchAdminTab(tabName) {
  document.querySelectorAll(".chip").forEach((chip) => {
    chip.classList.toggle("active", chip.dataset.tab === tabName);
  });

  document.querySelectorAll(".admin-tab").forEach((panel) => {
    panel.classList.add("hidden");
  });

  const activePanel = document.getElementById(`tab-${tabName}`);
  if (activePanel) activePanel.classList.remove("hidden");
}

function updatePin() {
  const input = document.getElementById("newPinInput");
  const np = input ? input.value.trim() : "";

  if (!np || np.length < 4) {
    toast("4 caractères minimum");
    return;
  }

  db.adminPin = np;
  saveDB();
  if (input) input.value = "";
  toast("PIN mis à jour");
}

document.addEventListener("DOMContentLoaded", initApp);
