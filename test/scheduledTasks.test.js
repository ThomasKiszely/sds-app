import { describe, it, expect, vi, afterEach } from 'vitest';
const { visitsForPlan, parseIsoDate, toIsoDate } = require('../src/utils/scheduleRules');
const scheduledTaskService = require('../src/services/scheduledTaskService');
const cleaningPlanRepo = require('../src/data/cleaningPlanRepo');
const cleaningTaskRepo = require('../src/data/cleaningTaskRepo');
const scheduledTaskRepo = require('../src/data/scheduledTaskRepo');
const fixedVisitRepo = require('../src/data/fixedVisitRepo');
const { frequencies } = require('../src/utils/frequencyEnum');
const { days } = require('../src/utils/dayEnum');
const { categoryTypes } = require('../src/utils/categoryEnum');

const d = parseIsoDate;

// Accepteret mandag 7. december 2026
const plan = { _id: 'p1', customerId: 'c1', locationId: 'l1', acceptedAt: new Date('2026-12-07T10:30:00Z') };

const task = (over = {}) => ({
    _id: 't1',
    planId: 'p1',
    name: 'Gulvvask',
    category: categoryTypes.floor,
    durationPerUnit: 1.5,
    amount: 40,
    frequency: frequencies.weekly,
    days: [days.monday],
    ...over,
});

const dates = (visits) => visits.map(v => toIsoDate(v.date));

describe('parseIsoDate', () => {
    it('læser en gyldig dato som midnat UTC', () => {
        expect(d('2026-12-07').toISOString()).toBe('2026-12-07T00:00:00.000Z');
    });

    it('afviser datoer der ikke findes, forkert format og arrays', () => {
        expect(d('2026-02-31')).toBeNull();
        expect(d('07-12-2026')).toBeNull();
        expect(d(['2026-12-07'])).toBeNull();
        expect(d(undefined)).toBeNull();
    });
});

describe('visitsForPlan', () => {
    it('ugentlig lander på de valgte dage', () => {
        const visits = visitsForPlan(plan, [task({ days: [days.monday, days.thursday] })], d('2026-12-07'), d('2026-12-20'));
        expect(dates(visits)).toEqual(['2026-12-07', '2026-12-10', '2026-12-14', '2026-12-17']);
    });

    it('hver anden uge regnes fra den uge planen blev accepteret', () => {
        const visits = visitsForPlan(plan, [task({ frequency: frequencies.biweekly })], d('2026-12-07'), d('2027-01-03'));
        expect(dates(visits)).toEqual(['2026-12-07', '2026-12-21']);
    });

    it('månedlig lander på første valgte ugedag i måneden', () => {
        const visits = visitsForPlan(plan, [task({ frequency: frequencies.monthly })], d('2026-12-01'), d('2027-02-28'));
        expect(dates(visits)).toEqual(['2026-12-07', '2027-01-04', '2027-02-01']);
    });

    it('kvartalsvis springer to måneder over', () => {
        const visits = visitsForPlan(plan, [task({ frequency: frequencies.quarterly })], d('2026-12-01'), d('2027-06-30'));
        expect(dates(visits)).toEqual(['2026-12-07', '2027-03-01', '2027-06-07']);
    });

    it('halvårlig og årlig følger acceptmåneden', () => {
        const halfyearly = visitsForPlan(plan, [task({ frequency: frequencies.halfyearly })], d('2026-12-01'), d('2027-12-31'));
        const yearly = visitsForPlan(plan, [task({ frequency: frequencies.yearly })], d('2026-12-01'), d('2027-12-31'));
        expect(dates(halfyearly)).toEqual(['2026-12-07', '2027-06-07', '2027-12-06']);
        expect(dates(yearly)).toEqual(['2026-12-07', '2027-12-06']);
    });

    it('linjer uden valgte dage lander om mandagen', () => {
        const visits = visitsForPlan(plan, [task({ days: [] })], d('2026-12-07'), d('2026-12-13'));
        expect(dates(visits)).toEqual(['2026-12-07']);
    });

    it('genererer ikke none, adHoc eller forbrugsvarer', () => {
        const tasks = [
            task({ frequency: frequencies.none }),
            task({ frequency: frequencies.adHoc }),
            task({ category: categoryTypes.consumables }),
        ];
        expect(visitsForPlan(plan, tasks, d('2026-12-07'), d('2026-12-13'))).toEqual([]);
    });

    it('samler linjer på samme dag i ét besøg og summerer tiden', () => {
        const visits = visitsForPlan(plan, [task(), task({ _id: 't2', amount: 10 })], d('2026-12-07'), d('2026-12-07'));
        expect(visits).toHaveLength(1);
        expect(visits[0]).toMatchObject({ planId: 'p1', customerId: 'c1', locationId: 'l1', expectedMinutes: 75 });
        expect(visits[0].tasks.map(t => t.minutes)).toEqual([60, 15]);
    });

    it('genererer intet før planen blev accepteret', () => {
        expect(visitsForPlan(plan, [task()], d('2026-11-23'), d('2026-11-30'))).toEqual([]);
    });
});

