const scheduledTaskRepo = require('../data/scheduledTaskRepo');
const scheduledTaskService = require('./scheduledTaskService');
const fixedVisitRepo = require('../data/fixedVisitRepo');
const { dayKeyOf, followsRule, applyRuleToFollowing } = require('../utils/fixedVisits');
const userRepo = require('../data/userRepo');
const {
    buildBoard, suggestTime, suggestionsFor, conflictFor, warningsFor, endTimeFor,
} = require('../utils/planningBoard');
const { addDays, toIsoDate } = require('../utils/scheduleRules');
const { userError, ensureExists } = require('../utils/userError');

const DUPLICATE_KEY = 11000;

const longDate = (date) => date.toLocaleDateString('da-DK', { weekday: 'long', day: 'numeric', month: 'long', timeZone: 'UTC' });

function toEmployee(user) {
    return { id: String(user._id), fullName: user.fullName, employment: user.employment };
}

function toBoardTask(s) {
    return {
        id: String(s._id),
        planId: String(s.planId),
        date: s.date,
        startTime: s.startTime || null,
        endTime: s.endTime || null,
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

// Når en uge åbnes: dan ugens besøg ud fra rengøringsplanerne, og vis så tavlen
async function openWeek(weekStart) {
    await scheduledTaskService.syncPeriod(weekStart, addDays(weekStart, 6));
    return getBoard(weekStart);
}

function findTask(tasks, taskId) {
    const task = tasks.find(t => t.id === taskId);
    ensureExists(task, 'Besøget findes ikke i den viste uge.');
    return task;
}

const lowerFirst = (text) => text.charAt(0).toLowerCase() + text.slice(1);

/**
 * Sætter en medarbejder på et besøg. Et besøg uden tidspunkt får et forslag
 * ud fra medarbejderens dag. Er medarbejderen optaget, har fri eller arbejder
 * på andre tider, afvises det med grunden: tavlen dobbeltbooker ikke.
 * Returnerer { board, warnings } for medarbejderen på besøget.
 */
async function assignEmployee({ weekStart, taskId, employeeId }) {
    const { employees, tasks } = await loadWeek(weekStart);
    const task = findTask(tasks, taskId);
    const employee = employees.find(e => e.id === employeeId);
    ensureExists(employee, 'Medarbejderen findes ikke på tavlen.');

    const sameDay = tasks.filter(t =>
        t.id !== taskId && t.employeeIds.includes(employeeId) && t.date.getTime() === task.date.getTime());
    const time = task.startTime ? null : suggestTime({ employee, task, sameDay });

    const planned = { ...task, ...time, employeeIds: [...task.employeeIds, employeeId] };
    const conflict = conflictFor(employee, planned, sameDay);
    if (conflict) throw userError(`${employee.fullName} kan ikke tage besøget: ${lowerFirst(conflict)}.`, 409);

    await scheduledTaskRepo.addEmployee(taskId, employeeId, time);

    const board = await getBoard(weekStart);
    return { board, warnings: warningsFor(board, taskId, employeeId) };
}

async function removeEmployee({ weekStart, taskId, employeeId }) {
    const { tasks } = await loadWeek(weekStart);
    findTask(tasks, taskId);
    await scheduledTaskRepo.removeEmployee(taskId, employeeId);
    return { board: await getBoard(weekStart), warnings: [] };
}

const weekDayOf = (date) => longDate(date).split(' ')[0];

// "Anna Holm og Bo Berg" ud fra id'er på tavlen
function namesOf(board, employeeIds) {
    const names = employeeIds.map(id => board.staff.find(s => s.id === String(id))?.fullName).filter(Boolean);
    return names.length > 1 ? `${names.slice(0, -1).join(', ')} og ${names[names.length - 1]}` : (names[0] ?? '');
}

/**
 * Lægger besøget på en dato og et starttidspunkt. Sluttiden følger af besøgets opgaver.
 * fixed: gør tidspunkt og medarbejdere til en fast aftale for planens besøg på den ugedag.
 * De senere besøg, der ikke er lavet om enkeltvis, følger med.
 */
async function reschedule({ weekStart, taskId, date, startTime, fixed = false }) {
    const { tasks } = await loadWeek(weekStart);
    const task = findTask(tasks, taskId);
    if (fixed && date.getTime() !== task.date.getTime()) {
        throw userError('Flyt besøget og gør tidspunktet fast i to trin: en fast aftale gælder ugedagen, besøget ligger på.');
    }

    try {
        await scheduledTaskRepo.reschedule(taskId, { date, startTime, endTime: endTimeFor(task, startTime) });
    } catch (error) {
        if (error?.code === DUPLICATE_KEY) {
            throw userError('Rengøringsplanen har allerede et besøg den dag.', 409);
        }
        throw error;
    }

    const notices = [];
    const stillShown = date >= weekStart && date <= addDays(weekStart, 6);
    if (!stillShown) notices.push(`Besøget er flyttet til ${longDate(date)}.`);

    if (fixed) {
        const day = dayKeyOf(date);
        const oldRule = await fixedVisitRepo.findOne(task.planId, day);
        const newRule = { startTime, employeeIds: task.employeeIds };
        await fixedVisitRepo.save(task.planId, day, newRule);
        const following = await scheduledTaskRepo.findFollowing(task.planId, date);
        const { updated } = await scheduledTaskRepo.applyChanges({ updates: applyRuleToFollowing(following, oldRule, newRule) });

        const board = await getBoard(weekStart);
        const who = namesOf(board, task.employeeIds);
        notices.push(`Fast hver ${weekDayOf(date)} kl. ${startTime}${who ? ` med ${who}` : ''}.`
            + (updated > 0 ? ` ${updated} senere besøg følger nu aftalen.` : ''));
        return { board, warnings: task.employeeIds.flatMap(id => warningsFor(board, taskId, id)), notice: notices.join(' ') };
    }

    const board = await getBoard(weekStart);
    return {
        board,
        warnings: task.employeeIds.flatMap(id => warningsFor(board, taskId, id)),
        notice: notices.join(' ') || null,
    };
}

/**
 * Stopper den faste aftale for besøgets ugedag. Senere besøg, der stod præcis som aftalen,
 * bliver ryddet igen, så de ikke ligner en aftale, der ikke længere findes. Besøget selv beholdes.
 */
async function stopFixed({ weekStart, taskId }) {
    const { tasks } = await loadWeek(weekStart);
    const task = findTask(tasks, taskId);
    const day = dayKeyOf(task.date);
    const rule = await fixedVisitRepo.findOne(task.planId, day);
    if (!rule) return { board: await getBoard(weekStart), warnings: [], notice: 'Besøget har ingen fast aftale.' };

    await fixedVisitRepo.remove(task.planId, day);
    const following = await scheduledTaskRepo.findFollowing(task.planId, task.date);
    const { updated } = await scheduledTaskRepo.applyChanges({ updates: applyRuleToFollowing(following, rule, null) });

    return {
        board: await getBoard(weekStart),
        warnings: [],
        notice: `Den faste aftale for ${weekDayOf(task.date)}e er stoppet.`
            + (updated > 0 ? ` ${updated} senere besøg mangler nu tid og medarbejder.` : ''),
    };
}

/**
 * Det åbne besøg i panelet: kortet fra tavlen, adresse og opgavelinjer, og forslag til medarbejdere.
 * null, hvis besøget ikke (længere) er i den viste uge.
 */
async function getVisitPanel(board, taskId) {
    const card = board.days.flatMap(d => d.visits).find(v => v.id === taskId);
    if (!card) return null;
    const details = await scheduledTaskRepo.findByIdWithDetails(taskId);
    if (!details) return null;

    const planId = details.planId?._id ?? details.planId;
    const rule = await fixedVisitRepo.findOne(planId, dayKeyOf(details.date));

    return {
        ...card,
        // Den faste aftale for ugedagen, og om dette besøg følger den
        fixed: rule && {
            startTime: rule.startTime,
            employeeNames: namesOf(board, rule.employeeIds),
            followedHere: followsRule({ startTime: card.startTime, employeeIds: card.employees.map(e => e.id) }, rule),
        },
        address: details.locationId?.address ?? '',
        planName: details.planId?.name ?? '',
        lines: (details.tasks ?? []).map(t => ({ name: t.name ?? '', roomName: t.roomName ?? '', minutes: t.minutes ?? 0 })),
        weekDayLong: longDate(details.date).split(' ')[0],
        dateLong: longDate(details.date),
        isoDate: toIsoDate(details.date),
        suggestions: suggestionsFor(board, taskId),
    };
}

module.exports = {
    getBoard,
    openWeek,
    assignEmployee,
    removeEmployee,
    reschedule,
    stopFixed,
    getVisitPanel,
};
