const crypto = require("crypto");
const dataManager = require("../../member-3-data-management/dataManager");

// Simple in-memory auth token store for MVP
const activeTokens = new Map();

function extractBearerToken(req) {
  const auth = req.headers.authorization || "";
  if (auth.startsWith("Bearer ")) {
    return auth.slice(7).trim();
  }
  return null;
}

function getAuthenticatedUser(req) {
  const token = extractBearerToken(req);
  if (!token) return null;
  const sessionInfo = activeTokens.get(token);
  if (!sessionInfo) return null;
  return dataManager.findUserById(sessionInfo.userId);
}

function getAgentDevice(req) {
  const pairingToken =
    req.headers["x-pairing-token"] ||
    req.query.pairingToken ||
    (req.body && req.body.pairingToken);
  if (!pairingToken) return null;
  return dataManager.findDeviceByToken(String(pairingToken).trim());
}

function isDeviceConnected(device) {
  if (!device || device.pairingStatus !== "PAIRED" || !device.lastSeen) {
    return false;
  }
  return Date.now() - new Date(device.lastSeen).getTime() <= 10000;
}

// POST /api/auth/login
function login(req, res) {
  const { username, password } = req.body || {};
  if (!username || !password) {
    return res.status(400).json({ error: "Username and password are required." });
  }

  const user = dataManager.findUserByUsername(String(username).trim());
  if (!user || !dataManager.verifyPassword(String(password), user.password)) {
    return res.status(401).json({ error: "Invalid username or password." });
  }

  const token = crypto.randomBytes(24).toString("hex");
  activeTokens.set(token, { userId: user.id, username: user.username });

  return res.json({
    token,
    user: { id: user.id, username: user.username, email: user.email }
  });
}

// GET /api/policies
function getPolicies(req, res) {
  const user = getAuthenticatedUser(req);
  const agentDevice = getAgentDevice(req);
  if (!user && !agentDevice) {
    return res.status(401).json({ error: "Unauthorized" });
  }
  return res.json({ policies: dataManager.getPolicies() });
}

// POST /api/devices/pair
function pairDevice(req, res) {
  const user = getAuthenticatedUser(req);
  const { action, pairingToken, deviceName } = req.body || {};

  // Mode 1: Dashboard generates a pending 6-digit pairing code
  if (action === "request") {
    if (!user) {
      return res.status(401).json({ error: "Unauthorized" });
    }
    const generatedCode = String(crypto.randomInt(100000, 999999));
    const device = dataManager.upsertDevicePairing({
      deviceName: "Windows Desktop Companion",
      pairingStatus: "PENDING",
      pairingToken: generatedCode,
      userId: user.id,
      lastSeen: null
    });
    return res.status(201).json({
      message: "Pairing code generated.",
      pairingToken: device.pairingToken,
      device
    });
  }

  // Mode 2: Companion confirms pairing using pairingToken (or authenticated direct pair)
  if (!pairingToken) {
    return res.status(400).json({ error: "pairingToken is required." });
  }

  const cleanToken = String(pairingToken).trim();
  const cleanName = String(deviceName || "Windows Desktop").trim();
  const existing = dataManager.findDeviceByToken(cleanToken);

  if (existing) {
    const updated = dataManager.updateDeviceByToken(cleanToken, {
      deviceName: cleanName,
      pairingStatus: "PAIRED",
      lastSeen: new Date().toISOString()
    });
    return res.json({
      message: "Device paired successfully.",
      device: updated
    });
  }

  if (user) {
    const created = dataManager.upsertDevicePairing({
      deviceName: cleanName,
      pairingStatus: "PAIRED",
      pairingToken: cleanToken,
      userId: user.id,
      lastSeen: new Date().toISOString()
    });
    return res.status(201).json({
      message: "Device paired successfully.",
      device: created
    });
  }

  return res.status(404).json({
    error: "Invalid pairing code. Generate a pairing code on the dashboard first."
  });
}

// POST /api/devices/unpair
function unpairDevice(req, res) {
  const user = getAuthenticatedUser(req);
  const agentDevice = getAgentDevice(req);
  if (!user && !agentDevice) {
    return res.status(401).json({ error: "Unauthorized" });
  }

  const userId = user ? user.id : agentDevice.userId;
  const device = dataManager.getLatestDeviceForUser(userId);

  if (device) {
    dataManager.upsertDevicePairing({
      ...device,
      pairingStatus: "UNPAIRED",
      lastSeen: null
    });
  }

  // Ensure any active session is stopped cleanly when unpairing
  const activeSession = dataManager.getActiveSessionForUser(userId);
  if (activeSession) {
    dataManager.updateSession(activeSession.id, {
      status: "STOPPED",
      endTime: new Date().toISOString()
    });
  }

  return res.json({ message: "Device unpaired." });
}

