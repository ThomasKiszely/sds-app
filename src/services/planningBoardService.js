const scheduledTaskRepo = require('../data/scheduledTaskRepo');
const scheduledTaskService = require('./scheduledTaskService');
const fixedVisitRepo = require('../data/fixedVisitRepo');
const cleaningTaskRepo = require('../data/cleaningTaskRepo');
const {
    dayKeyOf, followsRule, applyRuleToFollowing, agreementDays, daysText, inWeekOrder,
} = require('../utils/fixedVisits');
const { daysLabels, daysShortLabels } = require('../utils/dayEnum');
const userRepo = require('../data/userRepo');
const systemSettingsRepo = require('../data/systemSettingsRepo');
const {
    buildBoard, suggestTime, suggestionsFor, conflictFor, warningsFor, endTimeFor, swapProblem, lowerFirst, listText,
} = require('../utils/planningBoard');
const { createKeyedLock } = require('../utils/keyedLock');
const { addDays, toIsoDate, planDays } = require('../utils/scheduleRules');
const { monthKeyOf, monthRange, hourLimitOf } = require('../utils/monthlyHours');
const { userError, ensureExists } = require('../utils/userError');
const { areaOfLocation } = require('../utils/areas');

const DUPLICATE_KEY = 11000;

// Ændringer i bemandingen på samme uge kører én ad gangen: hvert kald læser ugen, tjekker
// for dobbeltbooking og skriver, før det næste læser. Ellers kan to samtidige kald begge
// se en medarbejder som ledig og sætte vedkommende på to besøg på samme tid.
const weekLock = createKeyedLock();
const withWeekLock = (weekStart, run) => weekLock(toIsoDate(weekStart), run);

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

function toHoursTask(s) {
    return { date: s.date, expectedMinutes: s.expectedMinutes || 0, employeeIds: (s.employeeIds || []).map(String) };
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
    const weekEnd = addDays(weekStart, 6);
    const [users, scheduled, monthScheduled, settings] = await Promise.all([
        userRepo.findPlannableEmployees(),
        scheduledTaskRepo.findForBoard(weekStart, weekEnd),
        // Timegrænsen gælder hele måneden, så alle månedens besøg tæller med
        scheduledTaskRepo.findForHours(monthRange(monthKeyOf(weekStart)).from, monthRange(monthKeyOf(weekEnd)).to),
        systemSettingsRepo.getSettings(),
    ]);
    const customerIds = [...new Set(scheduled.map(s => String(s.customerId?._id ?? s.customerId)))];
    const [skillsByCleaningTask, knownEmployees] = await Promise.all([
        loadSkillsByCleaningTask(scheduled),
        scheduledTaskRepo.findKnownEmployeesByCustomer(customerIds),
    ]);
    return {
        employees: users.map(user => toEmployee(user, knownEmployees)),
        tasks: scheduled.map(s => toBoardTask(s, skillsByCleaningTask)),
        monthTasks: monthScheduled.map(toHoursTask),
        hourLimit: hourLimitOf(settings),
    };
}

