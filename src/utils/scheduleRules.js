const {frequencies} = require("./frequencyEnum");
const { days: weekDays } = require("./dayEnum");
const { categoryTypes } = require("./categoryEnum");

const MS_PER_DAY = 24 * 60 * 60 * 1000;

// Date.getUTCDay(): 0 = Søndag
const weekdayIndex = {
    [weekDays.sunday]: 0,
    [weekDays.monday]: 1,
    [weekDays.tuesday]: 2,
    [weekDays.wednesday]: 3,
    [weekDays.thursday]: 4,
    [weekDays.friday]: 5,
    [weekDays.saturday]: 6
};

// Antal måneder mellem besøg for måndedsbaserede frekvenser
const monthStep = {
    [frequencies.monthly]: 1,
    [frequencies.quarterly]: 3,
    [frequencies.halfyearly]: 6,
    [frequencies.yearly]: 12
};

// ------------ Datoer (altid midnat UTC) ------------

function startOfUtcDay(date) {
    return new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate()));
}

// Dagens dato i serverens tidzone, som midnat UTC
function todayUtc() {
    const now = new Date();
    return new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()));
}

function toIsoDate(date) {
    return date.toISOString().slice(0, 10);
}

// "2026-12-07 -> Date, ellers null (afviser også fx 2026-02-31)
function parseIsoDate(value) {
    if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value)) {
        return null;
    }
    const date = new Date(`${value}T00:00:00Z`);
    if(Number.isNaN(date.getTime()) || toIsoDate(date) !== value) {
        return null;
    }
    return date;
}

function addDays(date, count) {
    return new Date(date.getTime() + count * MS_PER_DAY);
}

function daysBetween(from, to) {
    return Math.round((to - from) / MS_PER_DAY);
}

function mondayOf(date) {
    return addDays(date, -((date.getUTCDay() + 6) % 7));
}

function eachDay(from, to) {
    const result = [];
    for (let d = from; d <= to; d = addDays(d, 1)) {
        result.push(d);
    }
    return result;
}

// ----------- Regler ------------

function isSchedulable(task) {
    return task.category !== categoryTypes.consumables
    && (task.frequency === frequencies.weekly
            || task.frequency === frequencies.biweekly
            || task.frequency in monthStep);
}

function taskMinutes(task) {
    return Math.round(Number(task.durationPerUnit || 0) * Number(task.amount || 0));
}

function isDueOn(task, date, anchor) {
    // Uden valgte dage lander opgaven om mandagen
    const taskDays = task.days && task.days.length > 0 ? task.days : [weekDays.monday];
    if (!taskDays.some(day => weekdayIndex[day] === date.getUTCDay())) {
        return false;
    }
    if (task.frequency === frequencies.weekly) {
        return true;
    }
    if (task.frequency === frequencies.biweekly) {
        const weeks = daysBetween(mondayOf(anchor), mondayOf(date)) / 7;
        return weeks % 2 === 0;
    }

    // Månedsbaseret: første forekomst af ugedagen i måneden, hver N. måned fra startmånden
    const step = monthStep[task.frequency];
    const months = (date.getUTCFullYear() - anchor.getUTCFullYear()) * 12 + date.getUTCMonth() - anchor.getUTCMonth();
    return months % step === 0 && date.getUTCDate() <= 7;
}

// Ugedagene, planen har besøg på, mandag først. Bruges til at vise, hvilke dage en fast aftale kan gælde.
function planDays(tasks) {
    const used = new Set(tasks.filter(isSchedulable)
        .flatMap(task => (task.days && task.days.length > 0 ? task.days : [weekDays.monday])));
    return Object.values(weekDays).filter(day => used.has(day));
}

// Besøg for én plan i perioden [from, to]. Èt besøg pr. dag med mindst en linje.
function visitsForPlan(plan, tasks, from, to) {
    const anchor = startOfUtcDay(plan.acceptedAt);
    const schedulable = tasks.filter(isSchedulable);
    const visits = [];

    for (const date of eachDay(from, to)) {
        if (date < anchor) continue;

        const due = schedulable.filter(task => isDueOn(task, date, anchor));
        if (due.length === 0) continue;

        const lines = due.map(task => ({
            cleaningTaskId: task._id,
            name: task.name,
            roomName: task.roomName,
            minutes: taskMinutes(task)
        }));
        visits.push({
            planId: plan._id,
            customerId: plan.customerId,
            locationId: plan.locationId,
            date,
            expectedMinutes: lines.reduce((sum, line) => sum + line.minutes, 0),
            tasks: lines,
        });
    }
    return visits;
}

module.exports = {
    parseIsoDate,
    toIsoDate,
    todayUtc,
    addDays,
    daysBetween,
    mondayOf,
    eachDay,
    visitsForPlan,
    planDays,
};