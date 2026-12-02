import { describe, it, expect, vi, afterEach } from 'vitest';
const { visitsForPlan, parseIsoDate, toIsoDate } = require('../src/utils/scheduleRules');
const scheduledTaskService = require('../src/services/scheduledTaskService');
const cleaningPlanRepo = require('../src/data/cleaningPlanRepo');
const cleaningTaskRepo = require('../src/data/cleaningTaskRepo');
const scheduledTaskRepo = require('../src/data/scheduledTaskRepo');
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

describe('scheduledTaskService.generateForPeriod', () => {
    afterEach(() => vi.restoreAllMocks());

    it('genererer kun ud fra accepterede planer', async () => {
        const accepted = vi.spyOn(cleaningPlanRepo, 'findAllAccepted').mockResolvedValue([plan]);
        const active = vi.spyOn(cleaningPlanRepo, 'findAllActive');
        vi.spyOn(cleaningTaskRepo, 'findActiveByPlanIds').mockResolvedValue([task()]);
        vi.spyOn(scheduledTaskRepo, 'insertMissing').mockResolvedValue(2);

        await scheduledTaskService.generateForPeriod(d('2026-12-07'), d('2026-12-20'));

        expect(accepted).toHaveBeenCalledOnce();
        expect(active).not.toHaveBeenCalled();
    });

    it('tæller besøg der allerede fandtes som sprunget over', async () => {
        vi.spyOn(cleaningPlanRepo, 'findAllAccepted').mockResolvedValue([plan]);
        vi.spyOn(cleaningTaskRepo, 'findActiveByPlanIds').mockResolvedValue([task()]);
        const insert = vi.spyOn(scheduledTaskRepo, 'insertMissing').mockResolvedValue(1);

        const result = await scheduledTaskService.generateForPeriod(d('2026-12-07'), d('2026-12-20'));

        expect(dates(insert.mock.calls[0][0])).toEqual(['2026-12-07', '2026-12-14']);
        expect(result).toEqual({ created: 1, skipped: 1 });
    });

    it('rører ikke databasen når der ikke er noget at generere', async () => {
        vi.spyOn(cleaningPlanRepo, 'findAllAccepted').mockResolvedValue([]);
        vi.spyOn(cleaningTaskRepo, 'findActiveByPlanIds').mockResolvedValue([]);
        const insert = vi.spyOn(scheduledTaskRepo, 'insertMissing');

        const result = await scheduledTaskService.generateForPeriod(d('2026-12-07'), d('2026-12-13'));

        expect(insert).not.toHaveBeenCalled();
        expect(result).toEqual({ created: 0, skipped: 0 });
    });
});

describe('scheduledTaskService.getDetails', () => {
    afterEach(() => vi.restoreAllMocks());

    const stored = (over = {}) => ({
        _id: 's1',
        customerId: { customerName: 'Hansen ApS' },
        locationId: { name: 'Hovedkontor', address: 'Vejen 1' },
        planId: { name: 'Ugentlig rengøring' },
        date: d('2026-12-07'),
        startTime: '08:00',
        status: 'planned',
        expectedMinutes: 75,
        employeeIds: [{ _id: 'u1', fullName: 'Anna Holm' }],
        tasks: [{ name: 'Gulvvask', roomName: 'Kontor', minutes: 60 }],
        ...over,
    });

    it('samler kunde, bygning, tid, status, medarbejdere og linjer', async () => {
        vi.spyOn(scheduledTaskRepo, 'findByIdWithDetails').mockResolvedValue(stored());

        const details = await scheduledTaskService.getDetails('s1');

        expect(details).toMatchObject({
            customerName: 'Hansen ApS',
            locationName: 'Hovedkontor',
            address: 'Vejen 1',
            planName: 'Ugentlig rengøring',
            date: '2026-12-07',
            startTime: '08:00',
            status: 'planned',
            expectedMinutes: 75,
            employees: [{ _id: 'u1', fullName: 'Anna Holm' }],
            tasks: [{ name: 'Gulvvask', roomName: 'Kontor', minutes: 60 }],
        });
    });

    it('giver en tom medarbejderliste og intet tidspunkt, når de ikke er sat', async () => {
        // En slettet medarbejder populeres som null
        vi.spyOn(scheduledTaskRepo, 'findByIdWithDetails')
            .mockResolvedValue(stored({ employeeIds: [null], startTime: null }));

        const details = await scheduledTaskService.getDetails('s1');

        expect(details.employees).toEqual([]);
        expect(details.startTime).toBeNull();
    });

    it('giver 404, når opgaven ikke findes', async () => {
        vi.spyOn(scheduledTaskRepo, 'findByIdWithDetails').mockResolvedValue(null);

        await expect(scheduledTaskService.getDetails('s1')).rejects.toMatchObject({ status: 404 });
    });
});
