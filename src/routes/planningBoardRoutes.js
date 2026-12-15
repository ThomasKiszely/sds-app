const express = require('express');
const router = express.Router();
const planningBoardController = require('../controllers/planningBoardController');

// Adgang (admin + planner) sættes, hvor routeren monteres i app.js

router.get('/', planningBoardController.showBoard);
router.post('/assign', planningBoardController.assignEmployee);
router.post('/unassign', planningBoardController.removeEmployee);
router.post('/swap', planningBoardController.swapEmployee);
router.post('/move', planningBoardController.reschedule);
router.post('/fixed/stop', planningBoardController.stopFixed);

module.exports = router;
