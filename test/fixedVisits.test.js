import { describe, it, expect } from 'vitest';
const { planSync, applyRuleToFollowing, rulesByKey, followsRule, agreementDays, daysText } = require('../src/utils/fixedVisits');
const { parseIsoDate, planDays } = require('../src/utils/scheduleRules');

const d = parseIsoDate;
const tuesday = d('2026-12-08');

const due = (over = {}) => ({ planId: 'p1', date: tuesday, expectedMinutes: 150, tasks: [{ name: 'Gulvvask' }], ...over });
const stored = (over = {}) => ({ _id: 's1', planId: 'p1', date: tuesday, startTime: null, employeeIds: [], expectedMinutes: 150, ...over });
const rule = { planId: 'p1', day: 'tuesday', startTime: '07:00', employeeIds: ['anna'] };
const rules = (...list) => rulesByKey(list);

describe('planSync', () => {
    it('opretter nye besøg med den faste aftales tid og medarbejdere', () => {
        const { inserts } = planSync({ due: [due()], existing: [], rules: rules(rule) });
        expect(inserts[0]).toMatchObject({ startTime: '07:00', endTime: '09:30', employeeIds: ['anna'] });
    });

    it('opretter besøg uden tid, når ugedagen ikke har en fast aftale', () => {
        const { inserts } = planSync({ due: [due({ date: d('2026-12-09') })], existing: [], rules: rules(rule) });
        expect(inserts[0].startTime).toBeUndefined();
    });

    it('giver et urørt besøg planens opgaver og den faste aftale', () => {
        const { updates } = planSync({ due: [due({ expectedMinutes: 60 })], existing: [stored()], rules: rules(rule) });
        expect(updates).toEqual([{
            id: 's1',
            expect: { startTime: null, employeeIds: [] },
            set: { expectedMinutes: 60, tasks: [{ name: 'Gulvvask' }], startTime: '07:00', endTime: '08:00', employeeIds: ['anna'] },
        }]);
    });

    it('lader en undtagelse være: en vikar en enkelt uge bliver stående', () => {
        const vikar = stored({ startTime: '07:00', employeeIds: ['bo'] });
        const { updates, deletes } = planSync({ due: [due()], existing: [vikar], rules: rules(rule) });
        expect(updates).toEqual([]);
        expect(deletes).toEqual([]);
    });

    it('sletter besøg, planen ikke længere har, når de er urørte eller følger aftalen', () => {
        const existing = [stored(), stored({ _id: 's2', startTime: '07:00', employeeIds: ['anna'] })];
        const { deletes } = planSync({ due: [], existing, rules: rules(rule) });
        expect(deletes.map(x => x.id)).toEqual(['s1', 's2']);
    });
});

describe('applyRuleToFollowing', () => {
    const following = [
        stored({ _id: 'urørt' }),
        stored({ _id: 'aftale', startTime: '07:00', employeeIds: ['anna'] }),
        stored({ _id: 'undtagelse', startTime: '09:00', employeeIds: ['bo'] }),
    ];

    it('flytter de senere besøg med til en ny aftale, men ikke undtagelser', () => {
        const changes = applyRuleToFollowing(following, rule, { startTime: '08:00', employeeIds: ['anna', 'bo'] });
        expect(changes.map(c => [c.id, c.set.startTime, c.set.employeeIds])).toEqual([
            ['urørt', '08:00', ['anna', 'bo']],
            ['aftale', '08:00', ['anna', 'bo']],
        ]);
    });

    it('rydder kun dem, der fulgte aftalen, når den stoppes', () => {
        const changes = applyRuleToFollowing(following, rule, null);
        expect(changes).toEqual([{
            id: 'aftale',
            expect: { startTime: '07:00', employeeIds: ['anna'] },
            set: { startTime: null, endTime: null, employeeIds: [] },
        }]);
    });
});

describe('followsRule', () => {
    it('er ligeglad med rækkefølgen af medarbejdere', () => {
        const two = { ...rule, employeeIds: ['anna', 'bo'] };
        expect(followsRule({ startTime: '07:00', employeeIds: ['bo', 'anna'] }, two)).toBe(true);
        expect(followsRule({ startTime: '07:00', employeeIds: ['bo'] }, two)).toBe(false);
    });
});

describe('agreementDays', () => {
    it('samler de dage, der har samme tid og medarbejdere', () => {
        const rules = [
            { ...rule, day: 'friday' }, { ...rule, day: 'monday' },
            { ...rule, day: 'wednesday', employeeIds: ['bo'] },
        ];
        expect(agreementDays(rules, rule)).toEqual(['monday', 'friday']);
        expect(agreementDays(rules, null)).toEqual([]);
    });
});

describe('daysText', () => {
    it('skriver dagene, som en planlægger ville sige dem', () => {
        expect(daysText(['monday'])).toBe('hver mandag');
        expect(daysText(['friday', 'monday', 'tuesday', 'wednesday', 'thursday'])).toBe('man–fre');
        expect(daysText(['monday', 'wednesday', 'friday'])).toBe('man, ons og fre');
        expect(daysText(['monday', 'tuesday'])).toBe('man og tirs');
    });
});

describe('planDays', () => {
    it('er de ugedage, planens linjer falder på, mandag først', () => {
        const tasks = [
            { frequency: 'weekly', category: 'cleaning', days: ['friday', 'monday'] },
            { frequency: 'monthly', category: 'cleaning', days: ['wednesday'] },
            { frequency: 'adHoc', category: 'cleaning', days: ['saturday'] },
            { frequency: 'weekly', category: 'cleaning', days: [] },
        ];
        expect(planDays(tasks)).toEqual(['monday', 'wednesday', 'friday']);
    });
});