// GET /api/devices/status
function getDeviceStatus(req, res) {
  dataManager.expireElapsedSessions();

  const user = getAuthenticatedUser(req);
  let device = null;
  let userId = null;

  if (req.query.role === "agent" || req.headers["x-pairing-token"] || req.query.pairingToken) {
    device = getAgentDevice(req);
    if (!device) {
      return res.status(401).json({ error: "Unknown or unpaired device token." });
    }
    if (device.pairingStatus === "PAIRED") {
      device = dataManager.updateDeviceByToken(device.pairingToken, {
        lastSeen: new Date().toISOString()
      });
    }
    userId = device.userId;
  } else if (user) {
    userId = user.id;
    device = dataManager.getLatestDeviceForUser(userId);
  } else {
    return res.status(401).json({ error: "Unauthorized" });
  }

  const activeSession = dataManager.getActiveSessionForUser(userId);
  const connected = isDeviceConnected(device);

  return res.json({
    paired: Boolean(device && device.pairingStatus === "PAIRED"),
    connected,
    device,
    activeSession,
    policies: dataManager.getPolicies()
  });
}

// POST /api/focus-sessions
function startFocusSession(req, res) {
  dataManager.expireElapsedSessions();

  const user = getAuthenticatedUser(req);
  if (!user) {
    return res.status(401).json({ error: "Unauthorized" });
  }

  const device = dataManager.getLatestDeviceForUser(user.id);
  if (!device || device.pairingStatus !== "PAIRED") {
    return res.status(400).json({
      error: "Cannot start focus session: no desktop companion is paired."
    });
  }

  if (!isDeviceConnected(device)) {
    return res.status(400).json({
      error: "Cannot start focus session: desktop companion is offline."
    });
  }

  const existingActive = dataManager.getActiveSessionForUser(user.id);
  if (existingActive) {
    return res.status(409).json({
      error: "A focus session is already active.",
      session: existingActive
    });
  }

  const durationMinutes = Number(req.body?.duration || 25);
  if (!Number.isFinite(durationMinutes) || durationMinutes <= 0 || durationMinutes > 180) {
    return res.status(400).json({
      error: "Duration must be between 1 and 180 minutes."
    });
  }

  const now = new Date();
  const expiresAt = new Date(now.getTime() + durationMinutes * 60 * 1000);

  const session = dataManager.createSession({
    startTime: now.toISOString(),
    endTime: null,
    duration: durationMinutes,
    expiresAt: expiresAt.toISOString(),
    status: "ACTIVE",
    userId: user.id,
    deviceId: device.id
  });

  return res.status(201).json({
    message: "Focus session started.",
    session,
    policies: dataManager.getPolicies()
  });
}

// POST /api/focus-sessions/:id/stop
function stopFocusSession(req, res) {
  dataManager.expireElapsedSessions();

  const user = getAuthenticatedUser(req);
  const agentDevice = getAgentDevice(req);
  if (!user && !agentDevice) {
    return res.status(401).json({ error: "Unauthorized" });
  }

  const userId = user ? user.id : agentDevice.userId;
  const sessionId = Number(req.params.id);
  const sessions = dataManager.getSessionsForUser(userId);
  const target = sessions.find((s) => Number(s.id) === sessionId);

  if (!target) {
    return res.status(404).json({ error: "Focus session not found." });
  }

  if (target.status !== "ACTIVE") {
    return res.json({
      message: "Focus session already ended.",
      session: target
    });
  }

  const updated = dataManager.updateSession(sessionId, {
    status: "STOPPED",
    endTime: new Date().toISOString()
  });

  return res.json({
    message: "Focus session stopped. Normal operation restored.",
    session: updated
  });
}

// GET /api/focus-sessions
function getFocusSessions(req, res) {
  dataManager.expireElapsedSessions();

  const user = getAuthenticatedUser(req);
  if (!user) {
    return res.status(401).json({ error: "Unauthorized" });
  }

  const sessions = dataManager.getSessionsForUser(user.id);
  return res.json({ sessions });
}

module.exports = {
  login,
  getPolicies,
  pairDevice,
  unpairDevice,
  getDeviceStatus,
  startFocusSession,
  stopFocusSession,
  getFocusSessions
};
