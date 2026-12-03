const API_BASE = window.location.origin.startsWith("http")
  ? `${window.location.origin}/api`
  : "http://localhost:3000/api";

const state = {
  token: localStorage.getItem("focus_token") || null,
  user: JSON.parse(localStorage.getItem("focus_user") || "null"),
  selectedMinutes: 25,
  deviceStatus: null,
  activeSession: null,
  pollIntervalId: null,
  countdownIntervalId: null
};

// DOM references
const loginSection = document.getElementById("loginSection");
const dashboardSection = document.getElementById("dashboardSection");
const userControls = document.getElementById("userControls");
const welcomeText = document.getElementById("welcomeText");
const loginForm = document.getElementById("loginForm");
const usernameInput = document.getElementById("usernameInput");
const passwordInput = document.getElementById("passwordInput");
const demoFillBtn = document.getElementById("demoFillBtn");
const loginError = document.getElementById("loginError");
const logoutBtn = document.getElementById("logoutBtn");

const deviceStatusBadge = document.getElementById("deviceStatusBadge");
const deviceDetails = document.getElementById("deviceDetails");
const pairingControls = document.getElementById("pairingControls");
const pairedControls = document.getElementById("pairedControls");
const generateCodeBtn = document.getElementById("generateCodeBtn");
const pairingCodeDisplay = document.getElementById("pairingCodeDisplay");
const pairingCodeValue = document.getElementById("pairingCodeValue");
const unpairBtn = document.getElementById("unpairBtn");

const sessionStatusBadge = document.getElementById("sessionStatusBadge");
const countdownTimer = document.getElementById("countdownTimer");
const timerSubtext = document.getElementById("timerSubtext");
const durationButtons = document.getElementById("durationButtons");
const startSessionBtn = document.getElementById("startSessionBtn");
const stopSessionBtn = document.getElementById("stopSessionBtn");
const sessionNotice = document.getElementById("sessionNotice");

const policyList = document.getElementById("policyList");
const historyBody = document.getElementById("historyBody");
const refreshHistoryBtn = document.getElementById("refreshHistoryBtn");

async function apiRequest(path, options = {}) {
  const headers = { "Content-Type": "application/json", ...(options.headers || {}) };
  if (state.token) {
    headers["Authorization"] = `Bearer ${state.token}`;
  }
  const response = await fetch(`${API_BASE}${path}`, { ...options, headers });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) {
    throw new Error(data.error || `Request failed (${response.status})`);
  }
  return data;
}

function showView(authenticated) {
  if (authenticated) {
    loginSection.classList.add("hidden");
    dashboardSection.classList.remove("hidden");
    userControls.classList.remove("hidden");
    welcomeText.textContent = `Welcome, ${state.user?.username || "User"}`;
  } else {
    loginSection.classList.remove("hidden");
    dashboardSection.classList.add("hidden");
    userControls.classList.add("hidden");
  }
}

function formatDuration(secondsTotal) {
  const safe = Math.max(0, Math.floor(secondsTotal));
  const mins = Math.floor(safe / 60);
  const secs = safe % 60;
  return `${String(mins).padStart(2, "0")}:${String(secs).padStart(2, "0")}`;
}

function formatDateTime(iso) {
  if (!iso) return "—";
  return new Date(iso).toLocaleString();
}

function showSessionNotice(message, isError = false) {
  sessionNotice.textContent = message;
  sessionNotice.classList.remove("hidden");
  sessionNotice.style.color = isError ? "#dc2626" : "#2563eb";
  setTimeout(() => {
    sessionNotice.classList.add("hidden");
  }, 4000);
}

// Login handlers
demoFillBtn.addEventListener("click", () => {
  usernameInput.value = "demo";
  passwordInput.value = "demo1234";
});

loginForm.addEventListener("submit", async (e) => {
  e.preventDefault();
  loginError.classList.add("hidden");
  try {
    const result = await apiRequest("/auth/login", {
      method: "POST",
      body: JSON.stringify({
        username: usernameInput.value.trim(),
        password: passwordInput.value
      })
    });
    state.token = result.token;
    state.user = result.user;
    localStorage.setItem("focus_token", state.token);
    localStorage.setItem("focus_user", JSON.stringify(state.user));
    initDashboard();
  } catch (err) {
    loginError.textContent = err.message;
    loginError.classList.remove("hidden");
  }
});

