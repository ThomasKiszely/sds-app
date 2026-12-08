const scheduledTaskRepo = require('../data/scheduledTaskRepo');
const scheduledTaskService = require('./scheduledTaskService');
const fixedVisitRepo = require('../data/fixedVisitRepo');
const cleaningTaskRepo = require('../data/cleaningTaskRepo');
const {
    DAY_KEYS, dayKeyOf, followsRule, applyRuleToFollowing, agreementDays, daysText, inWeekOrder,
} = require('../utils/fixedVisits');
const { daysLabels, daysShortLabels } = require('../utils/dayEnum');
const userRepo = require('../data/userRepo');
const {
    buildBoard, suggestTime, suggestionsFor, conflictFor, warningsFor, endTimeFor,
} = require('../utils/planningBoard');
const { addDays, toIsoDate, planDays } = require('../utils/scheduleRules');
const { userError, ensureExists } = require('../utils/userError');
const { areaOfLocation } = require('../utils/areas');

const DUPLICATE_KEY = 11000;

const longDate = (date) => date.toLocaleDateString('da-DK', { weekday: 'long', day: 'numeric', month: 'long', timeZone: 'UTC' });

function toEmployee(user, knownEmployees) {
    const id = String(user._id);
    return {
        id,
        fullName: user.fullName,
        employment: user.employment,
        skillIds: (user.skills ?? []).map(String),
        knownCustomerIds: knownEmployees
            .filter(known => known.employeeIds.map(String).includes(id))
            .map(known => String(known.customerId)),
    };
}

// Kompetencerne fra skabelonerne bag besøgets opgavelinjer, hver kun én gang
function requiredSkillsOf(s, skillsByCleaningTask) {
    const skills = new Map();
    for (const line of s.tasks ?? []) {
        for (const skill of skillsByCleaningTask.get(String(line.cleaningTaskId)) ?? []) {
            skills.set(String(skill._id), { id: String(skill._id), name: skill.name });
        }
    }
    return [...skills.values()];
}

function toBoardTask(s, skillsByCleaningTask) {
    return {
        id: String(s._id),
        planId: String(s.planId),
        date: s.date,
        startTime: s.startTime || null,
        endTime: s.endTime || null,
        expectedMinutes: s.expectedMinutes || 0,
        employeeIds: (s.employeeIds || []).map(String),
        locationId: String(s.locationId?._id ?? s.locationId),
        customerId: String(s.customerId?._id ?? s.customerId),
        customerName: s.customerId?.customerName ?? 'Ukendt kunde',
        locationName: s.locationId?.name ?? '',
        area: areaOfLocation(s.locationId),
        requiredSkills: requiredSkillsOf(s, skillsByCleaningTask),
    };
}

// Kompetencer pr. opgavelinje (CleaningTask-id). Slås op hver gang, så ændringer
// på en opgaveskabelon gælder både nye og eksisterende besøg.
async function loadSkillsByCleaningTask(scheduled) {
    const ids = scheduled.flatMap(s => (s.tasks ?? []).map(t => t.cleaningTaskId)).filter(Boolean);
    if (ids.length === 0) return new Map();
    const lines = await cleaningTaskRepo.findWithTemplateSkills(ids);
    return new Map(lines.map(line => [String(line._id), line.templateId?.skills ?? []]));
}

