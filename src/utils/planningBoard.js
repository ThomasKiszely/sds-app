// Planlægningstavlen: ugens dage som kolonner på en tidsakse. Medarbejdere trækkes
// ind på besøgene; et besøg flyttes ved at trække kortet eller rette det i panelet.
// Alt her er rene funktioner, så timer, køretid og advarsler kan testes uden database.

const { weekDayLabels } = require('./weekDays');
const { addDays, toIsoDate } = require('./scheduleRules');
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

// ------------ Medarbejder ------------

function workDayOf(employee, date) {
    const key = weekDayKeys[date.getUTCDay()];
    return (employee.employment?.workHours || []).find(w => w.day === key) || null;
}

function hasWorkHours(employee) {
    return (employee.employment?.workHours || []).length > 0;
}

function contractMinutesOf(employee) {
    return employee.employment?.hoursPerWeek ? employee.employment.hoursPerWeek * 60 : null;
}

function weekDayName(date) {
    return weekDayLabels[weekDayKeys[date.getUTCDay()]].toLowerCase();
}

function startsAfter(employee, date) {
    const startDate = employee.employment?.startDate;
    return Boolean(startDate) && toIsoDate(new Date(startDate)) > toIsoDate(date);
}

function notStartedWarning(employee) {
    return `Starter først ${toIsoDate(new Date(employee.employment.startDate))}`;
}

// Advarsler for én medarbejder på ét besøg. sameDay er medarbejderens øvrige besøg den dag.
function visitWarnings(employee, task, sameDay) {
    if (!hasWorkHours(employee)) return ['Ingen arbejdstider registreret'];

    const workDay = workDayOf(employee, task.date);
    if (!workDay) return [`Arbejder ikke ${weekDayName(task.date)}`];

    const window = windowOf(task);
    if (!window) return [];

    const warnings = [];
    if (window.start < toMinutes(workDay.from) || window.end > toMinutes(workDay.to)) {
        warnings.push(`Uden for arbejdstid ${workDay.from}–${workDay.to}`);
    }
    for (const other of sameDay) {
        const w = windowOf(other);
        if (w && w.start < window.end && window.start < w.end) {
            warnings.push(`Overlapper med ${other.customerName}`);
        }
    }
    return warnings;
}

