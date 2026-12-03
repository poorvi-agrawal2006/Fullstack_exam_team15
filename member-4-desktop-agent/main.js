const { app, BrowserWindow, ipcMain } = require("electron");
const { execFile } = require("child_process");
const os = require("os");
const path = require("path");

let mainWindow = null;

// Explicit allowlist of non-essential Windows apps that may be safely minimized during focus
const SUPPORTED_DISTRACTION_PROCESSES = [
  "notepad",
  "CalculatorApp",
  "calc",
  "mspaint",
  "Discord",
  "Spotify",
  "Steam"
];

const agentState = {
  backendUrl: process.env.FOCUS_BACKEND_URL || "http://localhost:3000",
  pairingToken: null,
  deviceName: `${os.hostname()} (Windows)`,
  paired: false,
  connected: false,
  activeSession: null,
  minimizedHandles: [],
  pendingStopSessionId: null,
  lastReminder: "Ready to pair with your browser dashboard."
};

function runPowerShell(script) {
  return new Promise((resolve) => {
    if (process.platform !== "win32") {
      resolve("");
      return;
    }
    execFile(
      "powershell.exe",
      ["-NoProfile", "-ExecutionPolicy", "Bypass", "-Command", script],
      { timeout: 5000 },
      (err, stdout) => {
        if (err) {
          resolve("");
          return;
        }
        resolve((stdout || "").trim());
      }
    );
  });
}

async function minimizeSupportedDistractions() {
  if (process.platform !== "win32") return [];
  const listLiteral = SUPPORTED_DISTRACTION_PROCESSES.map((p) => `'${p}'`).join(",");
  const script = `
Add-Type @"
using System;
using System.Runtime.InteropServices;
public class WinFocusHelper {
  [DllImport("user32.dll")] public static extern bool ShowWindowAsync(IntPtr hWnd, int nCmdShow);
  [DllImport("user32.dll")] public static extern bool IsIconic(IntPtr hWnd);
}
"@
$targets = @(${listLiteral})
$handles = @()
Get-Process -ErrorAction SilentlyContinue | Where-Object {
  $targets -contains $_.ProcessName -and $_.MainWindowHandle -ne [IntPtr]::Zero
} | ForEach-Object {
  $h = $_.MainWindowHandle
  if (-not [WinFocusHelper]::IsIconic($h)) {
    [WinFocusHelper]::ShowWindowAsync($h, 6) | Out-Null
    $handles += $h.ToInt64()
  }
}
$handles -join ","
`;
  const output = await runPowerShell(script);
  if (!output) return [];
  return output
    .split(",")
    .map((x) => x.trim())
    .filter((x) => /^\d+$/.test(x));
}

async function restoreMinimizedDistractions() {
  if (process.platform !== "win32" || agentState.minimizedHandles.length === 0) {
    agentState.minimizedHandles = [];
    return;
  }
  const handlesLiteral = agentState.minimizedHandles.join(",");
  const script = `
Add-Type @"
using System;
using System.Runtime.InteropServices;
public class WinFocusRestore {
  [DllImport("user32.dll")] public static extern bool ShowWindowAsync(IntPtr hWnd, int nCmdShow);
}
"@
@(${handlesLiteral}) | ForEach-Object {
  [WinFocusRestore]::ShowWindowAsync([IntPtr]::new([int64]$_), 9) | Out-Null
}
`;
  await runPowerShell(script);
  agentState.minimizedHandles = [];
}

function sendStateToRenderer() {
  if (!mainWindow || mainWindow.isDestroyed()) return;
  const remainingSeconds = agentState.activeSession
    ? Math.max(
        0,
        Math.ceil(
          (new Date(agentState.activeSession.expiresAt).getTime() - Date.now()) / 1000
        )
      )
    : 0;

  mainWindow.webContents.send("agent:state", {
    ...agentState,
    remainingSeconds
  });
}

async function enterFocusSession(session) {
  const isNewSession =
    !agentState.activeSession || agentState.activeSession.id !== session.id;
  agentState.activeSession = session;

  if (isNewSession) {
    agentState.minimizedHandles = await minimizeSupportedDistractions();
    const minimizedCount = agentState.minimizedHandles.length;
    agentState.lastReminder =
      minimizedCount > 0
        ? `Focus active: minimized ${minimizedCount} supported app(s). Stay focused!`
        : "Focus active: stay focused! No supported distracting windows were open.";
  }
  sendStateToRenderer();
}

async function exitFocusSession(reason) {
  if (!agentState.activeSession && agentState.minimizedHandles.length === 0) {
    return;
  }
  agentState.activeSession = null;
  await restoreMinimizedDistractions();
  agentState.lastReminder = reason || "Normal operation restored.";
  sendStateToRenderer();
}

