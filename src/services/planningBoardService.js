const scheduledTaskRepo = require('../data/scheduledTaskRepo');
const userRepo = require('../data/userRepo');
const { buildBoard, nextStartTime, warningsFor } = require('../utils/planningBoard');
const { addDays } = require('../utils/scheduleRules');
const { userError, ensureExists } = require('../utils/userError');

const DUPLICATE_KEY = 11000;

function toEmployee(user) {
    return { id: String(user._id), fullName: user.fullName, employment: user.employment };
}

function toBoardTask(s) {
    return {
        id: String(s._id),
        date: s.date,
        startTime: s.startTime || null,
        expectedMinutes: s.expectedMinutes || 0,
        employeeIds: (s.employeeIds || []).map(String),
        locationId: String(s.locationId?._id ?? s.locationId),
        customerName: s.customerId?.customerName ?? 'Ukendt kunde',
        locationName: s.locationId?.name ?? '',
    };
}

async function loadWeek(weekStart) {
    const [users, scheduled] = await Promise.all([
        userRepo.findPlannableEmployees(),
        scheduledTaskRepo.findForBoard(weekStart, addDays(weekStart, 6)),
    ]);
    return { employees: users.map(toEmployee), tasks: scheduled.map(toBoardTask) };
}

async function getBoard(weekStart) {
    const { employees, tasks } = await loadWeek(weekStart);
    return buildBoard({ weekStart, employees, tasks });
}

/**
 * Flytter en opgave på tavlen og regner tavlen om.
 * employeeId null = tilbage til "ikke besat". fromEmployeeId null = kommer fra listen.
 * Returnerer { board, warnings } — advarslerne gælder opgaven hos den nye medarbejder.
 */
async function moveTask({ weekStart, taskId, employeeId, fromEmployeeId, date }) {
    if (date < weekStart || date > addDays(weekStart, 6)) {
        throw userError('Opgaven kan kun flyttes inden for den viste uge.');
    }

    const { employees, tasks } = await loadWeek(weekStart);
    const task = tasks.find(t => t.id === taskId);
    ensureExists(task, 'Opgaven findes ikke i den viste uge.');

    const employee = employeeId ? employees.find(e => e.id === employeeId) : null;
    if (employeeId) ensureExists(employee, 'Medarbejderen findes ikke på tavlen.');

    const employeeIds = task.employeeIds.filter(id => id !== fromEmployeeId && id !== employeeId);
    if (employeeId) employeeIds.push(employeeId);

    let startTime = null;
    if (employee) {
        const sameDay = tasks.filter(t => t.id !== taskId && t.employeeIds.includes(employeeId) && t.date.getTime() === date.getTime());
        startTime = nextStartTime({ employee, date, tasks: sameDay, locationId: task.locationId });
    } else if (employeeIds.length > 0) {
        startTime = task.startTime;
    }

    try {
        await scheduledTaskRepo.updatePlacement(taskId, { date, employeeIds, startTime });
    } catch (error) {
        if (error?.code === DUPLICATE_KEY) {
            throw userError('Rengøringsplanen har allerede et besøg den dag.', 409);
        }
        throw error;
    }

    const board = await getBoard(weekStart);
    return { board, warnings: employeeId ? warningsFor(board, taskId, employeeId) : [] };
}

module.exports = {
    getBoard,
    moveTask,
};
