const express = require("express");
const controller = require("../controllers/focusController");

const router = express.Router();

router.post("/auth/login", controller.login);
router.get("/policies", controller.getPolicies);

router.post("/devices/pair", controller.pairDevice);
router.post("/devices/unpair", controller.unpairDevice);
router.get("/devices/status", controller.getDeviceStatus);

router.post("/focus-sessions", controller.startFocusSession);
router.post("/focus-sessions/:id/stop", controller.stopFocusSession);
router.get("/focus-sessions", controller.getFocusSessions);

module.exports = router;
