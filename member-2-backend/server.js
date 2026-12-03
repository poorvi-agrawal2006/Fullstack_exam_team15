const path = require("path");
const express = require("express");
const apiRoutes = require("./routes/apiRoutes");
const dataManager = require("../member-3-data-management/dataManager");

const app = express();
const PORT = Number(process.env.PORT) || 3000;

// Seed default demo user and storage files on startup
dataManager.ensureSeedData();

app.use(express.json());

// Basic CORS headers so dashboard or desktop companion can connect cleanly
app.use((req, res, next) => {
  res.header("Access-Control-Allow-Origin", "*");
  res.header("Access-Control-Allow-Methods", "GET, POST, OPTIONS");
  res.header("Access-Control-Allow-Headers", "Content-Type, Authorization, X-Pairing-Token");
  if (req.method === "OPTIONS") {
    return res.sendStatus(204);
  }
  return next();
});

// REST API routes
app.use("/api", apiRoutes);

// Serve Member 1 Frontend Dashboard statically
const frontendDir = path.join(__dirname, "..", "member-1-dashboard");
app.use(express.static(frontendDir));

app.get("/health", (req, res) => {
  res.json({ status: "ok", timestamp: new Date().toISOString() });
});

// Periodically expire focus sessions whose duration has elapsed
setInterval(() => {
  dataManager.expireElapsedSessions();
}, 2000);

app.listen(PORT, () => {
  console.log(`Focus Mode Dashboard server running at http://localhost:${PORT}`);
});
