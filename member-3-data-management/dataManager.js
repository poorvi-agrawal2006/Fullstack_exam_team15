const fs = require("fs");
const path = require("path");
const crypto = require("crypto");

const User = require("./models/User");
const DevicePairing = require("./models/DevicePairing");
const FocusPolicy = require("./models/FocusPolicy");
const FocusSession = require("./models/FocusSession");

const STORAGE_DIR = path.join(__dirname, "storage");
const FILES = {
  users: path.join(STORAGE_DIR, "users.json"),
  devices: path.join(STORAGE_DIR, "devices.json"),
  policies: path.join(STORAGE_DIR, "policies.json"),
  sessions: path.join(STORAGE_DIR, "sessions.json")
};

function ensureStorageDir() {
  if (!fs.existsSync(STORAGE_DIR)) {
    fs.mkdirSync(STORAGE_DIR, { recursive: true });
  }
}

function readJson(filePath, fallback = []) {
  ensureStorageDir();
  if (!fs.existsSync(filePath)) {
    fs.writeFileSync(filePath, JSON.stringify(fallback, null, 2), "utf8");
    return fallback;
  }
  const raw = fs.readFileSync(filePath, "utf8").trim();
  if (!raw) return fallback;
  return JSON.parse(raw);
}

function writeJson(filePath, data) {
  ensureStorageDir();
  fs.writeFileSync(filePath, JSON.stringify(data, null, 2), "utf8");
}

function hashPassword(password) {
  const salt = crypto.randomBytes(16).toString("hex");
  const hash = crypto.scryptSync(password, salt, 64).toString("hex");
  return `${salt}:${hash}`;
}

function verifyPassword(password, storedHash) {
  const [salt, key] = String(storedHash || "").split(":");
  if (!salt || !key) return false;
  const derived = crypto.scryptSync(password, salt, 64);
  const keyBuf = Buffer.from(key, "hex");
  if (derived.length !== keyBuf.length) return false;
  return crypto.timingSafeEqual(derived, keyBuf);
}

function ensureSeedData() {
  const users = readJson(FILES.users, []);
  if (users.length === 0) {
    const demoUser = new User({
      id: 1,
      username: "demo",
      email: "demo@focusmode.local",
      password: hashPassword("demo1234")
    });
    writeJson(FILES.users, [demoUser]);
  }
  readJson(FILES.devices, []);
  readJson(FILES.policies, []);
  readJson(FILES.sessions, []);
}

function nextId(items) {
  if (!items || items.length === 0) return 1;
  return Math.max(...items.map((item) => Number(item.id) || 0)) + 1;
}

// Users
function findUserByUsername(username) {
  ensureSeedData();
  const users = readJson(FILES.users, []);
  return users.find((u) => u.username === username) || null;
}

function findUserById(id) {
  ensureSeedData();
  const users = readJson(FILES.users, []);
  return users.find((u) => Number(u.id) === Number(id)) || null;
}

// Devices
function getDevices() {
  return readJson(FILES.devices, []);
}

function saveDevices(devices) {
  writeJson(FILES.devices, devices);
}

function getLatestDeviceForUser(userId) {
  const devices = getDevices().filter((d) => Number(d.userId) === Number(userId));
  return devices.length > 0 ? devices[devices.length - 1] : null;
}

function findDeviceByToken(pairingToken) {
  const devices = getDevices();
  return devices.find((d) => d.pairingToken === pairingToken) || null;
}

function upsertDevicePairing(deviceData) {
  const devices = getDevices();
  const idx = devices.findIndex((d) => Number(d.userId) === Number(deviceData.userId));
  const record = new DevicePairing({
    id: idx >= 0 ? devices[idx].id : nextId(devices),
    ...deviceData
  });
  if (idx >= 0) {
    devices[idx] = record;
  } else {
    devices.push(record);
  }
  saveDevices(devices);
  return record;
}

function updateDeviceByToken(pairingToken, updates) {
  const devices = getDevices();
  const idx = devices.findIndex((d) => d.pairingToken === pairingToken);
  if (idx === -1) return null;
  devices[idx] = { ...devices[idx], ...updates };
  saveDevices(devices);
  return devices[idx];
}

// Policies
function getPolicies() {
  return readJson(FILES.policies, []).map((p) => new FocusPolicy(p));
}

// Sessions
function getSessions() {
  return readJson(FILES.sessions, []);
}

function saveSessions(sessions) {
  writeJson(FILES.sessions, sessions);
}

function getSessionsForUser(userId) {
  return getSessions()
    .filter((s) => Number(s.userId) === Number(userId))
    .sort((a, b) => new Date(b.startTime) - new Date(a.startTime));
}

function getActiveSessionForUser(userId) {
  return (
    getSessions().find(
      (s) => Number(s.userId) === Number(userId) && s.status === "ACTIVE"
    ) || null
  );
}

function createSession(sessionData) {
  const sessions = getSessions();
  const session = new FocusSession({
    id: nextId(sessions),
    ...sessionData
  });
  sessions.push(session);
  saveSessions(sessions);
  return session;
}

function updateSession(id, updates) {
  const sessions = getSessions();
  const idx = sessions.findIndex((s) => Number(s.id) === Number(id));
  if (idx === -1) return null;
  sessions[idx] = { ...sessions[idx], ...updates };
  saveSessions(sessions);
  return sessions[idx];
}

function expireElapsedSessions() {
  const sessions = getSessions();
  const now = Date.now();
  let changed = false;

  for (let i = 0; i < sessions.length; i += 1) {
    const s = sessions[i];
    if (s.status === "ACTIVE" && new Date(s.expiresAt).getTime() <= now) {
      sessions[i] = {
        ...s,
        status: "EXPIRED",
        endTime: s.expiresAt
      };
      changed = true;
    }
  }

  if (changed) {
    saveSessions(sessions);
  }
  return changed;
}

module.exports = {
  hashPassword,
  verifyPassword,
  ensureSeedData,
  findUserByUsername,
  findUserById,
  getLatestDeviceForUser,
  findDeviceByToken,
  upsertDevicePairing,
  updateDeviceByToken,
  getPolicies,
  getSessionsForUser,
  getActiveSessionForUser,
  createSession,
  updateSession,
  expireElapsedSessions
};