async function getBoard(weekStart) {
    return buildBoard({ weekStart, ...await loadWeek(weekStart) });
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

function findEmployee(employees, employeeId, message) {
    const employee = employees.find(e => e.id === employeeId);
    ensureExists(employee, message);
    return employee;
}

// Medarbejderens andre besøg samme dag som task
function sameDayOf(tasks, employeeId, task) {
    return tasks.filter(t =>
        t.id !== task.id && t.employeeIds.includes(employeeId) && t.date.getTime() === task.date.getTime());
}

/**
 * Sætter en medarbejder på et besøg. Et besøg uden tidspunkt får et forslag
 * ud fra medarbejderens dag. Er medarbejderen optaget på samme tid, afvises det
 * med grunden: tavlen dobbeltbooker ikke. Over timegrænsen er tilladt, men giver en advarsel.
 * Returnerer { board, warnings } for medarbejderen på besøget.
 */
async function assignEmployee({ weekStart, taskId, employeeId }) {
    return withWeekLock(weekStart, async () => {
        const { employees, tasks } = await loadWeek(weekStart);
        const task = findTask(tasks, taskId);
        const employee = findEmployee(employees, employeeId, 'Medarbejderen findes ikke på tavlen.');

        const sameDay = sameDayOf(tasks, employeeId, task);
        const time = task.startTime ? null : suggestTime({ task, sameDay });

        const conflict = conflictFor({ ...task, ...time }, sameDay);
        if (conflict) throw userError(`${employee.fullName} kan ikke tage besøget: ${lowerFirst(conflict)}.`, 409);

        await scheduledTaskRepo.addEmployee(taskId, employeeId, time);

        const board = await getBoard(weekStart);
        return { board, warnings: warningsFor(board, taskId, employeeId) };
    });
}

async function removeEmployee({ weekStart, taskId, employeeId }) {
    return withWeekLock(weekStart, async () => {
        const { tasks } = await loadWeek(weekStart);
        findTask(tasks, taskId);
        await scheduledTaskRepo.removeEmployee(taskId, employeeId);
        return { board: await getBoard(weekStart), warnings: [] };
    });
}

// Hver advarsel én gang, også når den gælder hele besøget
function warningsForAll(board, taskId, employeeIds) {
    return [...new Set(employeeIds.flatMap(id => warningsFor(board, taskId, id)))];
}

// "Anna Holm og Bo Berg" ud fra id'er på tavlen
function namesOf(board, employeeIds) {
    return listText(employeeIds.map(id => board.staff.find(s => s.id === String(id))?.fullName).filter(Boolean));
}

/**
 * Udfører skrivningerne i rækkefølge. Fejler én, rulles den og de udførte tilbage i omvendt
 * rækkefølge, før fejlen kastes videre, så intet besøg står halvt ændret. Virker uden
 * replica set, hvor MongoDB ikke har transaktioner. Hvert undo må gerne køre, selvom
 * skrivningen aldrig nåede databasen: addEmployee og removeEmployee ændrer intet to gange.
 */
async function writeAll(steps) {
    const started = [];
    try {
        for (const step of steps) {
            started.push(step);
            await step.run();
        }
    } catch (error) {
        for (const step of started.reverse()) {
            try {
                await step.undo();
            } catch (undoError) {
                console.error('Kunne ikke rulle en ændring på planlægningstavlen tilbage:', undoError);
            }
        }
        throw error;
    }
}

// Afløserne sættes på først og specialisten fjernes sidst, så intet besøg står uden
// medarbejder, mens byttet skrives
function swapSteps(taskId, employeeId, moves) {
    const add = (id, who) => () => scheduledTaskRepo.addEmployee(id, who, null);
    const remove = (id, who) => () => scheduledTaskRepo.removeEmployee(id, who);
    return [
        ...moves.map(({ displaced, replacement }) =>
            ({ run: add(displaced.id, replacement.id), undo: remove(displaced.id, replacement.id) })),
        { run: add(taskId, employeeId), undo: remove(taskId, employeeId) },
        ...moves.map(({ displaced }) =>
            ({ run: remove(displaced.id, employeeId), undo: add(displaced.id, employeeId) })),
    ];
}

/**
 * Godkender en ombytning: employeeId flyttes fra de besøg, der ligger samtidig med taskId,
 * over på taskId, og hver afløser overtager det besøg, den står ud for.
 * reassignments: [{ taskId, employeeId }] for hvert besøg, medarbejderen forlader.
 * Forslaget tjekkes igen mod ugen, som den er nu, med de samme regler som tavlen bruger til
 * at foreslå det. Er det forældet, afvises det med 409, og intet skrives.
 */
async function swapEmployee({ weekStart, taskId, employeeId, reassignments }) {
    return withWeekLock(weekStart, async () => {
        const week = await loadWeek(weekStart);
        const { employees, tasks } = week;
        const target = findTask(tasks, taskId);
        const specialist = findEmployee(employees, employeeId, 'Medarbejderen findes ikke på tavlen.');
        if (!target.startTime) throw userError('Giv besøget et tidspunkt, før en medarbejder byttes over.');
        if (target.employeeIds.includes(employeeId)) {
            throw userError(`${specialist.fullName} står allerede på besøget.`, 409);
        }
        if (reassignments.length === 0) throw userError('Vælg hvem der overtager.');
        if (new Set(reassignments.map(r => r.taskId)).size !== reassignments.length) {
            throw userError('Hvert besøg kan kun få én afløser.');
        }

        const moves = reassignments.map(r => {
            if (r.taskId === taskId) throw userError('Besøget kan ikke bytte med sig selv.');
            const displaced = findTask(tasks, r.taskId);
            const replacement = findEmployee(employees, r.employeeId, 'Afløseren findes ikke på tavlen.');
            if (replacement.id === specialist.id) throw userError('Afløseren skal være en anden end den, der flyttes.');
            if (!displaced.employeeIds.includes(employeeId)) {
                throw userError(`${specialist.fullName} står ikke længere på ${displaced.customerName}.`, 409);
            }
            if (displaced.employeeIds.includes(replacement.id)) {
                throw userError(`${replacement.fullName} står allerede på ${displaced.customerName}.`, 409);
            }
            return { displaced, replacement };
        });

        const problem = swapProblem({ ...week, taskId, employeeId, reassignments });
        if (problem) throw userError(problem, 409);

        await writeAll(swapSteps(taskId, employeeId, moves));

        const board = await getBoard(weekStart);
        const warnings = [...new Set([
            ...warningsFor(board, taskId, employeeId),
            ...moves.flatMap(m => warningsFor(board, m.displaced.id, m.replacement.id)),
        ])];
        const from = listText(moves.map(m => m.displaced.customerName));
        const takeovers = listText(moves.map(m => `${m.replacement.fullName} overtager ${m.displaced.customerName}`));
        return {
            board,
            warnings,
            notice: `${specialist.fullName} er flyttet fra ${from} til ${target.customerName}. ${takeovers}.`,
        };
    });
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
 * med i besøgets aftale men ikke er valgt nu, stopper.
 */
async function reschedule({ weekStart, taskId, date, startTime, fixedDays = [] }) {
    const { tasks } = await loadWeek(weekStart);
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
    swapEmployee,
    reschedule,
    stopFixed,
    getVisitPanel,
};
