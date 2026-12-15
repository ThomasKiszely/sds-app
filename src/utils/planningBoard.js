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

// Ombytning: højst så mange besøg at flytte fra i ét forslag, højst så mange kombinationer
// af afløsere pr. kompetent medarbejder, og et loft over søgningen, så selv en tavle med
// mange dobbeltbookinger ikke kan få den til at hænge.
const MAX_SWAP_MOVES = 20;
const MAX_SWAP_ALTERNATIVES = 5;
const MAX_SWAP_SEARCH_STEPS = 1000;

// Date.getUTCDay() (0 = søndag) -> nøgle i weekDays
const weekDayKeys = ['sun', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat'];

const lowerFirst = (text) => text.charAt(0).toLowerCase() + text.slice(1);

// "A", "A og B", "A, B og C"
function listText(items) {
    return items.length > 1 ? `${items.slice(0, -1).join(', ')} og ${items[items.length - 1]}` : (items[0] ?? '');
}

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

const sumMinutes = (list) => list.reduce((sum, v) => sum + visitMinutes(v), 0);

const hoursText = (minutes) => (minutes / 60).toLocaleString('da-DK', { maximumFractionDigits: 1 });

// ------------ Konflikter ------------

// To besøg med tidspunkt, der ligger (delvis) samtidig
function overlaps(a, b) {
    const wa = windowOf(a);
    const wb = windowOf(b);
    return Boolean(wa && wb) && wa.start < wb.end && wb.start < wa.end;
}

function overlapWarnings(task, sameDay) {
    return sameDay
        .filter(other => overlaps(task, other))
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

// ------------ Regler for bemanding ------------

function reasonToSuggest(visit, knowsCustomer, missingSkills) {
    return [
        'Ledig',
        visit.area && areaLabels[visit.area],
        knowsCustomer && 'kender kunden',
        missingSkills.length > 0 && `har ${skillNames(missingSkills)}`,
    ].filter(Boolean).join(', ');
}

function swapReason(visit, knowsCustomer, missingSkills, displacedVisits) {
    const why = [
        `Har ${skillNames(missingSkills)}`,
        visit.area && areaLabels[visit.area],
        knowsCustomer && 'kender kunden',
    ].filter(Boolean).join(', ');
    const busy = displacedVisits.map(v => `${v.customerName} ${toTime(windowOf(v).start)}–${toTime(windowOf(v).end)}`);
    return `${why}, men står på ${busy.join(' og ')}`;
}

// Et forslag afvises med en nøgle. Et almindeligt forslag: medarbejderens id. En ombytning:
// medarbejderen og hvert par besøg.afløser, sorteret, så samme kombination altid giver samme nøgle:
// "<medarbejder>-<besøg>.<afløser>-<besøg>.<afløser>"
function swapRejectionKey(employeeId, pairs) {
    return [employeeId, ...pairs.map(([taskId, replacementId]) => `${taskId}.${replacementId}`).sort()].join('-');
}

// Alle id'er i en afvisningsnøgle, eller null, hvis nøglen ikke har formen
function idsInRejectionKey(key) {
    const [employeeId, ...pairs] = key.split('-');
    if (pairs.length > MAX_SWAP_MOVES) return null;
    const pairIds = pairs.map(pair => pair.split('.'));
    if (pairIds.some(ids => ids.length !== 2)) return null;
    return [employeeId, ...pairIds.flat()];
}

/**
 * Reglerne for, hvem der kan stå på et besøg, ud fra ugens besøg og månedens timer.
 * Tavlen bruger dem til forslag, og godkendelsen af en ombytning bruger de samme,
 * så et forslag og tjekket af det altid er enige.
 */
function staffingRules({ employees, tasks, monthTasks, hourLimit }) {
    const byId = new Map(employees.map(e => [e.id, e]));

    // Medarbejdere, der ikke står på tavlen (fx deaktiverede), tæller ikke som tildelt
    const visits = tasks.map(t => ({ ...t, employeeIds: t.employeeIds.filter(id => byId.has(id)) }));
    const visitById = new Map(visits.map(v => [v.id, v]));

    const sameDayFor = (employeeId, task) => visits.filter(v =>
        v.id !== task.id && v.employeeIds.includes(employeeId) && v.date.getTime() === task.date.getTime());

    const limitMinutes = hourLimit * 60;
    const minutesByMonth = new Map();
    const minutesInMonth = (employeeId, key) => {
        if (!minutesByMonth.has(key)) {
            minutesByMonth.set(key, minutesByEmployee(monthTasks.filter(t => monthKeyOf(t.date) === key)));
        }
        return minutesByMonth.get(key).get(employeeId) ?? 0;
    };
    const overLimitText = (key) => `Over ${hourLimit} t i ${monthName(key)}`;

    // ------------ Ombytning ------------
    // Har ingen ledig den kompetence, besøget mangler, kan en kompetent medarbejder flyttes over
    // fra et besøg på samme tid. Forslaget gælder kun, hvis hvert besøg, medarbejderen forlader,
    // får en ledig afløser, så intet besøg står tomt eller uden kompetence bagefter.

    // Hvorfor den kompetente ikke kan tage visit, eller null
    function specialistProblem(employee, visit, missingSkills) {
        const lacking = missingSkills.filter(skill => !hasSkill(employee, skill));
        if (lacking.length > 0) return missingSkillWarning(lacking);
        if (startsAfter(employee, visit.date)) return notStartedWarning(employee);
        if (isOutsideArea(employee, visit)) return outsideAreaWarning(visit);
        return null;
    }

    // Den kompetente får visit i stedet for displacedVisits og må ikke komme over timegrænsen
    function specialistHoursProblem(specialist, visit, displacedVisits) {
        const key = monthKeyOf(visit.date);
        const after = minutesInMonth(specialist.id, key) - sumMinutes(displacedVisits) + visitMinutes(visit);
        return after > limitMinutes ? overLimitText(key) : null;
    }

    // Kompetencer på besøget, som ingen af de tilbageværende har, når den kompetente går
    function uncoveredWithout(displaced, specialist) {
        const remaining = displaced.employeeIds.filter(id => id !== specialist.id).map(id => byId.get(id));
        return missingSkillsOf(displaced, remaining);
    }

    // Hvorfor employee ikke kan overtage displaced, eller null
    function replacementProblem(employee, displaced, uncovered) {
        if (startsAfter(employee, displaced.date)) return notStartedWarning(employee);
        if (isOutsideArea(employee, displaced)) return outsideAreaWarning(displaced);
        const conflict = conflictFor(displaced, sameDayFor(employee.id, displaced));
        if (conflict) return conflict;
        const lacking = uncovered.filter(skill => !hasSkill(employee, skill));
        if (lacking.length > 0) return missingSkillWarning(lacking);
        const key = monthKeyOf(displaced.date);
        if (minutesInMonth(employee.id, key) + visitMinutes(displaced) > limitMinutes) return overLimitText(key);
        return null;
    }

    // Kan én afløser tage alle besøgene: ingen af dem overlapper hinanden, og timerne holder
    function takesAll(employeeId, list) {
        const noOverlap = list.every((a, i) => list.slice(i + 1).every(b => !overlaps(a, b)));
        return noOverlap && minutesInMonth(employeeId, monthKeyOf(list[0].date)) + sumMinutes(list) <= limitMinutes;
    }

    // Ledige afløsere til et besøg, specialisten forlader, bedste først
    function replacementsFor(displaced, specialist) {
        const uncovered = uncoveredWithout(displaced, specialist);
        const key = monthKeyOf(displaced.date);
        return employees
            .filter(e => e.id !== specialist.id && !displaced.employeeIds.includes(e.id))
            .filter(e => !replacementProblem(e, displaced, uncovered))
            .map(e => {
                const knowsCustomer = (e.knownCustomerIds ?? []).includes(displaced.customerId);
                return {
                    id: e.id,
                    fullName: e.fullName,
                    reason: reasonToSuggest(displaced, knowsCustomer, uncovered),
                    monthMinutes: minutesInMonth(e.id, key),
                    monthLabel: monthName(key),
                    knowsCustomer,
                    eligible: true,
                    conflict: null,
                };
            })
            .sort(byBestMatch);
    }

    // Kombinationer med én afløser pr. besøg, bedste først, højst MAX_SWAP_ALTERNATIVES.
    // Besøget med færrest afløsere vælges først, så en umulig kombination opgives hurtigt.
    // Hver kombination står i samme rækkefølge som displacedVisits.
    function pickReplacements(displacedVisits, specialist) {
        const candidates = displacedVisits.map(v => replacementsFor(v, specialist));
        if (candidates.some(list => list.length === 0)) return [];
        // Ligger alle samtidig, skal hvert besøg have sin egen afløser
        const allOverlap = displacedVisits.every((a, i) => displacedVisits.slice(i + 1).every(b => overlaps(a, b)));
        if (allOverlap && displacedVisits.length > new Set(candidates.flat().map(c => c.id)).size) return [];

        const order = displacedVisits.map((_, i) => i).sort((a, b) => candidates[a].length - candidates[b].length);
        const picked = [];
        const found = [];
        let steps = 0;
        const search = (depth) => {
            if (depth === order.length) {
                found.push(displacedVisits.map((visit, i) => ({ visit, replacement: picked[i] })));
                return;
            }
            const i = order[depth];
            for (const candidate of candidates[i]) {
                if (found.length >= MAX_SWAP_ALTERNATIVES || ++steps > MAX_SWAP_SEARCH_STEPS) return;
                const sameReplacement = order.slice(0, depth)
                    .filter(j => picked[j].id === candidate.id)
                    .map(j => displacedVisits[j]);
                if (!takesAll(candidate.id, [...sameReplacement, displacedVisits[i]])) continue;
                picked[i] = candidate;
                search(depth + 1);
            }
        };
        search(0);
        return found;
    }

    // Alle gyldige ombytninger med specialist på visit, én pr. kombination af afløsere
    function swapsWith(specialist, visit, missingSkills) {
        const displacedVisits = sameDayFor(specialist.id, visit).filter(other => overlaps(visit, other));
        if (displacedVisits.length === 0 || displacedVisits.length > MAX_SWAP_MOVES) return [];
        if (specialistHoursProblem(specialist, visit, displacedVisits)) return [];

        const key = monthKeyOf(visit.date);
        const knowsCustomer = (specialist.knownCustomerIds ?? []).includes(visit.customerId);
        const swap = {
            id: specialist.id,
            fullName: specialist.fullName,
            isSwap: true,
            monthMinutes: minutesInMonth(specialist.id, key),
            monthLabel: monthName(key),
            knowsCustomer,
            matchedSkills: missingSkills.map(s => s.name),
            reason: swapReason(visit, knowsCustomer, missingSkills, displacedVisits),
        };
        return pickReplacements(displacedVisits, specialist).map(picks => ({
            ...swap,
            rejectionKey: swapRejectionKey(specialist.id, picks.map(p => [p.visit.id, p.replacement.id])),
            reassignments: picks.map(({ visit: displaced, replacement }) => ({
                taskId: displaced.id,
                customerName: displaced.customerName,
                startTime: toTime(windowOf(displaced).start),
                endTime: toTime(windowOf(displaced).end),
                replacement: {
                    id: replacement.id,
                    fullName: replacement.fullName,
                    reason: replacement.reason,
                    monthMinutes: replacement.monthMinutes,
                    monthLabel: replacement.monthLabel,
                },
            })),
        }));
    }

    // Kun for et besøg med tidspunkt, der mangler en kompetence, ingen ledig har
    function swapsFor(visit, missingSkills) {
        if (!windowOf(visit)) return [];
        return employees
            .filter(e => !visit.employeeIds.includes(e.id) && !specialistProblem(e, visit, missingSkills))
            .flatMap(e => swapsWith(e, visit, missingSkills))
            .sort(bySwapMatch);
    }

    /**
     * Hvorfor en ombytning ikke holder på ugen, som den er nu, eller null. Samme regler som forslagene:
     * besøget mangler stadig en kompetence, specialisten har; besøgene, specialisten forlader, er præcis
     * dem, der ligger samtidig; og hver afløser kan overtage sit besøg.
     * Forudsætter, at besøg og medarbejdere findes, og at specialisten står på besøgene i reassignments.
     */
    function swapProblem(taskId, employeeId, reassignments) {
        const visit = visitById.get(taskId);
        const specialist = byId.get(employeeId);
        const moves = reassignments.map(r => ({ displaced: visitById.get(r.taskId), replacement: byId.get(r.employeeId) }));
        const cannotTake = (problem) => `${specialist.fullName} kan ikke tage besøget: ${lowerFirst(problem)}.`;

        const missingSkills = missingSkillsOf(visit, visit.employeeIds.map(id => byId.get(id)));
        if (missingSkills.length === 0) return `${visit.customerName} mangler ikke længere en kompetence.`;
        const ownProblem = specialistProblem(specialist, visit, missingSkills);
        if (ownProblem) return cannotTake(ownProblem);

        const moved = moves.find(({ displaced }) =>
            displaced.date.getTime() !== visit.date.getTime() || !overlaps(visit, displaced));
        if (moved) return `${moved.displaced.customerName} ligger ikke længere samtidig med ${visit.customerName}.`;
        const displacedVisits = sameDayFor(specialist.id, visit).filter(other => overlaps(visit, other));
        const kept = displacedVisits.find(v => !moves.some(m => m.displaced.id === v.id));
        if (kept) return cannotTake(`Overlapper med ${kept.customerName}`);
        const hours = specialistHoursProblem(specialist, visit, displacedVisits);
        if (hours) return cannotTake(hours);

        for (const { displaced, replacement } of moves) {
            const problem = replacementProblem(replacement, displaced, uncoveredWithout(displaced, specialist));
            if (problem) return `${replacement.fullName} kan ikke overtage ${displaced.customerName}: ${lowerFirst(problem)}.`;
        }
        for (const { replacement } of moves) {
            const theirs = moves.filter(m => m.replacement.id === replacement.id).map(m => m.displaced);
            if (!takesAll(replacement.id, theirs)) {
                return `${replacement.fullName} kan ikke overtage både ${listText(theirs.map(v => v.customerName))}.`;
            }
        }
        return null;
    }

    return {
        byId, visits, sameDayFor, limitMinutes, minutesInMonth, overLimitText, swapsFor, swapProblem,
    };
}

/**
 * Hvorfor en ombytning ikke (længere) holder, eller null. Se staffingRules.
 * reassignments: [{ taskId, employeeId }] for hvert besøg, employeeId forlader.
 */
function swapProblem({ employees, tasks, monthTasks, hourLimit, taskId, employeeId, reassignments }) {
    return staffingRules({ employees, tasks, monthTasks, hourLimit }).swapProblem(taskId, employeeId, reassignments);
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
    const {
        byId, visits, sameDayFor, limitMinutes, minutesInMonth, overLimitText, swapsFor,
    } = staffingRules({ employees, tasks, monthTasks, hourLimit });
    const monthKeys = [...new Set(dates.map(monthKeyOf))];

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

    function choiceFor(employee, visit, missingSkills) {
        const month = minutesInMonth(employee.id, monthKeyOf(visit.date));
        const conflict = conflictIfAdded(employee, visit);
        const hourWarning = hourWarningFor(employee, visit);
        const problems = problemsIfAdded(employee, visit, missingSkills, conflict, hourWarning);
        const knowsCustomer = (employee.knownCustomerIds ?? []).includes(visit.customerId);
        const eligible = problems.length === 0;
        return {
            id: employee.id,
            rejectionKey: employee.id,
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

        const needsStaff = assigned.length === 0 || missingSkills.length > 0;
        const swaps = needsStaff && missingSkills.length > 0 && !choices.some(c => c.eligible)
            ? swapsFor(visit, missingSkills)
            : [];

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
            needsStaff,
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
            swaps,
        };
        card.suggestedName = labelOf(proposalsOf(card)[0]);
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

// Ombytninger: færrest besøg at flytte fra, så kender kunden, færrest timer i måneden og navn
function bySwapMatch(a, b) {
    return a.reassignments.length - b.reassignments.length
        || Number(b.knowsCustomer) - Number(a.knowsCustomer)
        || a.monthMinutes - b.monthMinutes
        || a.fullName.localeCompare(b.fullName, 'da');
}

function eligibleChoices(card, rejectedKeys = []) {
    return card.choices.filter(c => c.eligible && !rejectedKeys.includes(c.rejectionKey));
}

// Kun når besøget mangler bemanding eller kompetence. Ledige først; ombytninger findes
// kun, når ingen ledig har kompetencen. Hver kombination af afløsere er sit eget forslag,
// så en afvist afløser giver plads til den næste til samme medarbejder.
function proposalsOf(card, rejectedKeys = []) {
    if (!card.needsStaff) return [];
    return [...eligibleChoices(card, rejectedKeys), ...card.swaps.filter(s => !rejectedKeys.includes(s.rejectionKey))];
}

// Navnet på kortet: ved en ombytning også hvem der overtager
function labelOf(proposal) {
    if (!proposal) return null;
    if (!proposal.isSwap) return proposal.fullName;
    const names = [...new Set(proposal.reassignments.map(r => r.replacement.fullName))];
    return `${proposal.fullName} (byt med ${names.join(' og ')})`;
}

function noProposalText(card) {
    if (eligibleChoices(card).length > 0 || card.swaps.length > 0) return 'Du har afvist alle forslag.';
    const where = card.areaLabel ? ` i ${card.areaLabel}` : '';
    const withSkills = card.missingSkills.length > 0 ? ` med ${skillNames(card.missingSkills)}` : '';
    return `Ingen ledig medarbejder${where}${withSkills}.`;
}

/**
 * rejectedIds er afvisningsnøglerne (rejectionKey) for de forslag, planlæggeren har afvist;
 * så vises det næstbedste. Intet gemmes, før planlæggeren godkender.
 */
function suggestionsFor(board, taskId, rejectedIds = []) {
    const card = cardOf(board, taskId);
    if (!card) return null;
    const known = new Set([...card.choices, ...card.swaps].map(p => p.rejectionKey));
    const rejected = rejectedIds.filter(key => known.has(key));
    const proposals = proposalsOf(card, rejected);
    const proposal = proposals[0] ?? null;
    return {
        proposal,
        suggestedName: labelOf(proposal),
        otherCount: Math.max(proposals.length - 1, 0),
        noProposalText: card.needsStaff && !proposal ? noProposalText(card) : null,
        rejectedIds: rejected,
        // "Vælg selv": alle andre, også fra andre områder, uden kompetencen og over timegrænsen
        choices: card.choices.filter(c => c.id !== proposal?.id),
    };
}

module.exports = {
    TRAVEL_MINUTES_BETWEEN_LOCATIONS,
    MIN_VISIT_MINUTES,
    MAX_SWAP_MOVES,
    buildBoard,
    swapProblem,
    idsInRejectionKey,
    lowerFirst,
    listText,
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
