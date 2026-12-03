const { ipcRenderer } = require("electron");

const connBadge = document.getElementById("connBadge");
const connDetails = document.getElementById("connDetails");
const pairCard = document.getElementById("pairCard");
const sessionCard = document.getElementById("sessionCard");

const backendUrlInput = document.getElementById("backendUrlInput");
const deviceNameInput = document.getElementById("deviceNameInput");
const pairingCodeInput = document.getElementById("pairingCodeInput");
const pairBtn = document.getElementById("pairBtn");
const pairError = document.getElementById("pairError");

const sessionBadge = document.getElementById("sessionBadge");
const timerDisplay = document.getElementById("timerDisplay");
const sessionSub = document.getElementById("sessionSub");
const reminderBox = document.getElementById("reminderBox");
const localStopBtn = document.getElementById("localStopBtn");
const unpairBtn = document.getElementById("unpairBtn");

function formatSeconds(total) {
  const safe = Math.max(0, Math.floor(total));
  const m = Math.floor(safe / 60);
  const s = safe % 60;
  return `${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")}`;
}

function renderState(state) {
  if (!deviceNameInput.value && state.deviceName) {
    deviceNameInput.value = state.deviceName;
  }

  if (!state.paired) {
    connBadge.textContent = "Not Paired";
    connBadge.className = "pill pill-off";
    connDetails.textContent = "Enter the pairing code shown in the browser dashboard.";
    pairCard.classList.remove("hidden");
    sessionCard.classList.add("hidden");
    return;
  }

  pairCard.classList.add("hidden");
  sessionCard.classList.remove("hidden");

  if (state.connected) {
    connBadge.textContent = "Connected";
    connBadge.className = "pill pill-ok";
    connDetails.textContent = `Paired as ${state.deviceName} (Code: ${state.pairingToken})`;
  } else {
    connBadge.textContent = "Connection Lost";
    connBadge.className = "pill pill-warn";
    connDetails.textContent =
      "Backend unreachable. Local expiry timer and local Stop control remain active.";
  }

  if (state.activeSession) {
    sessionBadge.textContent = "Focus Active";
    sessionBadge.className = "pill pill-active";
    timerDisplay.textContent = formatSeconds(state.remainingSeconds);
    sessionSub.textContent = `Session #${state.activeSession.id} (${state.activeSession.duration} min)`;
    localStopBtn.disabled = false;
  } else {
    sessionBadge.textContent = "Idle";
    sessionBadge.className = "pill pill-off";
    timerDisplay.textContent = "00:00";
    sessionSub.textContent = "Waiting for a session from the dashboard";
    localStopBtn.disabled = true;
  }

  reminderBox.textContent = state.lastReminder || "Ready.";
}

pairBtn.addEventListener("click", async () => {
  pairError.classList.add("hidden");
  pairBtn.disabled = true;
  try {
    await ipcRenderer.invoke("agent:pair", {
      backendUrl: backendUrlInput.value.trim(),
      deviceName: deviceNameInput.value.trim(),
      pairingToken: pairingCodeInput.value.trim()
    });
    pairingCodeInput.value = "";
  } catch (err) {
    pairError.textContent = err.message;
    pairError.classList.remove("hidden");
  } finally {
    pairBtn.disabled = false;
  }
});

localStopBtn.addEventListener("click", async () => {
  localStopBtn.disabled = true;
  await ipcRenderer.invoke("agent:stop-session");
});

unpairBtn.addEventListener("click", async () => {
  await ipcRenderer.invoke("agent:unpair");
});

ipcRenderer.on("agent:state", (_event, state) => {
  renderState(state);
});

ipcRenderer.invoke("agent:get-state").then(renderState);
