const express = require("express");
const router = express.Router();
const systemSettingsController = require("../controllers/systemSettingsController");
const skillController = require("../controllers/skillController");
const validateSkill = require("../middlewares/validateSkill");
const { validateObjectId } = require("../middlewares/validateObjectId");


router.get("/settings", systemSettingsController.showSettings);
router.post("/settings/inflation", systemSettingsController.updateInflation);
router.post("/settings/environmentalFee", systemSettingsController.updateEnvironmentalFee);
router.post("/settings/hourlyRate", systemSettingsController.updateHourlyRate);
router.post("/settings/monthlyHourLimit", systemSettingsController.updateMonthlyHourLimit);
// Kompetencer (admin er sat, hvor routeren monteres i app.js)
router.get("/skills", skillController.listSkills);
router.post("/skills", validateSkill, skillController.createSkill);
router.put("/skills/:id", validateObjectId("id"), validateSkill, skillController.updateSkill);
router.delete("/skills/:id", validateObjectId("id"), skillController.deleteSkill);


module.exports = router;
