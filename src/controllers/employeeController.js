const userService = require('../services/userService');
const { userRoles } = require('../utils/userRoles');
const { areas, areaLabels } = require('../utils/areas');
const { todayUtc } = require('../utils/scheduleRules');
const { monthKeyOf, parseMonthKey, addMonths, monthName } = require('../utils/monthlyHours');
const { userError } = require('../utils/userError');

// Roller vist som kort i Opret-panelet (rækkefølge som i wireframen)
const roleChoices = [
    { value: userRoles.cleaner, title: 'Rengøring', text: 'Ser egne besøg og tjeklister' },
    { value: userRoles.seller, title: 'Salg', text: 'Laver tilbud ude hos kunden' },
    { value: userRoles.planner, title: 'Planner', text: 'Planlægger og opretter medarbejdere' },
    { value: userRoles.admin, title: 'Admin', text: 'Fuld adgang' },
];

function monthFrom(value) {
    if (value === undefined || value === '') return monthKeyOf(todayUtc());
    if (!parseMonthKey(value)) throw userError('Vælg en gyldig måned.');
    return value;
}

// -----------------------------------------------------
// Liste over medarbejdere (admin og planner ser alle)
async function listEmployees(req, res, next) {
    try {
        const month = monthFrom(req.query.month);
        const { employees, monthMinutes, hourLimit } = await userService.getEmployeeOverview(month);

        return res.render('employees/list', {
            employees,
            areaLabels,
            monthMinutes,
            hourLimit,
            month: {
                label: `${monthName(month)} ${month.slice(0, 4)}`,
                prev: addMonths(month, -1),
                next: addMonths(month, 1),
                isCurrent: month === monthKeyOf(todayUtc()),
            },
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
    showSkillsForm,
    updateSkills
};
