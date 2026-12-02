import { describe, it, expect, vi, afterEach } from 'vitest';
const { buildBoard, nextStartTime, warningsFor, TRAVEL_MINUTES_BETWEEN_LOCATIONS } = require('../src/utils/planningBoard');
const { parseIsoDate } = require('../src/utils/scheduleRules');
const planningBoardService = require('../src/services/planningBoardService');
const scheduledTaskRepo = require('../src/data/scheduledTaskRepo');
const userRepo = require('../src/data/userRepo');

const d = parseIsoDate;
const monday = d('2026-12-07');
const TRAVEL = TRAVEL_MINUTES_BETWEEN_LOCATIONS;

const anna = {
    id: 'e1',
    fullName: 'Anna Holm',
    employment: {
        hoursPerWeek: 10,
        workHours: [
            { day: 'mon', from: '06:00', to: '14:00' },
            { day: 'tue', from: '06:00', to: '14:00' },
        ],
    },
};

const task = (over = {}) => ({
    id: 't1',
    date: monday,
    startTime: null,
    expectedMinutes: 120,
    employeeIds: [],
    locationId: 'l1',
    customerName: 'Roskilde Tech',
    locationName: 'Hovedkontor',
    ...over,
});

const board = (tasks, employees = [anna]) => buildBoard({ weekStart: monday, employees, tasks });
const cardsOf = (b, day = 0) => b.rows[0].cells[day].cards;

describe('buildBoard', () => {
    it('viser ugens syv dage som kolonner og medarbejderne som rækker', () => {
        const b = board([]);
        expect(b.days.map(day => day.label)).toEqual(['Man 7/12', 'Tir 8/12', 'Ons 9/12', 'Tor 10/12', 'Fre 11/12', 'Lør 12/12', 'Søn 13/12']);
        expect(b.rows.map(r => r.employee.fullName)).toEqual(['Anna Holm']);
    });

    it('sætter opgaver uden medarbejder i listen over ikke besatte', () => {
        const b = board([task(), task({ id: 't2', employeeIds: ['e1'], startTime: '06:00' })]);
        expect(b.unassigned.map(c => c.id)).toEqual(['t1']);
        expect(cardsOf(b).map(c => c.id)).toEqual(['t2']);
    });

    it('regner en opgave som ikke besat, når medarbejderen ikke er på tavlen', () => {
        const b = board([task({ employeeIds: ['deaktiveret'] })]);
        expect(b.unassigned.map(c => c.id)).toEqual(['t1']);
    });

    it('summerer timer og køretid pr. medarbejder og timer pr. dag', () => {
        const b = board([
            task({ id: 't1', employeeIds: ['e1'], startTime: '06:00', locationId: 'l1' }),
            task({ id: 't2', employeeIds: ['e1'], startTime: '09:00', locationId: 'l2', expectedMinutes: 60 }),
            task({ id: 't3', employeeIds: ['e1'], startTime: '11:00', locationId: 'l2', expectedMinutes: 30 }),
        ]);
        expect(b.rows[0].plannedMinutes).toBe(210);
        expect(b.rows[0].travelMinutes).toBe(TRAVEL);
        expect(b.days[0].plannedMinutes).toBe(210);
    });

    it('deler tiden ligeligt, når to medarbejdere tager samme opgave', () => {
        const bob = { id: 'e2', fullName: 'Bo', employment: anna.employment };
        const b = board([task({ employeeIds: ['e1', 'e2'], startTime: '06:00' })], [anna, bob]);
        expect(b.rows.map(r => r.plannedMinutes)).toEqual([60, 60]);
    });

    it('advarer når opgaven ligger uden for arbejdstiden', () => {
        const b = board([task({ employeeIds: ['e1'], startTime: '13:00' })]);
        expect(cardsOf(b)[0].warnings).toEqual(['Uden for arbejdstid 06:00–14:00']);
    });

    it('advarer når medarbejderen ikke arbejder den dag', () => {
        const b = board([task({ date: d('2026-12-09'), employeeIds: ['e1'], startTime: '08:00' })]);
        expect(cardsOf(b, 2)[0].warnings).toEqual(['Arbejder ikke ons']);
    });

    it('advarer når medarbejderen får flere timer end kontrakten', () => {
        const b = board([
            task({ id: 't1', employeeIds: ['e1'], startTime: '06:00', expectedMinutes: 360 }),
            task({ id: 't2', date: d('2026-12-08'), employeeIds: ['e1'], startTime: '06:00', expectedMinutes: 300 }),
        ]);
        expect(b.rows[0].warnings).toEqual(['Flere timer end kontrakten']);
    });

    it('advarer ikke, når der ikke er registreret kontrakttimer', () => {
        const noContract = { ...anna, employment: { workHours: anna.employment.workHours } };
        const b = board([task({ employeeIds: ['e1'], startTime: '06:00', expectedMinutes: 6000 })], [noContract]);
        expect(b.rows[0].warnings).toEqual([]);
    });
});