logoutBtn.addEventListener("click", () => {
  stopPolling();
  state.token = null;
  state.user = null;
  state.deviceStatus = null;
  state.activeSession = null;
  localStorage.removeItem("focus_token");
  localStorage.removeItem("focus_user");
  showView(false);
});

// Duration selection
durationButtons.addEventListener("click", (e) => {
  const btn = e.target.closest("button[data-minutes]");
  if (!btn || state.activeSession) return;
  state.selectedMinutes = Number(btn.dataset.minutes);
  durationButtons.querySelectorAll("button").forEach((b) => b.classList.remove("active"));
  btn.classList.add("active");
  countdownTimer.textContent = formatDuration(state.selectedMinutes * 60);
});

// Pairing controls
generateCodeBtn.addEventListener("click", async () => {
  try {
    const data = await apiRequest("/devices/pair", {
      method: "POST",
      body: JSON.stringify({ action: "request" })
    });
    pairingCodeValue.textContent = data.pairingToken;
    pairingCodeDisplay.classList.remove("hidden");
    await refreshStatus();
  } catch (err) {
    showSessionNotice(err.message, true);
  }
});

unpairBtn.addEventListener("click", async () => {
  try {
    await apiRequest("/devices/unpair", { method: "POST" });
    pairingCodeDisplay.classList.add("hidden");
    await refreshStatus();
  } catch (err) {
    showSessionNotice(err.message, true);
  }
});

// Session start/stop
startSessionBtn.addEventListener("click", async () => {
  try {
    const data = await apiRequest("/focus-sessions", {
      method: "POST",
      body: JSON.stringify({ duration: state.selectedMinutes })
    });
    state.activeSession = data.session;
    showSessionNotice("Focus session started. Desktop companion notified.");
    renderSessionState();
    await refreshHistory();
  } catch (err) {
    showSessionNotice(err.message, true);
  }
});

stopSessionBtn.addEventListener("click", async () => {
  if (!state.activeSession) return;
  try {
    await apiRequest(`/focus-sessions/${state.activeSession.id}/stop`, {
      method: "POST",
      body: JSON.stringify({ stoppedBy: "USER" })
    });
    state.activeSession = null;
    showSessionNotice("Focus session stopped. Normal operation restored.");
    renderSessionState();
    await refreshHistory();
  } catch (err) {
    showSessionNotice(err.message, true);
  }
});

refreshHistoryBtn.addEventListener("click", refreshHistory);

async function loadPolicies() {
  try {
    const data = await apiRequest("/policies");
    policyList.innerHTML = data.policies
      .map(
        (policy) => `
      <div class="policy-item">
        <div class="policy-title">
          <span>${policy.policyName}</span>
          <span class="policy-tag">${policy.enabled ? "Active" : "Disabled"}</span>
        </div>
        <p class="policy-desc">${policy.description}</p>
      </div>`
      )
      .join("");
  } catch (err) {
    policyList.innerHTML = `<p class="error-text">Unable to load policies: ${err.message}</p>`;
  }
}

async function refreshStatus() {
  try {
    const data = await apiRequest("/devices/status");
    state.deviceStatus = data;

    const prevActiveId = state.activeSession?.id || null;
    state.activeSession = data.activeSession || null;
    const newActiveId = state.activeSession?.id || null;

    if (prevActiveId !== newActiveId) {
      refreshHistory();
    }

    renderDeviceState(data);
    renderSessionState();
  } catch (err) {
    if (err.message.toLowerCase().includes("unauthorized")) {
      logoutBtn.click();
    }
  }
}

