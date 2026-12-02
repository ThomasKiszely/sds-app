const cleaningPlanRepo = require('../data/cleaningPlanRepo');
const cleaningTaskRepo = require('../data/cleaningTaskRepo');
const scheduledTaskRepo = require('../data/scheduledTaskRepo');
const  { visitsForPlan, eachDay, toIsoDate} = require('../utils/scheduleRules');
const { ensureExists } = require('../utils/userError');


async function generateForPeriod(from, to) {
    const plans = await cleaningPlanRepo.findAllAccepted();
    const tasks = await cleaningTaskRepo.findActiveByPlanIds(plans.map (p => p._id));

    const tasksByPlan = new Map();
    for (const task of tasks) {
        const key = String(task.planId)
        if (!tasksByPlan.has(key)) tasksByPlan.set(key, []);
        tasksByPlan.get(key).push(task);
    }

    const visits = plans.flatMap(plan =>
        visitsForPlan(plan, tasksByPlan.get(String(plan._id)) || [], from, to)
        );
    if (visits.length === 0) return { created: 0, skipped: 0 };

    const created = await scheduledTaskRepo.insertMissing(visits);
    return { created, skipped: visits.length - created };

}

// Alle dage i perioden, også dage uden opgaver
async function listForPeriod(from, to) {
    const scheduled = await scheduledTaskRepo.findByPeriod(from, to);

    return eachDay(from, to).map(date => ({
        date: toIsoDate(date),
        tasks: scheduled
            .filter(s => s.date.getTime() === date.getTime())
            .map(toListItem)
            .sort((a, b) => a.customerName.localeCompare(b.customerName, 'da'))
    }));
}

function toListItem(s) {
    return {
        _id: s._id,
        customerName: s.customerId?.customerName ?? 'Ukendt kunde',
        locationName: s.locationId?.name ?? '',
        address: s.locationId?.address ?? '',
        planName: s.planId?.name ?? '',
        expectedMinutes: s.expectedMinutes,
    };
}

// Alt hvad detaljepanelet viser om ét besøg
async function getDetails(id) {
    const s = await scheduledTaskRepo.findByIdWithDetails(id);
    ensureExists(s, 'Opgaven findes ikke');

    return {
        ...toListItem(s),
        date: toIsoDate(s.date),
        startTime: s.startTime ?? null,
        status: s.status,
        employees: (s.employeeIds ?? [])
            .filter(Boolean)
            .map(e => ({ _id: e._id, fullName: e.fullName ?? 'Ukendt medarbejder' })),
        tasks: (s.tasks ?? []).map(t => ({
            name: t.name ?? '',
            roomName: t.roomName ?? '',
            minutes: t.minutes ?? 0,
        })),
    };
}

module.exports = {
    generateForPeriod,
    listForPeriod,
    getDetails,
}