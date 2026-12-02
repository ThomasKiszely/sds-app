const cleaningPlanRepo = require('../data/cleaningPlanRepo');
const cleaningTaskRepo = require('../data/cleaningTaskRepo');
const scheduledTaskRepo = require('../data/scheduledTaskRepo');
const fixedVisitRepo = require('../data/fixedVisitRepo');
const { visitsForPlan, todayUtc } = require('../utils/scheduleRules');
const { planSync, rulesByKey } = require('../utils/fixedVisits');

// Besøgene, de accepterede rengøringsplaner giver i perioden, og planernes faste aftaler
async function duePlans(from, to) {
    const plans = await cleaningPlanRepo.findAllAccepted();
    const planIds = plans.map(p => p._id);
    const [tasks, rules] = await Promise.all([
        cleaningTaskRepo.findActiveByPlanIds(planIds),
        fixedVisitRepo.findByPlanIds(planIds),
    ]);

    const tasksByPlan = new Map();
    for (const task of tasks) {
        const key = String(task.planId);
        if (!tasksByPlan.has(key)) tasksByPlan.set(key, []);
        tasksByPlan.get(key).push(task);
    }
    const due = plans.flatMap(plan => visitsForPlan(plan, tasksByPlan.get(String(plan._id)) || [], from, to));
    return { due, rules: rulesByKey(rules) };
}

/**
 * Bringer periodens besøg i takt med rengøringsplanerne og de faste aftaler. Kaldes, når
 * planlægningstavlen åbner en uge, så besøgene altid findes og er planlagt efter aftalerne
 * uden et manuelt trin. Kan køres igen og igen.
 *
 * - Manglende besøg oprettes, med den faste aftales tidspunkt og medarbejdere.
 * - Fremtidige besøg, som ingen har rørt, eller som står præcis som aftalen, følger planen:
 *   de får planens nuværende opgaver og tid og forsvinder, hvis planen ikke har besøg den dag.
 * - Undtagelser (besøg planneren har ændret), påbegyndte besøg og besøg før i dag røres ikke.
 */
async function syncPeriod(from, to, today = todayUtc()) {
    const { due, rules } = await duePlans(from, to);
    const existing = await scheduledTaskRepo.findPlanned(from < today ? today : from, to);
    const { inserts, updates, deletes } = planSync({ due, existing, rules });

    const created = inserts.length > 0 ? await scheduledTaskRepo.insertMissing(inserts) : 0;
    const { updated, removed } = await scheduledTaskRepo.applyChanges({ updates, deletes });
    return { created, updated, removed };
}

module.exports = {
    syncPeriod,
};
