const express = require('express');
const router = express.Router();
const scheduledTaskController = require('../controllers/scheduledTaskController');
const { validatePeriod } = require('../middlewares/validatePeriod');
const { validateObjectId } = require('../middlewares/validateObjectId');

// Adgang (admin + planner) sættes, hvor routeren monsteres i app.js

router.get('/', validatePeriod({defaultToCurrentWeek: true}), scheduledTaskController.showPage);
router.post('/generate', validatePeriod(), scheduledTaskController.generate);
router.get('/:id', validateObjectId('id'), scheduledTaskController.showDetails);

module.exports = router;