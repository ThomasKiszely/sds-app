// Planlægningstavlen: ugens dage som kolonner, medarbejdere som rækker.
// Alt her er rene funktioner, så timer, køretid og advarsler kan testes uden database.

const { weekDayLabels } = require('./weekDays');
const { addDays, toIsoDate } = require('./scheduleRules');

const DAYS_IN_WEEK = 7;
const DEFAULT_DAY_START = '07:00';
const LAST_MINUTE_OF_DAY = 23 * 60 + 59;

// Køretid er et estimat, indtil der er en rute-API: et fast antal minutter,
// hver gang medarbejderen skifter adresse i løbet af dagen.
const TRAVEL_MINUTES_BETWEEN_LOCATIONS = 20;

// Date.getUTCDay() (0 = søndag) -> nøgle i weekDays
const weekDayKeys = ['sun', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat'];

// ------------ Klokkeslæt ------------

function toMinutes(time) {
    const [h, m] = time.split(':').map(Number);
    return h * 60 + m;
}

function toTime(minutes) {
    const clamped = Math.min(Math.max(Math.round(minutes), 0), LAST_MINUTE_OF_DAY);
    const h = String(Math.floor(clamped / 60)).padStart(2, '0');
    const m = String(clamped % 60).padStart(2, '0');
    return `${h}:${m}`;
}

// ------------ Medarbejder ------------

function workDayOf(employee, date) {
    const key = weekDayKeys[date.getUTCDay()];
    return (employee.employment?.workHours || []).find(w => w.day === key) || null;
}

function hasWorkHours(employee) {
    return (employee.employment?.workHours || []).length > 0;
}

// En opgave med flere medarbejdere deles ligeligt mellem dem
function minutesPerEmployee(task) {
    return Math.round((task.expectedMinutes || 0) / Math.max(task.employeeIds.length, 1));
}

// ------------ Placering ------------

// Første ledige starttid i medarbejderens dag: efter den sidste opgave plus køretid,
// og tidligst når arbejdsdagen starter.
function nextStartTime({ employee, date, tasks, locationId }) {
    const workDay = workDayOf(employee, date);
    let start = toMinutes(workDay ? workDay.from : DEFAULT_DAY_START);

    const timed = tasks
        .filter(t => t.startTime)
        .sort((a, b) => a.startTime.localeCompare(b.startTime));

    for (const t of timed) {
        const end = toMinutes(t.startTime) + minutesPerEmployee(t);
        const travel = t.locationId === locationId ? 0 : TRAVEL_MINUTES_BETWEEN_LOCATIONS;
        start = Math.max(start, end + travel);
    }
    return toTime(start);
}

// Advarsler for én opgave i medarbejderens dag
function cellWarnings(employee, date, card) {
    if (!hasWorkHours(employee)) return ['Ingen arbejdstider registreret'];

    const workDay = workDayOf(employee, date);
    if (!workDay) return [`Arbejder ikke ${weekDayLabels[weekDayKeys[date.getUTCDay()]].toLowerCase()}`];

    if (card.startTime && (card.startTime < workDay.from || card.endTime > workDay.to)) {
        return [`Uden for arbejdstid ${workDay.from}–${workDay.to}`];
    }
    return [];
}

function travelMinutesForDay(tasks) {
    const ordered = [...tasks].sort((a, b) => (a.startTime || '').localeCompare(b.startTime || ''));
    let travel = 0;
    for (let i = 1; i < ordered.length; i++) {
        if (ordered[i].locationId !== ordered[i - 1].locationId) travel += TRAVEL_MINUTES_BETWEEN_LOCATIONS;
    }
    return travel;
}

function toCard(task, minutes) {
    return {
        id: task.id,
        date: toIsoDate(task.date),
        customerName: task.customerName,
        locationName: task.locationName,
        startTime: task.startTime,
        endTime: task.startTime ? toTime(toMinutes(task.startTime) + minutes) : null,
        minutes,
        warnings: [],
    };
}

// ------------ Tavlen ------------

/**
 * @param weekStart Mandag (midnat UTC)
 * @param employees [{ id, fullName, employment }]
 * @param tasks     [{ id, date, startTime, expectedMinutes, employeeIds: [string], locationId, customerName, locationName }]
 */
function buildBoard({ weekStart, employees, tasks }) {
    const dates = Array.from({ length: DAYS_IN_WEEK }, (_, i) => addDays(weekStart, i));
    const employeeIds = new Set(employees.map(e => e.id));

    // Medarbejdere, der ikke står på tavlen (fx deaktiverede), tæller ikke som besat
    const known = tasks.map(t => ({ ...t, employeeIds: t.employeeIds.filter(id => employeeIds.has(id)) }));

    const rows = employees.map(employee => {
        let plannedMinutes = 0;
        let travelMinutes = 0;

        const cells = dates.map(date => {
            const dayTasks = known.filter(t => t.employeeIds.includes(employee.id) && t.date.getTime() === date.getTime());
            const cards = dayTasks
                .map(t => {
                    const card = toCard(t, minutesPerEmployee(t));
                    card.warnings = cellWarnings(employee, date, card);
                    return card;
                })
                .sort((a, b) => (a.startTime || '99').localeCompare(b.startTime || '99'));

            plannedMinutes += cards.reduce((sum, c) => sum + c.minutes, 0);
            travelMinutes += travelMinutesForDay(dayTasks);
            return { date: toIsoDate(date), worksThisDay: Boolean(workDayOf(employee, date)), cards };
        });

        const contractMinutes = employee.employment?.hoursPerWeek ? employee.employment.hoursPerWeek * 60 : null;
        const warnings = contractMinutes !== null && plannedMinutes > contractMinutes
            ? ['Flere timer end kontrakten']
            : [];

        return {
            employee: { id: employee.id, fullName: employee.fullName },
            plannedMinutes,
            travelMinutes,
            contractMinutes,
            warnings,
            cells,
        };
    });

    const days = dates.map((date, i) => ({
        date: toIsoDate(date),
        label: `${weekDayLabels[weekDayKeys[date.getUTCDay()]]} ${date.getUTCDate()}/${date.getUTCMonth() + 1}`,
        plannedMinutes: rows.reduce((sum, r) => sum + r.cells[i].cards.reduce((s, c) => s + c.minutes, 0), 0),
    }));

    const unassigned = known
        .filter(t => t.employeeIds.length === 0)
        .sort((a, b) => a.date - b.date || a.customerName.localeCompare(b.customerName, 'da'))
        .map(t => toCard(t, t.expectedMinutes || 0));

    return { weekStart: toIsoDate(weekStart), days, rows, unassigned };
}

// Advarsler til planlæggeren efter en opgave er lagt hos en medarbejder
function warningsFor(board, taskId, employeeId) {
    const row = board.rows.find(r => r.employee.id === employeeId);
    if (!row) return [];
    const card = row.cells.flatMap(c => c.cards).find(c => c.id === taskId);
    return [...(card ? card.warnings : []), ...row.warnings];
}

module.exports = {
    TRAVEL_MINUTES_BETWEEN_LOCATIONS,
    buildBoard,
    nextStartTime,
    warningsFor,
};
