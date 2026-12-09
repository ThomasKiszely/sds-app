const express = require('express');
const router = express.Router();
const employeeController = require('../controllers/employeeController');
const { validateSkillIds } = require('../middlewares/validateSkillIds');
const { validateCreateUser } = require('../middlewares/validateCreateUser');
const { validateEmployment } = require('../middlewares/validateEmployment');
const { validateUserId } = require('../middlewares/validateUserId');
const { normalizeEmployeeCreate } = require('../middlewares/normalizeEmployeeCreate');
// Adgang (admin + planner) sættes, hvor routeren monteres i app.js.
// Hvilke roller man må oprette, afgøres i userService.canManage.

router.get('/', employeeController.listEmployees);
router.get('/create', employeeController.showCreateForm);
router.post('/',
    normalizeEmployeeCreate,
    validateCreateUser,
    validateEmployment,
    employeeController.createEmployee
);
router.get('/:id/edit', validateUserId, employeeController.showEditForm);
router.patch('/:id/employment',
    validateUserId,
    validateEmployment,
    employeeController.updateEmployment
);

router.get('/:id/skills', validateUserId, employeeController.showSkillsForm);
router.patch('/:id/skills',
    validateUserId,
    validateSkillIds,
    employeeController.updateSkills
);


module.exports = router;
