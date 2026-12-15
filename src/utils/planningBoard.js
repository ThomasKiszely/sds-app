// Planlægningstavlen: ugens dage som kolonner på en tidsakse. Medarbejdere trækkes
// ind på besøgene; et besøg flyttes ved at trække kortet eller rette det i panelet.
// Alt her er rene funktioner, så timer, køretid og advarsler kan testes uden database.

const { weekDayLabels } = require('./weekDays');
const { addDays, toIsoDate } = require('./scheduleRules');
const { monthKeyOf, monthName } = require('./monthlyHours');
const { areaLabels, normalizeArea } = require('./areas');

const DAYS_IN_WEEK = 7;
const DEFAULT_DAY_START = '07:00';
const LAST_MINUTE_OF_DAY = 23 * 60 + 59;

// Køretid er et estimat, indtil der er en rute-API: et fast antal minutter,
// hver gang medarbejderen skifter adresse i løbet af dagen.
const TRAVEL_MINUTES_BETWEEN_LOCATIONS = 20;

// Et besøg fylder mindst så meget på tavlen, også når planen mangler forventet tid
const MIN_VISIT_MINUTES = 30;

// Tidsaksen viser mindst 06–20 og udvides, hvis et besøg ligger uden for
const AXIS_FROM_HOUR = 6;
const AXIS_TO_HOUR = 20;