async function pollBackend() {
  if (!agentState.paired || !agentState.pairingToken) {
    sendStateToRenderer();
    return;
  }

  try {
    // Sync any offline local stop once backend connectivity returns
    if (agentState.pendingStopSessionId) {
      const stopRes = await fetch(
        `${agentState.backendUrl}/api/focus-sessions/${agentState.pendingStopSessionId}/stop`,
        {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            "X-Pairing-Token": agentState.pairingToken
          },
          body: JSON.stringify({ stoppedBy: "AGENT_RECOVERY" })
        }
      );
      if (stopRes.ok) {
        agentState.pendingStopSessionId = null;
      }
    }

    const url = `${agentState.backendUrl}/api/devices/status?role=agent&pairingToken=${encodeURIComponent(
      agentState.pairingToken
    )}`;
    const response = await fetch(url);
    if (response.status === 401 || response.status === 404) {
      agentState.paired = false;
      agentState.connected = false;
      agentState.pairingToken = null;
      await exitFocusSession("Device was unpaired from dashboard. Normal operation restored.");
      return;
    }

    if (!response.ok) {
      throw new Error(`HTTP ${response.status}`);
    }

    const data = await response.json();
    agentState.connected = true;

    if (!data.paired) {
      agentState.paired = false;
      agentState.connected = false;
      agentState.pairingToken = null;
      await exitFocusSession("Device unpaired. Normal operation restored.");
      return;
    }

    if (data.activeSession && !agentState.pendingStopSessionId) {
      await enterFocusSession(data.activeSession);
    } else if (!data.activeSession && agentState.activeSession) {
      await exitFocusSession("Focus session ended. Normal operation restored.");
    } else {
      sendStateToRenderer();
    }
  } catch (_err) {
    // Connection lost: keep local session timer & local stop working safely
    agentState.connected = false;
    sendStateToRenderer();
  }
}

function startLocalSessionTick() {
  setInterval(async () => {
    if (!agentState.activeSession) return;
    const expiresMs = new Date(agentState.activeSession.expiresAt).getTime();
    if (Date.now() >= expiresMs) {
      await exitFocusSession(
        "Focus session timer expired locally. Normal operation restored."
      );
    } else {
      sendStateToRenderer();
    }
  }, 1000);
}

// IPC Handlers
ipcMain.handle("agent:get-state", () => {
  const remainingSeconds = agentState.activeSession
    ? Math.max(
        0,
        Math.ceil(
          (new Date(agentState.activeSession.expiresAt).getTime() - Date.now()) / 1000
        )
      )
    : 0;
  return { ...agentState, remainingSeconds };
});

ipcMain.handle("agent:pair", async (_event, payload) => {
  const backendUrl = String(payload.backendUrl || agentState.backendUrl).replace(/\/+$/, "");
  const pairingToken = String(payload.pairingToken || "").trim();
  const deviceName = String(payload.deviceName || agentState.deviceName).trim();

  if (!pairingToken) {
    throw new Error("Please enter the 6-digit pairing code from the dashboard.");
  }

  const response = await fetch(`${backendUrl}/api/devices/pair`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ pairingToken, deviceName })
  });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) {
    throw new Error(data.error || "Pairing failed.");
  }

  agentState.backendUrl = backendUrl;
  agentState.pairingToken = data.device.pairingToken;
  agentState.deviceName = data.device.deviceName;
  agentState.paired = true;
  agentState.connected = true;
  agentState.lastReminder = "Paired and connected to Focus Mode Dashboard.";
  sendStateToRenderer();
  return { success: true };
});

ipcMain.handle("agent:stop-session", async () => {
  const active = agentState.activeSession;
  if (!active) return { success: true };

  // Restore normal operation immediately even if backend is offline
  await exitFocusSession("Stopped locally by user. Normal operation restored.");

  try {
    const response = await fetch(
      `${agentState.backendUrl}/api/focus-sessions/${active.id}/stop`,
      {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "X-Pairing-Token": agentState.pairingToken || ""
        },
        body: JSON.stringify({ stoppedBy: "AGENT" })
      }
    );
    if (!response.ok) {
      agentState.pendingStopSessionId = active.id;
    }
  } catch (_err) {
    // Queue stop sync for when backend reconnects
    agentState.pendingStopSessionId = active.id;
  }

  sendStateToRenderer();
  return { success: true };
});

ipcMain.handle("agent:unpair", async () => {
  await exitFocusSession("Unpaired companion. Normal operation restored.");
  if (agentState.pairingToken) {
    try {
      await fetch(`${agentState.backendUrl}/api/devices/unpair`, {
        method: "POST",
        headers: { "X-Pairing-Token": agentState.pairingToken }
      });
    } catch (_err) {
      // Ignore if backend is offline
    }
  }
  agentState.paired = false;
  agentState.connected = false;
  agentState.pairingToken = null;
  agentState.lastReminder = "Unpaired. Enter a new code to pair again.";
  sendStateToRenderer();
  return { success: true };
});

function createWindow() {
  mainWindow = new BrowserWindow({
    width: 460,
    height: 600,
    resizable: true,
    title: "Focus Mode Companion",
    webPreferences: {
      nodeIntegration: true,
      contextIsolation: false
    }
  });

  mainWindow.loadFile(path.join(__dirname, "index.html"));
}

app.whenReady().then(() => {
  createWindow();
  startLocalSessionTick();
  setInterval(pollBackend, 2000);
});

app.on("before-quit", async () => {
  await restoreMinimizedDistractions();
});

app.on("window-all-closed", () => {
  app.quit();
});