describe('nextStartTime', () => {
    it('starter når arbejdsdagen starter', () => {
        expect(nextStartTime({ employee: anna, date: monday, tasks: [], locationId: 'l1' })).toBe('06:00');
    });

    it('lægger opgaven efter dagens sidste opgave plus køretid', () => {
        const tasks = [task({ employeeIds: ['e1'], startTime: '06:00', locationId: 'l1' })];
        expect(nextStartTime({ employee: anna, date: monday, tasks, locationId: 'l2' })).toBe(`08:${String(TRAVEL).padStart(2, '0')}`);
        expect(nextStartTime({ employee: anna, date: monday, tasks, locationId: 'l1' })).toBe('08:00');
    });

    it('starter 07:00 på en dag uden arbejdstid', () => {
        expect(nextStartTime({ employee: anna, date: d('2026-12-09'), tasks: [], locationId: 'l1' })).toBe('07:00');
    });
});

describe('planningBoardService.moveTask', () => {
    afterEach(() => vi.restoreAllMocks());

    const id = (n) => n.toString(16).padStart(24, '0');
    const user = { _id: id(1), fullName: 'Anna Holm', employment: anna.employment };
    const scheduled = (over = {}) => ({
        _id: id(10),
        date: monday,
        startTime: null,
        expectedMinutes: 120,
        employeeIds: [],
        locationId: { _id: id(20), name: 'Hovedkontor' },
        customerId: { customerName: 'Roskilde Tech' },
        ...over,
    });

    function mockRepos(tasks) {
        vi.spyOn(userRepo, 'findPlannableEmployees').mockResolvedValue([user]);
        vi.spyOn(scheduledTaskRepo, 'findForBoard').mockResolvedValue(tasks);
        return vi.spyOn(scheduledTaskRepo, 'updatePlacement').mockResolvedValue({});
    }

    it('lægger en ikke besat opgave hos medarbejderen på første ledige tid', async () => {
        const update = mockRepos([scheduled()]);

        await planningBoardService.moveTask({ weekStart: monday, taskId: id(10), employeeId: id(1), fromEmployeeId: null, date: monday });

        expect(update).toHaveBeenCalledWith(id(10), { date: monday, employeeIds: [id(1)], startTime: '06:00' });
    });

    it('fjerner medarbejderen og starttiden, når opgaven trækkes tilbage til listen', async () => {
        const update = mockRepos([scheduled({ employeeIds: [id(1)], startTime: '06:00' })]);

        await planningBoardService.moveTask({ weekStart: monday, taskId: id(10), employeeId: null, fromEmployeeId: id(1), date: monday });

        expect(update).toHaveBeenCalledWith(id(10), { date: monday, employeeIds: [], startTime: null });
    });

    it('returnerer advarsler for den flyttede opgave', async () => {
        mockRepos([scheduled()]);
        vi.spyOn(scheduledTaskRepo, 'findForBoard')
            .mockResolvedValueOnce([scheduled()])
            .mockResolvedValueOnce([scheduled({ date: d('2026-12-09'), employeeIds: [id(1)], startTime: '07:00' })]);

        const { warnings } = await planningBoardService.moveTask({ weekStart: monday, taskId: id(10), employeeId: id(1), fromEmployeeId: null, date: d('2026-12-09') });

        expect(warnings).toEqual(['Arbejder ikke ons']);
    });

    it('afviser datoer uden for den viste uge', async () => {
        const update = mockRepos([scheduled()]);

        await expect(planningBoardService.moveTask({ weekStart: monday, taskId: id(10), employeeId: id(1), fromEmployeeId: null, date: d('2026-12-14') }))
            .rejects.toMatchObject({ isUserError: true });
        expect(update).not.toHaveBeenCalled();
    });

    it('giver en forståelig fejl, når planen allerede har et besøg den dag', async () => {
        mockRepos([scheduled()]);
        scheduledTaskRepo.updatePlacement.mockRejectedValue({ code: 11000 });

        await expect(planningBoardService.moveTask({ weekStart: monday, taskId: id(10), employeeId: id(1), fromEmployeeId: null, date: d('2026-12-08') }))
            .rejects.toMatchObject({ isUserError: true, status: 409 });
    });
});

describe('warningsFor', () => {
    it('samler opgavens og medarbejderens advarsler', () => {
        const b = board([task({ employeeIds: ['e1'], startTime: '13:00', expectedMinutes: 700 })]);
        expect(warningsFor(b, 't1', 'e1')).toEqual(['Uden for arbejdstid 06:00–14:00', 'Flere timer end kontrakten']);
    });
});