function renderDeviceState(data) {
  const device = data.device;
  if (!device || device.pairingStatus === "UNPAIRED") {
    deviceStatusBadge.textContent = "Not Paired";
    deviceStatusBadge.className = "status-pill status-offline";
    deviceDetails.textContent =
      "Pair your local Windows desktop companion to enable focus sessions.";
    pairingControls.classList.remove("hidden");
    pairedControls.classList.add("hidden");
  } else if (device.pairingStatus === "PENDING") {
    deviceStatusBadge.textContent = "Waiting for Companion";
    deviceStatusBadge.className = "status-pill status-pending";
    deviceDetails.textContent =
      "Pairing code generated. Enter it inside the Desktop Companion app.";
    pairingCodeValue.textContent = device.pairingToken;
    pairingCodeDisplay.classList.remove("hidden");
    pairingControls.classList.remove("hidden");
    pairedControls.classList.add("hidden");
  } else if (device.pairingStatus === "PAIRED" && data.connected) {
    deviceStatusBadge.textContent = "Paired & Connected";
    deviceStatusBadge.className = "status-pill status-online";
    deviceDetails.textContent = `Connected to ${device.deviceName} (Code: ${device.pairingToken})`;
    pairingCodeDisplay.classList.add("hidden");
    pairingControls.classList.add("hidden");
    pairedControls.classList.remove("hidden");
  } else {
    deviceStatusBadge.textContent = "Paired (Offline)";
    deviceStatusBadge.className = "status-pill status-pending";
    deviceDetails.textContent = `Paired with ${device.deviceName}, waiting for companion heartbeat...`;
    pairingCodeDisplay.classList.add("hidden");
    pairingControls.classList.add("hidden");
    pairedControls.classList.remove("hidden");
  }
}

function renderSessionState() {
  const isPairedAndConnected =
    state.deviceStatus?.device?.pairingStatus === "PAIRED" &&
    state.deviceStatus?.connected;

  if (state.activeSession) {
    sessionStatusBadge.textContent = "Focus Active";
    sessionStatusBadge.className = "status-pill status-active";
    startSessionBtn.disabled = true;
    stopSessionBtn.disabled = false;
    timerSubtext.textContent = `Session #${state.activeSession.id} in progress (${state.activeSession.duration} min)`;
    updateCountdownTick();
  } else {
    sessionStatusBadge.textContent = "Idle";
    sessionStatusBadge.className = "status-pill status-idle";
    startSessionBtn.disabled = !isPairedAndConnected;
    stopSessionBtn.disabled = true;
    countdownTimer.textContent = formatDuration(state.selectedMinutes * 60);
    timerSubtext.textContent = isPairedAndConnected
      ? "Select a duration and start when ready"
      : "Pair and connect your Desktop Companion first";
  }
}

function updateCountdownTick() {
  if (!state.activeSession) return;
  const remainingSec = Math.max(
    0,
    Math.ceil((new Date(state.activeSession.expiresAt).getTime() - Date.now()) / 1000)
  );
  countdownTimer.textContent = formatDuration(remainingSec);
  if (remainingSec === 0) {
    refreshStatus();
  }
}

async function refreshHistory() {
  try {
    const data = await apiRequest("/focus-sessions");
    const sessions = data.sessions || [];
    if (sessions.length === 0) {
      historyBody.innerHTML = `
        <tr>
          <td colspan="4" class="muted center">No focus sessions recorded yet.</td>
        </tr>`;
      return;
    }
    historyBody.innerHTML = sessions
      .map(
        (s) => `
      <tr>
        <td>${formatDateTime(s.startTime)}</td>
        <td>${formatDateTime(s.endTime)}</td>
        <td>${s.duration} min</td>
        <td><span class="status-pill ${
          s.status === "ACTIVE" ? "status-active" : "status-offline"
        }">${s.status}</span></td>
      </tr>`
      )
      .join("");
  } catch (err) {
    historyBody.innerHTML = `
      <tr>
        <td colspan="4" class="error-text center">Failed to load history: ${err.message}</td>
      </tr>`;
  }
}

function startPolling() {
  stopPolling();
  state.pollIntervalId = setInterval(refreshStatus, 2500);
  state.countdownIntervalId = setInterval(updateCountdownTick, 1000);
}

function stopPolling() {
  if (state.pollIntervalId) clearInterval(state.pollIntervalId);
  if (state.countdownIntervalId) clearInterval(state.countdownIntervalId);
  state.pollIntervalId = null;
  state.countdownIntervalId = null;
}

async function initDashboard() {
  showView(true);
  await Promise.all([loadPolicies(), refreshStatus(), refreshHistory()]);
  startPolling();
}

// Bootstrap on load
if (state.token && state.user) {
  initDashboard();
} else {
  showView(false);
}
