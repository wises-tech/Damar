const express = require("express");
const response = require("../../../utils/response");
const systemController = require("../../../controllers/systemController");

const router = express.Router();
const { chatValidation } = require("../../../validators/chatValidator");
const validate = require("../../../middleware/validate");

const sessionController = require("../../../controllers/sessionController");
const { rejectLegacyActionMiddleware } = require("../../../manager/legacyBoundary");
const { tokenGuard } = require("../../../core/auth/tokenCompare");

// Penjaga token untuk seluruh permukaan API v1 non-Console/non-Companion.
// `/console` dijaga di src/app.js (peran superadmin) dan `/companion`
// memakai deviceAuth sendiri, jadi guard dipasang per rute agar tidak
// menimpa identitas keduanya.
const apiGuard = tokenGuard({ surface: "api" });

// Canonical authenticated control/API contract. The future Web Dashboard,
// CLI, and Companion are clients; this route is not a desktop UI dependency.
router.use("/console", require("./console"));

// Device tertaut (companion) — pakai tools/skill Damar dari device lain.
router.use("/companion", require("./companion"));

router.get("/debug/messages", apiGuard, sessionController.debug);

router.get("/sessions", apiGuard, sessionController.getAll);

router.get(
  "/sessions/:sessionId",
  apiGuard,
  sessionController.getMessages
);

router.delete(
  "/sessions/:sessionId",
  apiGuard,
  sessionController.delete
);

router.post(
  "/chat",
  apiGuard,
  chatValidation,
  validate,
  rejectLegacyActionMiddleware("legacy agent chat")
);

router.get("/", apiGuard, (req, res) => {
  response.success(res, "Damar API v1");
});

router.get("/version", apiGuard, systemController.version);

module.exports = router;
