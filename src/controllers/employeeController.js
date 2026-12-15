const userService = require('../services/userService');
const { userRoles } = require('../utils/userRoles');
const { areas, areaLabels, normalizeArea } = require('../utils/areas');
const { weekDays, weekDayLabels } = require('../utils/weekDays');
const { roleLabel } = require('../utils/viewHelpers');

// Roller vist som kort i Opret-panelet (rækkefølge som i wireframen)
const roleChoices = [
    { value: userRoles.cleaner, title: roleLabel(userRoles.cleaner), text: 'Ser egne besøg og tjeklister' },
    { value: userRoles.seller, title: roleLabel(userRoles.seller), text: 'Laver tilbud ude hos kunden' },
    { value: userRoles.sellerPlanner, title: roleLabel(userRoles.sellerPlanner), text: 'Laver tilbud og planlægger' },
    { value: userRoles.planner, title: roleLabel(userRoles.planner), text: 'Planlægger og opretter medarbejdere' },
    { value: userRoles.admin, title: roleLabel(userRoles.admin), text: 'Fuld adgang' },
];

// -----------------------------------------------------
// Liste over medarbejdere (admin og planner ser alle)
async function listEmployees(req, res, next) {
    try {
        const employees = await userService.getAllUsers();

        return res.render('employees/list', {
            employees,
            areaLabels,
            normalizeArea,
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
// Rediger-panel: arbejdstid, områder og kompetencer (HTMX → #overlay)
async function showEditForm(req, res, next) {
    try {
        const { employee, skills } = await userService.getEditForm(req.params.id, req.session.user.role);

        return res.render('employees/_editDrawer', {
            employee,
            skills,
            selectedAreas: [...new Set((employee.employment?.areas ?? []).map(normalizeArea))],
            areas: Object.values(areas),
            areaLabels,
            weekDays: Object.values(weekDays),
            weekDayLabels,
        });
    } catch (error) {
        next(error);
    }
}

// -----------------------------------------------------
// Gem kontrakttimer, arbejdstider, områder og kompetencer (HTMX → #content)
async function updateEmployment(req, res, next) {
    try {
        await userService.updateEmployment(
            req.params.id,
            req.body.employment || {},
            req.session.user.role,
            req.body.skills
        );

        res.set('HX-Trigger', JSON.stringify({ toast: 'Medarbejder opdateret.' }));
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
    updateEmployment
};
