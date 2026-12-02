const express = require('express');
const router = express.Router();
const planningBoardController = require('../controllers/planningBoardController');

// Adgang (admin + planner) sættes, hvor routeren monteres i app.js

router.get('/', planningBoardController.showBoard);
router.post('/move', planningBoardController.moveTask);

module.exports = router;