// Grunden til, at medarbejderen ikke kan sættes på besøget, eller null.
// Uden registrerede arbejdstider kan det ikke vurderes, så det er ikke en konflikt.
function conflictFor(employee, task, sameDay) {
    if (!hasWorkHours(employee)) return null;
    return visitWarnings(employee, task, sameDay)[0] ?? null;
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

// Kompetencer besøget kræver, som ingen af de tildelte har. Det er nok, at én har dem.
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

// Når et besøg uden tidspunkt får sin første medarbejder: efter medarbejderens sidste
// besøg den dag plus køretid, tidligst når arbejdsdagen starter.
function suggestTime({ employee, task, sameDay }) {
    const workDay = workDayOf(employee, task.date);
    let start = toMinutes(workDay ? workDay.from : DEFAULT_DAY_START);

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
 * @param weekStart Mandag (midnat UTC)
 * @param employees [{ id, fullName, employment, skillIds: [string], knownCustomerIds: [string] }]
 * @param tasks     [{ id, date, startTime, endTime, expectedMinutes, employeeIds: [string], locationId, customerId,
 *                     customerName, locationName, area, requiredSkills: [{ id, name }] }]
 */
function buildBoard({ weekStart, employees, tasks }) {
    const dates = Array.from({ length: DAYS_IN_WEEK }, (_, i) => addDays(weekStart, i));
    const byId = new Map(employees.map(e => [e.id, e]));

    // Medarbejdere, der ikke står på tavlen (fx deaktiverede), tæller ikke som tildelt
    const visits = tasks.map(t => ({ ...t, employeeIds: t.employeeIds.filter(id => byId.has(id)) }));

    const sameDayFor = (employeeId, task) => visits.filter(v =>
        v.id !== task.id && v.employeeIds.includes(employeeId) && v.date.getTime() === task.date.getTime());

    const staff = employees.map(employee => {
        const own = visits.filter(v => v.employeeIds.includes(employee.id));
        const plannedMinutes = own.reduce((sum, v) => sum + visitMinutes(v), 0);
        const contractMinutes = contractMinutesOf(employee);
        return {
            id: employee.id,
            fullName: employee.fullName,
            plannedMinutes,
            contractMinutes,
            travelMinutes: dates.reduce((sum, date) =>
                sum + travelMinutesForDay(own.filter(v => v.date.getTime() === date.getTime())), 0),
            worksOn: dates.map(date => Boolean(workDayOf(employee, date))),
            warnings: contractMinutes !== null && plannedMinutes > contractMinutes ? ['Flere timer end kontrakten'] : [],
        };
    });
    const staffById = new Map(staff.map(s => [s.id, s]));

    function wouldExceedContract(employee, visit) {
        const { contractMinutes, plannedMinutes } = staffById.get(employee.id);
        return contractMinutes !== null && plannedMinutes + visitMinutes(visit) > contractMinutes;
    }

    // Besøget, som det ville se ud med medarbejderen på. Uden tidspunkt får det samme
    // forslag til tidspunkt, som assignEmployee giver, så tavlen og godkendelsen er enige.
    function withEmployeeAdded(employee, visit) {
        const withEmployee = { ...visit, employeeIds: [...visit.employeeIds, employee.id] };
        const sameDay = sameDayFor(employee.id, withEmployee);
        const time = visit.startTime ? null : suggestTime({ employee, task: visit, sameDay });
        return { planned: { ...withEmployee, ...time }, sameDay };
    }

    function timeWarningsIfAdded(employee, visit) {
        const { planned, sameDay } = withEmployeeAdded(employee, visit);
        return visitWarnings(employee, planned, sameDay);
    }

    // Ledig til besøget: ansat på dagen og ingen advarsler om tid og timer, hvis medarbejderen blev sat på
    function isAvailable(employee, visit) {
        return !startsAfter(employee, visit.date)
            && timeWarningsIfAdded(employee, visit).length === 0
            && !wouldExceedContract(employee, visit);
    }

    // Alt, der taler imod at sætte medarbejderen på. Uden problemer kan medarbejderen foreslås.
    function problemsIfAdded(employee, visit, missingSkills) {
        const lackingSkills = missingSkills.filter(skill => !hasSkill(employee, skill));
        return [
            ...(startsAfter(employee, visit.date) ? [notStartedWarning(employee)] : []),
            ...timeWarningsIfAdded(employee, visit),
            ...(wouldExceedContract(employee, visit) ? ['Flere timer end kontrakten'] : []),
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

    // Medarbejdere, der kan sættes på besøget, bedste match først
    function choicesFor(visit, missingSkills, conflicts) {
        return employees
            .filter(e => !visit.employeeIds.includes(e.id))
            .map(employee => {
                const problems = problemsIfAdded(employee, visit, missingSkills);
                const knowsCustomer = (employee.knownCustomerIds ?? []).includes(visit.customerId);
                const workDay = workDayOf(employee, visit.date);
                const eligible = problems.length === 0;
                return {
                    id: employee.id,
                    fullName: employee.fullName,
                    freeMinutes: freeMinutesOf(staffById.get(employee.id)),
                    knowsCustomer,
                    conflict: conflicts[employee.id] ?? null,
                    eligible,
                    reason: eligible ? reasonToSuggest(visit, knowsCustomer, missingSkills) : problems.join(' · '),
                    workWindow: workDay ? `${workDay.from}–${workDay.to}` : null,
                    matchedSkills: eligible ? missingSkills.map(s => s.name) : [],
                };
            })
            .sort(byBestMatch);
    }

    function toCard(visit) {
        const window = windowOf(visit);
        const assigned = visit.employeeIds.map(id => byId.get(id));
        const missingSkills = missingSkillsOf(visit, assigned);
        const employeesOnVisit = assigned.map(employee => ({
            id: employee.id,
            fullName: employee.fullName,
            warnings: [
                ...visitWarnings(employee, visit, sameDayFor(employee.id, visit)),
                ...(isOutsideArea(employee, visit) ? [outsideAreaWarning(visit)] : []),
            ],
        }));
        const warnings = assigned.length > 0 && missingSkills.length > 0 ? [missingSkillWarning(missingSkills)] : [];
        const conflicts = {};
        for (const e of employees) {
            if (visit.employeeIds.includes(e.id)) continue;
            const { planned, sameDay } = withEmployeeAdded(e, visit);
            const conflict = conflictFor(e, planned, sameDay);
            if (conflict) conflicts[e.id] = conflict;
        }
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
            // Hvorfor en medarbejder ikke kan sættes på (vises, mens der trækkes)
            conflicts,
            availableEmployeeIds: employees
                .filter(e => !visit.employeeIds.includes(e.id) && isAvailable(e, visit))
                .map(e => e.id),
            choices: choicesFor(visit, missingSkills, conflicts),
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
        axis: axisFor(days.flatMap(d => d.visits)),
        days,
        staff,
        unassignedCount: visits.filter(v => v.employeeIds.length === 0).length,
    };
}

function cardOf(board, taskId) {
    return board.days.flatMap(d => d.visits).find(v => v.id === taskId) ?? null;
}

// Advarsler til planlæggeren om én medarbejder på ét besøg
function warningsFor(board, taskId, employeeId) {
    const card = cardOf(board, taskId);
    const onVisit = card?.employees.find(e => e.id === employeeId);
    const member = board.staff.find(s => s.id === employeeId);
    return [...(onVisit ? onVisit.warnings : []), ...(card ? card.warnings : []), ...(member ? member.warnings : [])];
}

// ------------ Forslag til medarbejder ------------

// Ledige først. Blandt dem: kender kunden, så mest ledig tid i ugen, så navn.
// Optagede står nederst, så planlæggeren kan se, hvorfor de ikke kan.
function byBestMatch(a, b) {
    return Number(b.eligible) - Number(a.eligible)
        || Number(Boolean(a.conflict)) - Number(Boolean(b.conflict))
        || Number(b.knowsCustomer) - Number(a.knowsCustomer)
        || (b.freeMinutes ?? -1) - (a.freeMinutes ?? -1)
        || a.fullName.localeCompare(b.fullName, 'da');
}

function freeMinutesOf(member) {
    return member.contractMinutes === null ? null : Math.max(member.contractMinutes - member.plannedMinutes, 0);
}

function eligibleChoices(card, rejectedIds = []) {
    return card.choices.filter(c => c.eligible && !rejectedIds.includes(c.id));
}

// Den medarbejder, systemet foreslår. Kun når besøget mangler bemanding eller kompetence.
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
 * Forslag til panelet. rejectedIds er dem, planlæggeren har afvist; så vises den næstbedste.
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
        // "Vælg selv": alle andre, også fra andre områder og uden kompetencen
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
};