describe('scheduledTaskService.syncPeriod', () => {
    afterEach(() => vi.restoreAllMocks());

    // "I dag" er mandag 7. december, så hele perioden ligger i fremtiden
    const today = d('2026-12-07');

    function mockRepos({ plans = [plan], tasks = [task()], rules = [], existing = [] } = {}) {
        vi.spyOn(cleaningPlanRepo, 'findAllAccepted').mockResolvedValue(plans);
        vi.spyOn(cleaningTaskRepo, 'findActiveByPlanIds').mockResolvedValue(tasks);
        vi.spyOn(fixedVisitRepo, 'findByPlanIds').mockResolvedValue(rules);
        return {
            insert: vi.spyOn(scheduledTaskRepo, 'insertMissing').mockResolvedValue(0),
            find: vi.spyOn(scheduledTaskRepo, 'findPlanned').mockResolvedValue(existing),
            apply: vi.spyOn(scheduledTaskRepo, 'applyChanges').mockResolvedValue({ updated: 0, removed: 0 }),
        };
    }

    it('opretter periodens besøg ud fra de accepterede planer', async () => {
        const { insert } = mockRepos();

        await scheduledTaskService.syncPeriod(d('2026-12-07'), d('2026-12-20'), today);

        expect(dates(insert.mock.calls[0][0])).toEqual(['2026-12-07', '2026-12-14']);
    });

    it('planlægger nye besøg efter den faste aftale', async () => {
        const { insert } = mockRepos({ rules: [{ planId: 'p1', day: 'monday', startTime: '07:00', employeeIds: ['e1'] }] });

        await scheduledTaskService.syncPeriod(d('2026-12-07'), d('2026-12-13'), today);

        expect(insert.mock.calls[0][0][0]).toMatchObject({ startTime: '07:00', endTime: '08:00', employeeIds: ['e1'] });
    });

    it('sletter urørte besøg, planen ikke længere har', async () => {
        const { apply } = mockRepos({ existing: [
            { _id: 's9', planId: 'p1', date: d('2026-12-09'), startTime: null, employeeIds: [] },
        ] });

        await scheduledTaskService.syncPeriod(d('2026-12-07'), d('2026-12-13'), today);

        expect(apply.mock.calls[0][0].deletes.map(x => x.id)).toEqual(['s9']);
    });

    it('ser kun på besøg fra i dag og frem', async () => {
        const { find } = mockRepos();

        await scheduledTaskService.syncPeriod(d('2026-12-07'), d('2026-12-13'), d('2026-12-10'));

        expect(find).toHaveBeenCalledWith(d('2026-12-10'), d('2026-12-13'));
    });

    it('opretter intet, når der ingen planer er', async () => {
        const { insert } = mockRepos({ plans: [], tasks: [] });

        const result = await scheduledTaskService.syncPeriod(d('2026-12-07'), d('2026-12-13'), today);

        expect(insert).not.toHaveBeenCalled();
        expect(result).toEqual({ created: 0, updated: 0, removed: 0 });
    });
});
