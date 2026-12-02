// Faste aftaler og hvilke besøg systemet selv må ændre.
// Et besøg må ændres automatisk, når ingen har rørt det, eller når det står præcis som den
// faste aftale. Alt andet er en bevidst undtagelse (fx en vikar en enkelt uge) og røres ikke.
// Rene funktioner, så reglerne kan testes uden database.

const { endTimeFor } = require('./planningBoard');
const { days: weekDays, daysLabels, daysShortLabels } = require('./dayEnum');

// Date.getUTCDay() (0 = søndag) -> værdi i dayEnum
const DAY_KEYS = ['sunday', 'monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday'];

const dayKeyOf = (date) => DAY_KEYS[date.getUTCDay()];
const ruleKey = (planId, day) => `${planId}|${day}`;
const visitKey = (planId, date) => `${planId}|${date.getTime()}`;
const ids = (list) => (list || []).map(String);

function rulesByKey(rules) {
    return new Map(rules.map(r => [ruleKey(r.planId, r.day), r]));
}

function ruleFor(rules, planId, date) {
    return rules.get(ruleKey(planId, dayKeyOf(date))) ?? null;
}

function isUntouched(visit) {
    return !visit.startTime && ids(visit.employeeIds).length === 0;
}

function followsRule(visit, rule) {
    if (!rule || visit.startTime !== rule.startTime) return false;
    const a = ids(visit.employeeIds).sort();
    const b = ids(rule.employeeIds).sort();
    return a.length === b.length && a.every((id, i) => id === b[i]);
}

function isFreeToChange(visit, rule) {
    return isUntouched(visit) || followsRule(visit, rule);
}

// Tidspunkt og medarbejdere fra aftalen; sluttiden ud fra besøgets egne opgaver
function ruleFields(visit, rule) {
    return { startTime: rule.startTime, endTime: endTimeFor(visit, rule.startTime), employeeIds: rule.employeeIds };
}

const CLEARED = { startTime: null, endTime: null, employeeIds: [] };

// Hvad besøget stod som, da det blev læst. Ændringen skrives kun, hvis det stadig står sådan.
const expectOf = (visit) => ({ startTime: visit.startTime ?? null, employeeIds: ids(visit.employeeIds) });

/**
 * Hvordan periodens besøg bringes i takt med rengøringsplanerne og de faste aftaler.
 * @param due      besøgene, planerne giver: [{ planId, date, expectedMinutes, tasks, ... }]
 * @param existing gemte, ikke påbegyndte besøg fra i dag: [{ _id, planId, date, startTime, employeeIds }]
 * @param rules    Map fra rulesByKey
 * @returns { inserts, updates: [{ id, expect, set }], deletes: [{ id, expect }] }
 */
function planSync({ due, existing, rules }) {
    const dueByKey = new Map(due.map(v => [visitKey(v.planId, v.date), v]));

    const inserts = due.map(v => {
        const rule = ruleFor(rules, v.planId, v.date);
        return rule ? { ...v, ...ruleFields(v, rule) } : v;
    });

    const updates = [];
    const deletes = [];
    for (const visit of existing) {
        const rule = ruleFor(rules, visit.planId, visit.date);
        if (!isFreeToChange(visit, rule)) continue;

        const plan = dueByKey.get(visitKey(visit.planId, visit.date));
        if (!plan) {
            deletes.push({ id: visit._id, expect: expectOf(visit) });
            continue;
        }
        updates.push({
            id: visit._id,
            expect: expectOf(visit),
            set: {
                expectedMinutes: plan.expectedMinutes,
                tasks: plan.tasks,
                ...(rule ? ruleFields(plan, rule) : {}),
            },
        });
    }
    return { inserts, updates, deletes };
}

/**
 * En fast aftale er sat, ændret eller stoppet: de senere besøg, der fulgte den gamle aftale
 * (eller ikke var rørt), følger den nye. newRule = null rydder dem, der fulgte den gamle.
 */
function applyRuleToFollowing(following, oldRule, newRule) {
    return following
        .filter(visit => (newRule ? isFreeToChange(visit, oldRule) : followsRule(visit, oldRule)))
        .map(visit => ({
            id: visit._id,
            expect: expectOf(visit),
            set: newRule ? ruleFields(visit, newRule) : CLEARED,
        }));
}

// Mandag først, som på tavlen
const WEEK_ORDER = Object.values(weekDays);
const inWeekOrder = (days) => WEEK_ORDER.filter(day => days.includes(day));

// Dagene, der hører til samme aftale som rule: samme starttid og samme medarbejdere
function agreementDays(planRules, rule) {
    if (!rule) return [];
    return inWeekOrder(planRules.filter(r => followsRule(r, rule)).map(r => r.day));
}

// "hver mandag", "man–fre" (tre eller flere dage i træk), "man, ons og fre"
function daysText(days) {
    const ordered = inWeekOrder(days);
    if (ordered.length === 1) return `hver ${daysLabels[ordered[0]].toLowerCase()}`;
    const first = WEEK_ORDER.indexOf(ordered[0]);
    const inARow = ordered.every((day, i) => WEEK_ORDER.indexOf(day) === first + i);
    const short = ordered.map(day => daysShortLabels[day]);
    if (inARow && short.length >= 3) return `${short[0]}–${short[short.length - 1]}`;
    return `${short.slice(0, -1).join(', ')} og ${short[short.length - 1]}`;
}

module.exports = {
    DAY_KEYS,
    WEEK_ORDER,
    inWeekOrder,
    agreementDays,
    daysText,
    dayKeyOf,
    rulesByKey,
    followsRule,
    planSync,
    applyRuleToFollowing,
};