async function loadWeek(weekStart) {
    const [users, scheduled] = await Promise.all([
        userRepo.findPlannableEmployees(),
        scheduledTaskRepo.findForBoard(weekStart, addDays(weekStart, 6)),
    ]);
    const customerIds = [...new Set(scheduled.map(s => String(s.customerId?._id ?? s.customerId)))];
    const [skillsByCleaningTask, knownEmployees] = await Promise.all([
        loadSkillsByCleaningTask(scheduled),
        scheduledTaskRepo.findKnownEmployeesByCustomer(customerIds),
    ]);
    return {
        employees: users.map(user => toEmployee(user, knownEmployees)),
        tasks: scheduled.map(s => toBoardTask(s, skillsByCleaningTask)),
    };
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

// Hver advarsel én gang, også når den gælder hele besøget
function warningsForAll(board, taskId, employeeIds) {
    return [...new Set(employeeIds.flatMap(id => warningsFor(board, taskId, id)))];
}

// "Anna Holm og Bo Berg" ud fra id'er på tavlen
function namesOf(board, employeeIds) {
    const names = employeeIds.map(id => board.staff.find(s => s.id === String(id))?.fullName).filter(Boolean);
    return names.length > 1 ? `${names.slice(0, -1).join(', ')} og ${names[names.length - 1]}` : (names[0] ?? '');
}

// Første dato på ugedagen day fra og med from
function nextDateOf(from, day) {
    return addDays(from, (DAY_KEYS.indexOf(day) - from.getUTCDay() + 7) % 7);
}

/**
 * Hvorfor medarbejderne ikke kan tage besøget på de valgte ugedage, fx
 * "Anna Holm arbejder ikke fredag". Tjekker arbejdsdage og arbejdstid, ikke andre besøg:
 * de skifter fra uge til uge. Varigheden er planens besøg den dag i den viste uge.
 */
function agreementProblems({ task, days, startTime, employees, weekTasks }) {
    const problems = [];
    for (const day of inWeekOrder(days)) {
        const sameDay = weekTasks.find(t => t.planId === task.planId && dayKeyOf(t.date) === day) ?? task;
        const sample = { ...sameDay, date: nextDateOf(task.date, day), startTime };
        for (const employeeId of task.employeeIds) {
            const employee = employees.find(e => e.id === employeeId);
            const conflict = employee && conflictFor(employee, sample, []);
            if (!conflict) continue;
            const dayName = daysLabels[day].toLowerCase();
            problems.push(conflict.startsWith('Arbejder ikke')
                ? `${employee.fullName} arbejder ikke ${dayName}`
                : `${employee.fullName} kan ikke ${dayName}: ${lowerFirst(conflict)}`);
        }
    }
    return problems;
}

// Gør aftalen gældende for de senere besøg på dagen (newRule) eller rydder dem (null)
async function applyToDay(task, day, oldRule, newRule) {
    const following = await scheduledTaskRepo.findFollowing(task.planId, task.date, day);
    const { updated } = await scheduledTaskRepo.applyChanges({ updates: applyRuleToFollowing(following, oldRule, newRule) });
    return updated;
}

/**
 * Lægger besøget på en dato og et starttidspunkt. Sluttiden følger af besøgets opgaver.
 * fixedDays: ugedage (dayEnum), hvor tidspunkt og medarbejdere bliver en fast aftale for planen.
 * De senere besøg på dagene følger med, undtagen dem, der er lavet om enkeltvis. Dage, der var
 * med i besøgets aftale men ikke er valgt nu, stopper. Kan en medarbejder ikke en af dagene,
 * gemmes intet, og planlæggeren får grunden.
 */
async function reschedule({ weekStart, taskId, date, startTime, fixedDays = [] }) {
    const { employees, tasks } = await loadWeek(weekStart);
    const task = findTask(tasks, taskId);
    const fixed = fixedDays.length > 0;
    let planRules = [];

    if (fixed) {
        if (date.getTime() !== task.date.getTime()) {
            throw userError('Flyt besøget og gør tidspunktet fast i to trin: en fast aftale gælder ugedagene, besøget ligger på.');
        }
        const offered = planDays(await cleaningTaskRepo.findActiveByPlanIds([task.planId]));
        const missing = fixedDays.filter(day => !offered.includes(day));
        if (missing.length > 0) {
            throw userError(`Planen har ikke besøg ${daysText(missing)}.`);
        }
        const problems = agreementProblems({ task, days: fixedDays, startTime, employees, weekTasks: tasks });
        if (problems.length > 0) {
            throw userError(`Den faste aftale er ikke gemt. ${problems.join('. ')}. Fjern dagen eller medarbejderen, og gem igen.`, 409);
        }
        planRules = await fixedVisitRepo.findByPlanIds([task.planId]);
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

    if (!fixed) {
        const board = await getBoard(weekStart);
        return {
            board,
            warnings: warningsForAll(board, taskId, task.employeeIds),
            notice: notices.join(' ') || null,
        };
    }

    const ruleOn = (day) => planRules.find(r => r.day === day) ?? null;
    const newRule = { startTime, employeeIds: task.employeeIds };
    const dropped = agreementDays(planRules, ruleOn(dayKeyOf(task.date))).filter(day => !fixedDays.includes(day));

    let updated = 0;
    for (const day of inWeekOrder(fixedDays)) {
        await fixedVisitRepo.save(task.planId, day, newRule);
        updated += await applyToDay(task, day, ruleOn(day), newRule);
    }
    for (const day of dropped) {
        await fixedVisitRepo.remove(task.planId, day);
        await applyToDay(task, day, ruleOn(day), null);
    }

    const board = await getBoard(weekStart);
    const who = namesOf(board, task.employeeIds);
    notices.push(`Fast ${daysText(fixedDays)} kl. ${startTime}${who ? ` med ${who}` : ''}.`
        + (updated > 0 ? ` ${updated} senere besøg følger nu aftalen.` : '')
        + (dropped.length > 0 ? ` Aftalen gælder ikke længere ${daysText(dropped)}.` : ''));
    return { board, warnings: warningsForAll(board, taskId, task.employeeIds), notice: notices.join(' ') };
}

/**
 * Stopper den faste aftale, besøget hører under, på alle dens ugedage. Senere besøg, der stod
 * præcis som aftalen, bliver ryddet igen, så de ikke ligner en aftale, der ikke længere findes.
 * Besøget selv beholdes.
 */
async function stopFixed({ weekStart, taskId }) {
    const { tasks } = await loadWeek(weekStart);
    const task = findTask(tasks, taskId);
    const planRules = await fixedVisitRepo.findByPlanIds([task.planId]);
    const rule = planRules.find(r => r.day === dayKeyOf(task.date));
    if (!rule) return { board: await getBoard(weekStart), warnings: [], notice: 'Besøget har ingen fast aftale.' };

    const days = agreementDays(planRules, rule);
    let cleared = 0;
    for (const day of days) {
        await fixedVisitRepo.remove(task.planId, day);
        cleared += await applyToDay(task, day, rule, null);
    }

    return {
        board: await getBoard(weekStart),
        warnings: [],
        notice: `Den faste aftale ${daysText(days)} er stoppet.`
            + (cleared > 0 ? ` ${cleared} senere besøg mangler nu tid og medarbejder.` : ''),
    };
}

/**
 * Det åbne besøg i panelet: kortet fra tavlen, adresse og opgavelinjer, og forslag til medarbejdere.
 * rejectedIds: forslag, planlæggeren har afvist, så det næstbedste vises.
 * null, hvis besøget ikke (længere) er i den viste uge.
 */
async function getVisitPanel(board, taskId, rejectedIds = []) {
    const card = board.days.flatMap(d => d.visits).find(v => v.id === taskId);
    if (!card) return null;
    const details = await scheduledTaskRepo.findByIdWithDetails(taskId);
    if (!details) return null;

    const planId = details.planId?._id ?? details.planId;
    const day = dayKeyOf(details.date);
    const [planRules, planTasks] = await Promise.all([
        fixedVisitRepo.findByPlanIds([planId]),
        cleaningTaskRepo.findActiveByPlanIds([planId]),
    ]);
    const rule = planRules.find(r => r.day === day) ?? null;
    const ruleDays = agreementDays(planRules, rule);
    const offered = planDays(planTasks);
    // Valgt på forhånd: aftalens dage, eller kun besøgets egen dag
    const chosen = ruleDays.length > 0 ? ruleDays : [day];

    return {
        ...card,
        // Den faste aftale for ugedagen, og om dette besøg følger den
        fixed: rule && {
            daysText: daysText(ruleDays),
            startTime: rule.startTime,
            employeeNames: namesOf(board, rule.employeeIds),
            followedHere: followsRule({ startTime: card.startTime, employeeIds: card.employees.map(e => e.id) }, rule),
        },
        address: details.locationId?.address ?? '',
        planName: details.planId?.name ?? '',
        lines: (details.tasks ?? []).map(t => ({ name: t.name ?? '', roomName: t.roomName ?? '', minutes: t.minutes ?? 0 })),
        weekDayLong: longDate(details.date).split(' ')[0],
        // Ugedagene en fast aftale kan gælde: kun dem, planen har besøg på
        fixedDayOptions: Object.keys(daysShortLabels).map(key => ({
            key,
            short: daysShortLabels[key],
            label: daysLabels[key],
            offered: offered.includes(key),
            checked: chosen.includes(key) && offered.includes(key),
        })),
        dateLong: longDate(details.date),
        isoDate: toIsoDate(details.date),
        ...suggestionsFor(board, taskId, rejectedIds),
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