// Date.getUTCDay() (0 = søndag) -> nøgle i weekDays
const weekDayKeys = ['sun', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat'];

// ------------ Klokkeslæt ------------

function toMinutes(time) {
    const [h, m] = time.split(':').map(Number);
    return h * 60 + m;
}

function toTime(minutes) {
    const clamped = Math.min(Math.max(Math.round(minutes), 0), LAST_MINUTE_OF_DAY);
    return `${String(Math.floor(clamped / 60)).padStart(2, '0')}:${String(clamped % 60).padStart(2, '0')}`;
}

// ------------ Besøg ------------

// Besøget varer summen af dagens opgaver (forventet tid), uanset hvor mange der er på.
// Hver medarbejder får hele tiden på sine timer.
function visitMinutes(task) {
    return Math.max(task.expectedMinutes || 0, MIN_VISIT_MINUTES);
}

// Besøgets tidsrum i minutter efter midnat, eller null uden starttid.
// Sluttiden følger altid af starttid og varighed.
function windowOf(task) {
    if (!task.startTime) return null;
    const start = toMinutes(task.startTime);
    return { start, end: start + visitMinutes(task) };
}

// Sluttid "HH:MM" for et besøg, der starter på startTime
function endTimeFor(task, startTime) {
    return toTime(toMinutes(startTime) + visitMinutes(task));
}

// ------------ Timer ------------

// Hver medarbejder på et besøg får hele besøgets tid
function minutesByEmployee(tasks) {
    const minutes = new Map();
    for (const task of tasks) {
        for (const id of task.employeeIds) {
            minutes.set(id, (minutes.get(id) ?? 0) + visitMinutes(task));
        }
    }
    return minutes;
}

const hoursText = (minutes) => (minutes / 60).toLocaleString('da-DK', { maximumFractionDigits: 1 });

// ------------ Konflikter ------------

function overlapWarnings(task, sameDay) {
    const window = windowOf(task);
    if (!window) return [];
    return sameDay
        .filter(other => {
            const w = windowOf(other);
            return w && w.start < window.end && window.start < w.end;
        })
        .map(other => `Overlapper med ${other.customerName}`);
}

// Tavlen dobbeltbooker ikke. Timer over grænsen er kun en advarsel, ikke en konflikt.
function conflictFor(task, sameDay) {
    return overlapWarnings(task, sameDay)[0] ?? null;
}

function startsAfter(employee, date) {
    const startDate = employee.employment?.startDate;
    return Boolean(startDate) && toIsoDate(new Date(startDate)) > toIsoDate(date);
}

function notStartedWarning(employee) {
    return `Starter først ${toIsoDate(new Date(employee.employment.startDate))}`;
}

// ------------ Område og kompetencer ------------

function isOutsideArea(employee, visit) {
    return Boolean(visit.area) && !(employee.employment?.areas ?? []).map(normalizeArea).includes(visit.area);
}

function outsideAreaWarning(visit) {
    return `Uden for område (${areaLabels[visit.area]})`;
}

function hasSkill(employee, skill) {
    return (employee.skillIds ?? []).includes(skill.id);
}

// Det er nok, at én af de tildelte har kompetencen
function missingSkillsOf(visit, assigned) {
    return (visit.requiredSkills ?? []).filter(skill => !assigned.some(e => hasSkill(e, skill)));
}

function skillNames(skills) {
    return skills.map(s => s.name).join(', ');
}

function missingSkillWarning(skills) {
    return `Mangler kompetence: ${skillNames(skills)}`;
}

function travelMinutesForDay(tasks) {
    const ordered = [...tasks].sort((a, b) => (a.startTime || '').localeCompare(b.startTime || ''));
    let travel = 0;
    for (let i = 1; i < ordered.length; i++) {
        if (ordered[i].locationId !== ordered[i - 1].locationId) travel += TRAVEL_MINUTES_BETWEEN_LOCATIONS;
    }
    return travel;
}

// ------------ Forslag til tidspunkt ------------

// Efter medarbejderens sidste besøg den dag plus køretid
function suggestTime({ task, sameDay }) {
    let start = toMinutes(DEFAULT_DAY_START);

    for (const other of sameDay) {
        const w = windowOf(other);
        if (!w) continue;
        const travel = other.locationId === task.locationId ? 0 : TRAVEL_MINUTES_BETWEEN_LOCATIONS;
        start = Math.max(start, w.end + travel);
    }
    return { startTime: toTime(start), endTime: toTime(start + visitMinutes(task)) };
}

// ------------ Tidsakse ------------

// Besøg, der overlapper hinanden, deler kolonnen side om side.
// Sætter lane (0..) og lanes (antal baner i gruppen) på hvert besøg med tidspunkt.
function layoutDay(cards) {
    const timed = cards.filter(c => c.startTime)
        .sort((a, b) => toMinutes(a.startTime) - toMinutes(b.startTime) || toMinutes(b.endTime) - toMinutes(a.endTime));
    let group = [];
    let laneEnds = [];
    let groupEnd = -1;

    const closeGroup = () => {
        group.forEach(c => { c.lanes = laneEnds.length; });
        group = [];
        laneEnds = [];
    };
    for (const card of timed) {
        const start = toMinutes(card.startTime);
        const end = toMinutes(card.endTime);
        if (start >= groupEnd) closeGroup();
        let lane = laneEnds.findIndex(laneEnd => laneEnd <= start);
        if (lane === -1) lane = laneEnds.length;
        laneEnds[lane] = end;
        card.lane = lane;
        group.push(card);
        groupEnd = Math.max(groupEnd, end);
    }
    closeGroup();
    return cards;
}

function axisFor(cards) {
    const timed = cards.filter(c => c.startTime);
    return {
        fromHour: Math.min(AXIS_FROM_HOUR, ...timed.map(c => Math.floor(toMinutes(c.startTime) / 60))),
        toHour: Math.max(AXIS_TO_HOUR, ...timed.map(c => Math.ceil(toMinutes(c.endTime) / 60))),
    };
}

// ------------ Tavlen ------------

/**
 * @param weekStart  Mandag (midnat UTC)
 * @param employees  [{ id, fullName, employment, skillIds: [string], knownCustomerIds: [string] }]
 * @param tasks      Ugens besøg: [{ id, date, startTime, endTime, expectedMinutes, employeeIds: [string], locationId,
 *                   customerId, customerName, locationName, area, requiredSkills: [{ id, name }] }]
 * @param monthTasks Alle besøg i de måneder, ugen rører: [{ date, expectedMinutes, employeeIds: [string] }]
 * @param hourLimit  Timer pr. måned, før en medarbejder vises med rødt
 */
function buildBoard({ weekStart, employees, tasks, monthTasks, hourLimit }) {
    const dates = Array.from({ length: DAYS_IN_WEEK }, (_, i) => addDays(weekStart, i));
    const byId = new Map(employees.map(e => [e.id, e]));

    // Medarbejdere, der ikke står på tavlen (fx deaktiverede), tæller ikke som tildelt
    const visits = tasks.map(t => ({ ...t, employeeIds: t.employeeIds.filter(id => byId.has(id)) }));

    const sameDayFor = (employeeId, task) => visits.filter(v =>
        v.id !== task.id && v.employeeIds.includes(employeeId) && v.date.getTime() === task.date.getTime());

    const limitMinutes = hourLimit * 60;
    const monthKeys = [...new Set(dates.map(monthKeyOf))];
    const minutesByMonth = new Map(monthKeys.map(key =>
        [key, minutesByEmployee(monthTasks.filter(t => monthKeyOf(t.date) === key))]));
    const minutesInMonth = (employeeId, key) => minutesByMonth.get(key).get(employeeId) ?? 0;
    const overLimitText = (key) => `Over ${hourLimit} t i ${monthName(key)}`;

    const staff = employees.map(employee => {
        const own = visits.filter(v => v.employeeIds.includes(employee.id));
        const months = monthKeys.map(key => {
            const minutes = minutesInMonth(employee.id, key);
            return { key, label: monthName(key), minutes, isOver: minutes > limitMinutes };
        });
        return {
            id: employee.id,
            fullName: employee.fullName,
            weekMinutes: own.reduce((sum, v) => sum + visitMinutes(v), 0),
            months,
            travelMinutes: dates.reduce((sum, date) =>
                sum + travelMinutesForDay(own.filter(v => v.date.getTime() === date.getTime())), 0),
            warnings: months.filter(m => m.isOver).map(m => overLimitText(m.key)),
        };
    });

    function warningsOnVisit(employee, visit) {
        const key = monthKeyOf(visit.date);
        return [
            ...overlapWarnings(visit, sameDayFor(employee.id, visit)),
            ...(minutesInMonth(employee.id, key) > limitMinutes ? [overLimitText(key)] : []),
            ...(isOutsideArea(employee, visit) ? [outsideAreaWarning(visit)] : []),
        ];
    }

    function hourWarningFor(employee, visit) {
        const key = monthKeyOf(visit.date);
        const after = minutesInMonth(employee.id, key) + visitMinutes(visit);
        if (after <= limitMinutes) return null;
        return `${employee.fullName} kommer op på ${hoursText(after)} t i ${monthName(key)}. Grænsen er ${hourLimit} t`;
    }

    // Uden tidspunkt får besøget samme forslag til tidspunkt som assignEmployee, så tavlen og godkendelsen er enige
    function conflictIfAdded(employee, visit) {
        const sameDay = sameDayFor(employee.id, visit);
        const time = visit.startTime ? null : suggestTime({ task: visit, sameDay });
        return conflictFor({ ...visit, ...time }, sameDay);
    }

    function problemsIfAdded(employee, visit, missingSkills, conflict, hourWarning) {
        const lackingSkills = missingSkills.filter(skill => !hasSkill(employee, skill));
        return [
            ...(startsAfter(employee, visit.date) ? [notStartedWarning(employee)] : []),
            ...(conflict ? [conflict] : []),
            ...(hourWarning ? [hourWarning] : []),
            ...(isOutsideArea(employee, visit) ? [outsideAreaWarning(visit)] : []),
            ...(lackingSkills.length > 0 ? [missingSkillWarning(lackingSkills)] : []),
        ];
    }

    function reasonToSuggest(visit, knowsCustomer, missingSkills) {
        return [
            'Ledig',
            visit.area && areaLabels[visit.area],
            knowsCustomer && 'kender kunden',
            missingSkills.length > 0 && `har ${skillNames(missingSkills)}`,
        ].filter(Boolean).join(', ');
    }

    function choiceFor(employee, visit, missingSkills) {
        const month = minutesInMonth(employee.id, monthKeyOf(visit.date));
        const conflict = conflictIfAdded(employee, visit);
        const hourWarning = hourWarningFor(employee, visit);
        const problems = problemsIfAdded(employee, visit, missingSkills, conflict, hourWarning);
        const knowsCustomer = (employee.knownCustomerIds ?? []).includes(visit.customerId);
        const eligible = problems.length === 0;
        return {
            id: employee.id,
            fullName: employee.fullName,
            monthMinutes: month,
            monthLabel: monthName(monthKeyOf(visit.date)),
            isOver: month > limitMinutes,
            hourWarning,
            knowsCustomer,
            conflict,
            startsLater: startsAfter(employee, visit.date),
            eligible,
            reason: eligible ? reasonToSuggest(visit, knowsCustomer, missingSkills) : problems.join(' · '),
            matchedSkills: eligible ? missingSkills.map(s => s.name) : [],
        };
    }

    function toCard(visit) {
        const window = windowOf(visit);
        const assigned = visit.employeeIds.map(id => byId.get(id));
        const missingSkills = missingSkillsOf(visit, assigned);
        const employeesOnVisit = assigned.map(employee => ({
            id: employee.id,
            fullName: employee.fullName,
            warnings: warningsOnVisit(employee, visit),
        }));
        const warnings = assigned.length > 0 && missingSkills.length > 0 ? [missingSkillWarning(missingSkills)] : [];

        const choices = employees
            .filter(e => !visit.employeeIds.includes(e.id))
            .map(e => choiceFor(e, visit, missingSkills))
            .sort(byBestMatch);
        const conflicts = Object.fromEntries(choices.filter(c => c.conflict).map(c => [c.id, c.conflict]));
        const hourWarnings = Object.fromEntries(choices.filter(c => c.hourWarning).map(c => [c.id, c.hourWarning]));

        let status = 'ok';
        if (employeesOnVisit.length === 0) status = 'unstaffed';
        else if (warnings.length > 0 || employeesOnVisit.some(e => e.warnings.length > 0)) status = 'warn';

        const card = {
            id: visit.id,
            date: toIsoDate(visit.date),
            customerName: visit.customerName,
            locationName: visit.locationName,
            areaLabel: visit.area ? areaLabels[visit.area] : null,
            requiredSkills: visit.requiredSkills ?? [],
            missingSkills,
            warnings,
            needsStaff: assigned.length === 0 || missingSkills.length > 0,
            startTime: window ? toTime(window.start) : null,
            endTime: window ? toTime(window.end) : null,
            expectedMinutes: visit.expectedMinutes || 0,
            status,
            employees: employeesOnVisit,
            conflicts,
            hourWarnings,
            availableEmployeeIds: choices
                .filter(c => !c.conflict && !c.hourWarning && !c.startsLater)
                .map(c => c.id),
            choices,
        };
        card.suggestedName = proposalOf(card)?.fullName ?? null;
        return card;
    }

    const days = dates.map(date => {
        const cards = visits
            .filter(v => v.date.getTime() === date.getTime())
            .map(toCard)
            .sort((a, b) => (a.startTime || '99').localeCompare(b.startTime || '99')
                || a.customerName.localeCompare(b.customerName, 'da'));
        return {
            date: toIsoDate(date),
            label: `${weekDayLabels[weekDayKeys[date.getUTCDay()]]} ${date.getUTCDate()}/${date.getUTCMonth() + 1}`,
            weekDay: weekDayLabels[weekDayKeys[date.getUTCDay()]],
            dayOfMonth: date.getUTCDate(),
            visits: layoutDay(cards),
        };
    });

    return {
        weekStart: toIsoDate(weekStart),
        hourLimit,
        axis: axisFor(days.flatMap(d => d.visits)),
        days,
        staff,
        unassignedCount: visits.filter(v => v.employeeIds.length === 0).length,
    };
}

function cardOf(board, taskId) {
    return board.days.flatMap(d => d.visits).find(v => v.id === taskId) ?? null;
}

function warningsFor(board, taskId, employeeId) {
    const card = cardOf(board, taskId);
    const onVisit = card?.employees.find(e => e.id === employeeId);
    return [...(onVisit ? onVisit.warnings : []), ...(card ? card.warnings : [])];
}

// ------------ Forslag til medarbejder ------------

// Ledige først. Blandt dem: kender kunden, så færrest timer i måneden, så navn.
// Optagede står nederst, så planlæggeren kan se, hvorfor de ikke kan.
function byBestMatch(a, b) {
    return Number(b.eligible) - Number(a.eligible)
        || Number(Boolean(a.conflict)) - Number(Boolean(b.conflict))
        || Number(b.knowsCustomer) - Number(a.knowsCustomer)
        || a.monthMinutes - b.monthMinutes
        || a.fullName.localeCompare(b.fullName, 'da');
}

function eligibleChoices(card, rejectedIds = []) {
    return card.choices.filter(c => c.eligible && !rejectedIds.includes(c.id));
}

// Kun når besøget mangler bemanding eller kompetence
function proposalOf(card, rejectedIds = []) {
    return card.needsStaff ? eligibleChoices(card, rejectedIds)[0] ?? null : null;
}

function noProposalText(card) {
    if (eligibleChoices(card).length > 0) return 'Du har afvist alle forslag.';
    const where = card.areaLabel ? ` i ${card.areaLabel}` : '';
    const withSkills = card.missingSkills.length > 0 ? ` med ${skillNames(card.missingSkills)}` : '';
    return `Ingen ledig medarbejder${where}${withSkills}.`;
}

/**
 * rejectedIds er dem, planlæggeren har afvist; så vises den næstbedste.
 * Intet gemmes, før planlæggeren godkender.
 */
function suggestionsFor(board, taskId, rejectedIds = []) {
    const card = cardOf(board, taskId);
    if (!card) return null;
    const rejected = rejectedIds.filter(id => card.choices.some(c => c.id === id));
    const proposal = proposalOf(card, rejected);
    return {
        proposal,
        otherCount: proposal ? eligibleChoices(card, rejected).length - 1 : 0,
        noProposalText: card.needsStaff && !proposal ? noProposalText(card) : null,
        rejectedIds: rejected,
        // "Vælg selv": alle andre, også fra andre områder, uden kompetencen og over timegrænsen
        choices: card.choices.filter(c => c !== proposal),
    };
}

module.exports = {
    TRAVEL_MINUTES_BETWEEN_LOCATIONS,
    MIN_VISIT_MINUTES,
    buildBoard,
    suggestTime,
    suggestionsFor,
    conflictFor,
    layoutDay,
    warningsFor,
    toMinutes,
    toTime,
    visitMinutes,
    endTimeFor,
    minutesByEmployee,
};
