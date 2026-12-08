const userService = require('../services/userService');
const { userRoles } = require('../utils/userRoles');
const { areas, areaLabels } = require('../utils/areas');
const { weekDays, weekDayLabels } = require('../utils/weekDays');

// Roller vist som kort i Opret-panelet (rækkefølge som i wireframen)
const roleChoices = [
    { value: userRoles.cleaner, title: 'Rengøring', text: 'Ser egne besøg og tjeklister' },
    { value: userRoles.seller, title: 'Salg', text: 'Laver tilbud ude hos kunden' },
    { value: userRoles.planner, title: 'Planner', text: 'Planlægger og opretter medarbejdere' },
    { value: userRoles.admin, title: 'Admin', text: 'Fuld adgang' },
];

// -----------------------------------------------------
// Liste over medarbejdere (admin og planner ser alle)
async function listEmployees(req, res, next) {
    try {
        const employees = await userService.getAllUsers();

        return res.render('employees/list', {
            employees,
            areaLabels,
            weekDayLabels,
        });
    } catch (error) {
        next(error);
    }
}

// -----------------------------------------------------
// Opret-panel (HTMX → #overlay)
function showCreateForm(req, res) {
    const actorRole = req.session.user.role;

    return res.render('employees/_createDrawer', {
        roles: roleChoices.filter(r => userService.canManage(actorRole, r.value)),
        areas: Object.values(areas),
        areaLabels,
        weekDays: Object.values(weekDays),
        weekDayLabels,
        isAdmin: actorRole === userRoles.admin,
    });
}

// -----------------------------------------------------
// Opret medarbejder (HTMX → #content)
async function createEmployee(req, res, next) {
    try {
        const { userName, fullName, role, phoneNumber, email, employment } = req.body;

        const result = await userService.createUser(
            { userName, fullName, role, phoneNumber, email, employment },
            req.session.user.role
        );

        return res.render('employees/created', {
            tempPassword: result.tempPassword,
            employee: result.user,
        });
    } catch (error) {
        next(error);
    }
}

// -----------------------------------------------------
// Rediger arbejdstid-panel (HTMX → #overlay)
async function showEditForm(req, res, next) {
    try {
        const employee = await userService.getEmployeeForEdit(req.params.id, req.session.user.role);

        return res.render('employees/_editDrawer', {
            employee,
            weekDays: Object.values(weekDays),
            weekDayLabels,
        });
    } catch (error) {
        next(error);
    }
}

// -----------------------------------------------------
// Gem kontrakttimer og arbejdstider (HTMX → #content)
async function updateEmployment(req, res, next) {
    try {
        await userService.updateEmployment(
            req.params.id,
            req.body.employment || {},
            req.session.user.role
        );

        res.set('HX-Trigger', JSON.stringify({ toast: 'Arbejdstid gemt.' }));
        return listEmployees(req, res, next);
    } catch (error) {
        next(error);
    }
}

// -----------------------------------------------------
// Kompetencer-panel (HTMX → #overlay)
async function showSkillsForm(req, res, next) {
    try {
        const { employee, skills } = await userService.getSkillsForm(req.params.id, req.session.user.role);

        return res.render('employees/_skillsDrawer', { employee, skills });
    } catch (error) {
        next(error);
    }
}

// -----------------------------------------------------
// Gem kompetencer (HTMX → #content)
async function updateSkills(req, res, next) {
    try {
        await userService.setSkills(req.params.id, req.body.skills, req.session.user.role);

        res.set('HX-Trigger', JSON.stringify({ toast: 'Kompetencer gemt.' }));
        return listEmployees(req, res, next);
    } catch (error) {
        next(error);
    }
}


module.exports = {
    listEmployees,
    showCreateForm,
    createEmployee,
    showEditForm,
    updateEmployment,
    showSkillsForm,
    updateSkills
};
