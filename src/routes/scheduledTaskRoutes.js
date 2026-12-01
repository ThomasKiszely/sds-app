const express = require('express');
const router = express.Router();
const scheduledTaskController = require('../controllers/scheduledTaskController');
const { validatePeriod } = require('../middlewares/validatePeriod');

// Adgang (admin + planner) sættes, hvor routeren monsteres i app.js

router.get('/', validatePeriod({defaultToCurrentWeek: true}), scheduledTaskController.showPage);
router.post('/generate', validatePeriod(), scheduledTaskController.generate);

module.exports = router;