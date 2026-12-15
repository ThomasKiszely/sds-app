import { describe, it, expect, vi, afterEach } from 'vitest';
const {
    buildBoard, suggestTime, suggestionsFor, warningsFor, layoutDay, TRAVEL_MINUTES_BETWEEN_LOCATIONS,
} = require('../src/utils/planningBoard');
const { parseIsoDate } = require('../src/utils/scheduleRules');
const planningBoardService = require('../src/services/planningBoardService');
const scheduledTaskRepo = require('../src/data/scheduledTaskRepo');
const userRepo = require('../src/data/userRepo');
const fixedVisitRepo = require('../src/data/fixedVisitRepo');
const cleaningTaskRepo = require('../src/data/cleaningTaskRepo');
const systemSettingsRepo = require('../src/data/systemSettingsRepo');
const ScheduledTask = require('../src/models/ScheduledTask');

const d = parseIsoDate;
const monday = d('2026-12-07');
const TRAVEL = TRAVEL_MINUTES_BETWEEN_LOCATIONS;

const anna = { id: 'e1', fullName: 'Anna Holm' };
const bo = { id: 'e2', fullName: 'Bo Berg' };

const task = (over = {}) => ({
    id: 't1',
    date: monday,
    startTime: null,
    endTime: null,
    expectedMinutes: 120,
    employeeIds: [],
    locationId: 'l1',
    customerName: 'Roskilde Tech',
    locationName: 'Hovedkontor',
    ...over,
});

// monthTasks: månedens øvrige besøg. Ugens besøg tæller altid med.
const board = (tasks, employees = [anna, bo], { monthTasks = [], hourLimit = 180, weekStart = monday } = {}) =>
    buildBoard({ weekStart, employees, tasks, monthTasks: [...tasks, ...monthTasks], hourLimit });
// Et besøg tidligere i måneden på hours timer
const earlier = (employeeIds, hours, date = d('2026-12-01')) => ({ date, expectedMinutes: hours * 60, employeeIds });
const visit = (b, id = 't1') => b.days.flatMap(day => day.visits).find(v => v.id === id);
const member = (b, id = 'e1') => b.staff.find(s => s.id === id);

describe('buildBoard', () => {
    it('viser ugens syv dage som kolonner med dagens besøg sorteret efter tid', () => {
        const b = board([
            task({ id: 'eftermiddag', startTime: '14:00', endTime: '16:00' }),
            task({ id: 'formiddag', startTime: '09:00', endTime: '11:00' }),
            task({ id: 'onsdag', date: d('2026-12-09') }),
        ]);
        expect(b.days.map(day => day.label)).toEqual(['Man 7/12', 'Tir 8/12', 'Ons 9/12', 'Tor 10/12', 'Fre 11/12', 'Lør 12/12', 'Søn 13/12']);
        expect(b.days[0].visits.map(v => v.id)).toEqual(['formiddag', 'eftermiddag']);
        expect(b.days[2].visits.map(v => v.id)).toEqual(['onsdag']);
    });

    it('tæller besøg uden medarbejder', () => {
        const b = board([task(), task({ id: 't2', employeeIds: ['e1'] })]);
        expect(b.unassignedCount).toBe(1);
    });

    it('regner en medarbejder, der ikke er på tavlen, som ikke tildelt', () => {
        const b = board([task({ employeeIds: ['deaktiveret'] })]);
        expect(b.unassignedCount).toBe(1);
        expect(visit(b).employees).toEqual([]);
    });

    it('giver hver medarbejder hele tidsrummet, når to er på samme besøg', () => {
        const b = board([task({ employeeIds: ['e1', 'e2'], startTime: '09:00', endTime: '11:00' })]);
        expect(member(b, 'e1').weekMinutes).toBe(120);
        expect(member(b, 'e2').weekMinutes).toBe(120);
    });

    it('giver hver medarbejder hele den forventede tid, også uden tidspunkt', () => {
        const b = board([task({ employeeIds: ['e1', 'e2'] })]);
        expect(member(b, 'e1').weekMinutes).toBe(120);
        expect(member(b, 'e2').weekMinutes).toBe(120);
    });

    it('lader besøget vare opgavernes tid, uanset den gemte sluttid', () => {
        const b = board([task({ startTime: '07:00', endTime: '08:00', expectedMinutes: 150 })]);
        expect(visit(b)).toMatchObject({ startTime: '07:00', endTime: '09:30' });
    });

    it('regner køretid, når medarbejderen skifter adresse', () => {
        const b = board([
            task({ id: 't1', employeeIds: ['e1'], startTime: '08:00', endTime: '10:00', locationId: 'l1' }),
            task({ id: 't2', employeeIds: ['e1'], startTime: '14:00', endTime: '15:00', locationId: 'l2' }),
        ]);
        expect(member(b).travelMinutes).toBe(TRAVEL);
    });

    it('advarer når to besøg overlapper for samme medarbejder', () => {
        const b = board([
            task({ id: 't1', employeeIds: ['e1'], startTime: '09:00', endTime: '11:00' }),
            task({ id: 't2', employeeIds: ['e1'], startTime: '10:30', endTime: '12:00', customerName: 'Hallens Butik' }),
        ]);
        expect(visit(b, 't1').employees[0].warnings).toEqual(['Overlapper med Hallens Butik']);
    });

    it('advarer ikke om overlap, når et besøg slutter, før det næste starter', () => {
        const b = board([
            task({ id: 't1', employeeIds: ['e1'], startTime: '09:00', endTime: '11:00' }),
            task({ id: 't2', employeeIds: ['e1'], startTime: '14:00', endTime: '16:00' }),
        ]);
        expect(visit(b, 't1').employees[0].warnings).toEqual([]);
    });

    it('lægger timerne sammen for hele måneden, ikke kun ugen', () => {
        const b = board([task({ employeeIds: ['e1'] })], [anna, bo], { monthTasks: [earlier(['e1'], 100)] });
        expect(member(b).months).toEqual([{ key: '2026-12', label: 'december', minutes: 102 * 60, isOver: false }]);
        expect(member(b).weekMinutes).toBe(120);
    });

    it('viser begge måneder, når ugen går over et månedsskifte', () => {
        const b = board([], [anna], { weekStart: d('2026-11-30'), monthTasks: [earlier(['e1'], 10, d('2026-11-02'))] });
        expect(member(b).months.map(m => [m.label, m.minutes])).toEqual([['november', 600], ['december', 0]]);
    });

    it('markerer medarbejderen, når timerne i måneden er over grænsen', () => {
        const b = board([task({ employeeIds: ['e1'] })], [anna, bo], { monthTasks: [earlier(['e1'], 179)] });
        expect(member(b).months[0].isOver).toBe(true);
        expect(member(b).warnings).toEqual(['Over 180 t i december']);
        expect(visit(b).employees[0].warnings).toEqual(['Over 180 t i december']);
    });

    it('er ikke over grænsen ved præcis grænsen', () => {
        const b = board([task({ employeeIds: ['e1'] })], [anna, bo], { monthTasks: [earlier(['e1'], 178)] });
        expect(member(b).months[0].isOver).toBe(false);
        expect(member(b).warnings).toEqual([]);
    });

    it('bruger den grænse, admin har sat', () => {
        const b = board([task({ employeeIds: ['e1'] })], [anna, bo], { monthTasks: [earlier(['e1'], 174)], hourLimit: 175 });
        expect(member(b).warnings).toEqual(['Over 175 t i december']);
    });

    it('viser hvem der kan tage besøget uden advarsler', () => {
        const b = board([task({ startTime: '09:00', endTime: '11:00' })]);
        expect(visit(b).availableEmployeeIds).toEqual(['e1', 'e2']);
    });

    it('advarer, men blokerer ikke, når besøget løfter medarbejderen over grænsen', () => {
        const b = board([task({ startTime: '09:00' })], [anna, bo], { monthTasks: [earlier(['e1'], 179)] });
        expect(visit(b).hourWarnings).toEqual({ e1: 'Anna Holm kommer op på 181 t i december. Grænsen er 180 t' });
        expect(visit(b).conflicts).toEqual({});
        expect(visit(b).availableEmployeeIds).toEqual(['e2']);
    });
});

describe('tidsaksen', () => {
    const lanesOf = (b, day = 0) => Object.fromEntries(b.days[day].visits.map(v => [v.id, [v.lane, v.lanes]]));

    it('lægger besøg, der overlapper, side om side', () => {
        const b = board([
            task({ id: 'a', startTime: '09:00', endTime: '11:00' }),
            task({ id: 'b', startTime: '10:00', endTime: '12:00' }),
            task({ id: 'c', startTime: '13:00', endTime: '14:00' }),
        ]);
        expect(lanesOf(b)).toEqual({ a: [0, 2], b: [1, 2], c: [0, 1] });
    });

    it('genbruger en bane, når et besøg slutter, før det næste starter', () => {
        const cards = layoutDay([
            { id: 'a', startTime: '08:00', endTime: '12:00' },
            { id: 'b', startTime: '08:00', endTime: '09:00' },
            { id: 'c', startTime: '09:00', endTime: '10:00' },
        ]);
        expect(cards.map(c => [c.id, c.lane, c.lanes])).toEqual([['a', 0, 2], ['b', 1, 2], ['c', 1, 2]]);
    });

    it('viser 06–20 og udvides, når et besøg ligger uden for', () => {
        expect(board([task({ startTime: '09:00', endTime: '10:00' })]).axis).toEqual({ fromHour: 6, toHour: 20 });
        expect(board([task({ startTime: '05:30', expectedMinutes: 945 })]).axis).toEqual({ fromHour: 5, toHour: 22 });
    });

    it('markerer besøg uden medarbejder og besøg med konflikt', () => {
        const b = board([
            task({ id: 'tom' }),
            task({ id: 'konflikt', employeeIds: ['e1'], startTime: '15:00', endTime: '17:00' }),
            task({ id: 'samtidig', employeeIds: ['e1'], startTime: '16:00', endTime: '18:00' }),
            task({ id: 'fin', employeeIds: ['e2'], startTime: '09:00', endTime: '10:00' }),
        ]);
        expect([visit(b, 'tom').status, visit(b, 'konflikt').status, visit(b, 'fin').status]).toEqual(['unstaffed', 'warn', 'ok']);
    });
});

describe('konflikter og forslag', () => {
    it('fortæller hvorfor en medarbejder ikke kan tage besøget', () => {
        const b = board([
            task({ id: 't1', employeeIds: ['e2'], startTime: '09:00', endTime: '11:00', customerName: 'Hallens Butik' }),
            task({ id: 't2', startTime: '10:00', endTime: '12:00' }),
        ]);
        expect(visit(b, 't2').conflicts).toEqual({ e2: 'Overlapper med Hallens Butik' });
    });

    it('foreslår ledige først, med færrest timer i måneden øverst, og optagede sidst', () => {
        const cille = { id: 'e3', fullName: 'Cille Dam' };
        const b = board([
            task({ id: 't0', employeeIds: ['e3'], startTime: '08:00', endTime: '10:00', customerName: 'Hallens Butik' }),
            task({ startTime: '09:00', endTime: '11:00' }),
        ], [anna, bo, cille], { monthTasks: [earlier(['e1'], 40), earlier(['e2'], 20)] });
        const { proposal, choices } = suggestionsFor(b, 't1');
        expect(proposal).toMatchObject({ id: 'e2', monthMinutes: 20 * 60, monthLabel: 'december', hourWarning: null });
        expect(choices.map(c => [c.id, c.conflict])).toEqual([['e1', null], ['e3', 'Overlapper med Hallens Butik']]);
    });

    it('lister en over timegrænsen i "Vælg selv" med advarslen', () => {
        const b = board([task({ startTime: '09:00' })], [anna, bo], { monthTasks: [earlier(['e1'], 179), earlier(['e2'], 100)] });
        const { proposal, choices } = suggestionsFor(b, 't1');
        expect(proposal).toMatchObject({ id: 'e2', monthMinutes: 100 * 60 });
        expect(choices).toEqual([expect.objectContaining({ id: 'e1', eligible: false, isOver: false, hourWarning: expect.stringContaining('181 t') })]);
    });

    it('foreslår ikke dem, der allerede er på besøget', () => {
        const b = board([task({ employeeIds: ['e1'], startTime: '09:00', endTime: '10:00' })]);
        expect(suggestionsFor(b, 't1').choices.map(c => c.id)).toEqual(['e2']);
    });
});

describe('forslag til medarbejder', () => {
    // Bygningen ligger i Sydsjælland. Anna og Bo arbejder der; Fie arbejder på Fyn.
    const inArea = (employee, ...areas) => ({ ...employee, employment: { ...employee.employment, areas } });
    const annaSj = inArea(anna, 'sydsjaelland');
    const boSj = inArea(bo, 'sydsjaelland');
    const fieFyn = { id: 'e3', fullName: 'Fie Fyn', employment: { areas: ['fyn'] } };
    const sjTask = (over = {}) => task({ startTime: '09:00', area: 'sydsjaelland', customerId: 'c1', ...over });
    const suggest = (tasks, employees, rejected, monthTasks = []) =>
        suggestionsFor(board(tasks, employees, { monthTasks }), 't1', rejected);

    it('foreslår kun medarbejdere fra bygningens område', () => {
        const { proposal, choices } = suggest([sjTask()], [fieFyn, annaSj]);
        expect(proposal.id).toBe('e1');
        expect(choices.find(c => c.id === 'e3')).toMatchObject({ eligible: false, reason: 'Uden for område (Sydsjælland)' });
    });

    it('stiller ingen krav om område, når bygningens område er ukendt', () => {
        expect(suggest([sjTask({ area: null })], [fieFyn]).proposal.id).toBe('e3');
    });

    it('foreslår ikke en medarbejder, der er optaget på tidspunktet', () => {
        const optaget = sjTask({ id: 't0', employeeIds: ['e2'], customerName: 'Hallens Butik' });
        expect(suggest([optaget, sjTask()], [boSj]).noProposalText).toBe('Ingen ledig medarbejder i Sydsjælland.');
    });

    it('foreslår ikke en medarbejder, der ville komme over timegrænsen', () => {
        const { proposal, choices } = suggest([sjTask()], [annaSj, boSj], [], [earlier(['e1'], 179)]);
        expect(proposal.id).toBe('e2');
        expect(choices.find(c => c.id === 'e1').reason).toBe('Anna Holm kommer op på 181 t i december. Grænsen er 180 t');
    });

    it('foretrækker en medarbejder, der har været hos kunden før, frem for færrest timer', () => {
        const annaKender = { ...annaSj, knownCustomerIds: ['c1'] };
        expect(suggest([sjTask()], [annaKender, boSj], [], [earlier(['e1'], 20)]).proposal.id).toBe('e1');
    });

    it('vælger færrest timer i måneden og derefter navnet', () => {
        expect(suggest([sjTask()], [annaSj, boSj], [], [earlier(['e1'], 10)]).proposal.id).toBe('e2');
        const lige = { ...boSj, id: 'e4', fullName: 'Asger Andersen' };
        expect(suggest([sjTask()], [boSj, lige]).proposal.fullName).toBe('Asger Andersen');
    });

    it('begrunder forslaget med ledighed, område og kendskab til kunden', () => {
        const annaKender = { ...annaSj, knownCustomerIds: ['c1'] };
        expect(suggest([sjTask()], [annaKender]).proposal.reason).toBe('Ledig, Sydsjælland, kender kunden');
    });

    it('viser det næstbedste forslag, når det bedste afvises', () => {
        const { proposal, otherCount, rejectedIds } = suggest([sjTask()], [annaSj, boSj], ['e2']);
        expect(proposal.id).toBe('e1');
        expect(otherCount).toBe(0);
        expect(rejectedIds).toEqual(['e2']);
        expect(suggest([sjTask()], [annaSj, boSj]).otherCount).toBe(1);
    });

    it('lader en afvist stå i "Vælg selv", så den stadig kan vælges', () => {
        expect(suggest([sjTask()], [annaSj, boSj], ['e2']).choices.map(c => c.id)).toEqual(['e2']);
    });

    it('siger det, når alle forslag er afvist', () => {
        const result = suggest([sjTask()], [annaSj, boSj], ['e1', 'e2']);
        expect(result.proposal).toBeNull();
        expect(result.noProposalText).toBe('Du har afvist alle forslag.');
    });

    it('ignorerer afviste id\'er, der ikke er medarbejdere på tavlen', () => {
        expect(suggest([sjTask()], [annaSj], ['ukendt']).rejectedIds).toEqual([]);
    });

    it('giver intet forslag, når ingen i området er ledige, og siger hvorfor', () => {
        const result = suggest([sjTask()], [fieFyn]);
        expect(result.proposal).toBeNull();
        expect(result.noProposalText).toBe('Ingen ledig medarbejder i Sydsjælland.');
    });

    it('foreslår ikke flere, når besøget er bemandet uden mangler', () => {
        const result = suggest([sjTask({ employeeIds: ['e1'] })], [annaSj, boSj]);
        expect(result.proposal).toBeNull();
        expect(result.noProposalText).toBeNull();
        expect(result.choices.map(c => c.id)).toEqual(['e2']);
    });

    it('viser forslaget på kortet for et ubemandet besøg', () => {
        expect(visit(board([sjTask()], [annaSj, boSj])).suggestedName).toBe('Anna Holm');
        expect(visit(board([sjTask()], [fieFyn])).suggestedName).toBeNull();
    });

    it('advarer, men tillader, når en medarbejder fra et andet område sættes på', () => {
        const b = board([sjTask({ employeeIds: ['e3'] })], [fieFyn]);
        expect(visit(b).employees[0].warnings).toEqual(['Uden for område (Sydsjælland)']);
        expect(visit(b).status).toBe('warn');
        expect(warningsFor(b, 't1', 'e3')).toEqual(['Uden for område (Sydsjælland)']);
        expect(visit(b).conflicts).toEqual({});
    });

    it('lister medarbejdere fra andre områder i "Vælg selv" med markering', () => {
        const fie = suggest([sjTask()], [annaSj, fieFyn]).choices.find(c => c.id === 'e3');
        expect(fie).toMatchObject({ eligible: false, conflict: null, reason: 'Uden for område (Sydsjælland)' });
    });

    it('matcher en medarbejder med en ældre områdenøgle', () => {
        const annaNaestved = inArea(anna, 'naestved');
        expect(suggest([sjTask()], [annaNaestved]).proposal.id).toBe('e1');
    });

    it('foreslår et besøg uden tidspunkt efter medarbejderens andre besøg den dag', () => {
        const formiddag = sjTask({ id: 't0', startTime: '08:00', expectedMinutes: 120, employeeIds: ['e2'], locationId: 'l2', customerName: 'Hallens Butik' });
        const b = board([formiddag, sjTask({ startTime: null, expectedMinutes: 120 })], [boSj]);
        expect(suggestionsFor(b, 't1').proposal.id).toBe('e2');
        expect(visit(b).availableEmployeeIds).toEqual(['e2']);
    });

    it('foreslår ikke en medarbejder før startdatoen', () => {
        const nyAnna = { ...annaSj, employment: { ...annaSj.employment, startDate: d('2026-12-08') } };
        const b = board([sjTask()], [nyAnna]);
        expect(suggestionsFor(b, 't1').proposal).toBeNull();
        expect(suggestionsFor(b, 't1').choices[0]).toMatchObject({ eligible: false, reason: 'Starter først 2026-12-08' });
        expect(visit(b).availableEmployeeIds).toEqual([]);
    });

    it('foreslår en medarbejder fra startdatoen', () => {
        const nyAnna = { ...annaSj, employment: { ...annaSj.employment, startDate: d('2026-12-07') } };
        expect(suggest([sjTask()], [nyAnna]).proposal.id).toBe('e1');
    });
});

describe('kompetencer på besøget', () => {
    const cleaning = { id: 's1', name: 'Hovedrengøring' };
    const windows = { id: 's2', name: 'Vinduer' };
    const withSkills = (employee, ...skills) => ({ ...employee, skillIds: skills.map(s => s.id) });
    const cleo = { id: 'e3', fullName: 'Cleo Clausen' };
    const skillTask = (requiredSkills, over = {}) => task({ startTime: '09:00', requiredSkills, ...over });
    const inAreaOstsjaelland = (employee) => ({ ...employee, employment: { ...employee.employment, areas: ['ostsjaelland'] } });

    it('foreslår ikke en medarbejder uden den krævede kompetence', () => {
        const b = board([skillTask([cleaning])], [withSkills(anna, cleaning), bo]);
        const { proposal, choices } = suggestionsFor(b, 't1');
        expect(proposal).toMatchObject({ id: 'e1', reason: 'Ledig, har Hovedrengøring' });
        expect(choices[0]).toMatchObject({ id: 'e2', eligible: false, reason: 'Mangler kompetence: Hovedrengøring' });
    });

    it('viser de matchede kompetencer på forslaget', () => {
        const b = board([skillTask([cleaning])], [withSkills(anna, cleaning), bo]);
        const { proposal } = suggestionsFor(b, 't1');
        expect(proposal).toMatchObject({ id: 'e1', matchedSkills: ['Hovedrengøring'] });
    });

    it('giver intet forslag, når ingen har kompetencen', () => {
        const b = board([skillTask([cleaning], { area: 'ostsjaelland' })], [inAreaOstsjaelland(bo)]);
        expect(suggestionsFor(b, 't1').noProposalText).toBe('Ingen ledig medarbejder i Østsjælland med Hovedrengøring.');
    });

    it('advarer ikke, når én af to medarbejdere har kompetencen', () => {
        const b = board([skillTask([cleaning], { employeeIds: ['e1', 'e2'] })], [withSkills(anna, cleaning), bo]);
        expect(visit(b)).toMatchObject({ missingSkills: [], warnings: [], status: 'ok', needsStaff: false });
    });

    it('kræver ikke kompetencen af en ekstra medarbejder, når den allerede er dækket', () => {
        const b = board([skillTask([cleaning], { employeeIds: ['e1'] })], [withSkills(anna, cleaning), bo]);
        expect(suggestionsFor(b, 't1').choices[0]).toMatchObject({ id: 'e2', eligible: true });
    });

    it('advarer om den manglende kompetence ved delvis dækning og foreslår en, der har den', () => {
        const b = board(
            [skillTask([cleaning, windows], { employeeIds: ['e1'] })],
            [withSkills(anna, cleaning), withSkills(bo, windows), withSkills(cleo, cleaning)],
        );
        expect(visit(b)).toMatchObject({ missingSkills: [windows], warnings: ['Mangler kompetence: Vinduer'], status: 'warn', needsStaff: true });
        const { proposal, choices } = suggestionsFor(b, 't1');
        expect(proposal).toMatchObject({ id: 'e2', reason: 'Ledig, har Vinduer' });
        expect(choices.find(c => c.id === 'e3').reason).toBe('Mangler kompetence: Vinduer');
        expect(warningsFor(b, 't1', 'e1')).toEqual(['Mangler kompetence: Vinduer']);
    });

    it('advarer ikke om kompetence på et besøg uden medarbejder', () => {
        expect(visit(board([skillTask([cleaning])])).warnings).toEqual([]);
    });
});

describe('suggestTime', () => {
    it('starter kl. 07 og varer den forventede tid', () => {
        expect(suggestTime({ task: task(), sameDay: [] })).toEqual({ startTime: '07:00', endTime: '09:00' });
    });

    it('lægger besøget efter dagens sidste besøg plus køretid', () => {
        const sameDay = [task({ id: 't0', startTime: '08:00', endTime: '10:00', locationId: 'l2' })];
        expect(suggestTime({ task: task(), sameDay }).startTime).toBe(`10:${String(TRAVEL).padStart(2, '0')}`);
    });

    it('foreslår mindst 30 min, når planen mangler forventet tid', () => {
        expect(suggestTime({ task: task({ expectedMinutes: 0 }), sameDay: [] })).toEqual({ startTime: '07:00', endTime: '07:30' });
    });

    it('bruger hele den forventede tid, selv om der allerede er en på', () => {
        const withOne = task({ employeeIds: ['e2'] });
        expect(suggestTime({ task: withOne, sameDay: [] })).toEqual({ startTime: '07:00', endTime: '09:00' });
    });
});

describe('warningsFor', () => {
    it('samler overlap og timegrænsen for medarbejderen på besøget', () => {
        const b = board([
            task({ id: 't1', employeeIds: ['e1'], startTime: '09:00' }),
            task({ id: 't2', employeeIds: ['e1'], startTime: '10:00', customerName: 'Hallens Butik' }),
        ], [anna, bo], { monthTasks: [earlier(['e1'], 177)] });
        expect(warningsFor(b, 't1', 'e1')).toEqual(['Overlapper med Hallens Butik', 'Over 180 t i december']);
    });
});

describe('medarbejdere, der kender kunden', () => {
    afterEach(() => vi.restoreAllMocks());

    it('springer besøg uden gyldigt kunde-id over i stedet for at fejle', async () => {
        const aggregate = vi.spyOn(ScheduledTask, 'aggregate').mockResolvedValue([]);
        await expect(scheduledTaskRepo.findKnownEmployeesByCustomer(['undefined', 'null'])).resolves.toEqual([]);
        expect(aggregate).not.toHaveBeenCalled();
    });

    it('tæller kun besøg før datoen', async () => {
        const aggregate = vi.spyOn(ScheduledTask, 'aggregate').mockResolvedValue([]);
        await scheduledTaskRepo.findKnownEmployeesByCustomer(['000000000000000000000060', 'undefined'], monday);
        const match = aggregate.mock.calls[0][0][0].$match;
        expect(match.date).toEqual({ $lt: monday });
        expect(match.customerId.$in.map(String)).toEqual(['000000000000000000000060']);
    });
});

describe('planningBoardService', () => {
    afterEach(() => vi.restoreAllMocks());

    const id = (n) => n.toString(16).padStart(24, '0');
    const user = { _id: id(1), fullName: 'Anna Holm' };
    const scheduled = (over = {}) => ({
        _id: id(10),
        planId: id(30),
        date: monday,
        startTime: null,
        endTime: null,
        expectedMinutes: 120,
        employeeIds: [],
        locationId: { _id: id(20), name: 'Hovedkontor' },
        customerId: { _id: id(60), customerName: 'Roskilde Tech' },
        ...over,
    });

    function mockWeek(tasks, { users = [user], monthTasks = tasks } = {}) {
        vi.spyOn(userRepo, 'findPlannableEmployees').mockResolvedValue(users);
        vi.spyOn(scheduledTaskRepo, 'findForBoard').mockResolvedValue(tasks);
        vi.spyOn(scheduledTaskRepo, 'findKnownEmployeesByCustomer').mockResolvedValue([]);
        vi.spyOn(scheduledTaskRepo, 'findForHours').mockResolvedValue(monthTasks);
        vi.spyOn(systemSettingsRepo, 'getSettings').mockResolvedValue({ monthlyHourLimit: 180 });
    }

    it('sætter medarbejderen på besøget og foreslår et tidspunkt, når der ikke er et', async () => {
        mockWeek([scheduled()]);
        const add = vi.spyOn(scheduledTaskRepo, 'addEmployee').mockResolvedValue({});

        await planningBoardService.assignEmployee({ weekStart: monday, taskId: id(10), employeeId: id(1) });

        expect(add).toHaveBeenCalledWith(id(10), id(1), { startTime: '07:00', endTime: '09:00' });
    });

    it('henter hele månedens besøg til timerne, også når ugen går over et månedsskifte', async () => {
        mockWeek([]);

        await planningBoardService.getBoard(d('2026-11-30'));

        expect(scheduledTaskRepo.findForHours).toHaveBeenCalledWith(d('2026-11-01'), d('2026-12-31'));
    });

    it('sætter en medarbejder over timegrænsen på og giver en advarsel', async () => {
        const before = [{ date: d('2026-12-01'), expectedMinutes: 179 * 60, employeeIds: [id(1)] }];
        mockWeek([scheduled({ startTime: '09:00' })], { monthTasks: before });
        const add = vi.spyOn(scheduledTaskRepo, 'addEmployee').mockImplementation(async () => {
            // Efter gem står medarbejderen på besøget
            scheduledTaskRepo.findForHours.mockResolvedValue([...before, { date: monday, expectedMinutes: 120, employeeIds: [id(1)] }]);
            scheduledTaskRepo.findForBoard.mockResolvedValue([scheduled({ startTime: '09:00', employeeIds: [id(1)] })]);
        });

        const { warnings } = await planningBoardService.assignEmployee({ weekStart: monday, taskId: id(10), employeeId: id(1) });

        expect(add).toHaveBeenCalled();
        expect(warnings).toEqual(['Over 180 t i december']);
    });

    it('beholder besøgets tidspunkt og dag, når der kommer en medarbejder mere på', async () => {
        mockWeek([scheduled({ startTime: '14:00', endTime: '16:00', employeeIds: [id(2)] })]);
        const add = vi.spyOn(scheduledTaskRepo, 'addEmployee').mockResolvedValue({});

        await planningBoardService.assignEmployee({ weekStart: monday, taskId: id(10), employeeId: id(1) });

        expect(add).toHaveBeenCalledWith(id(10), id(1), null);
    });

    it('afviser en medarbejder, der ikke er på tavlen', async () => {
        mockWeek([scheduled()]);
        const add = vi.spyOn(scheduledTaskRepo, 'addEmployee');

        await expect(planningBoardService.assignEmployee({ weekStart: monday, taskId: id(10), employeeId: id(9) }))
            .rejects.toMatchObject({ isUserError: true });
        expect(add).not.toHaveBeenCalled();
    });

    it('afviser en medarbejder, der er optaget på samme tid, med grunden', async () => {
        mockWeek([
            scheduled({ _id: id(11), startTime: '09:00', endTime: '11:00', employeeIds: [id(1)], customerId: { _id: id(61), customerName: 'Hallens Butik' } }),
            scheduled({ startTime: '10:00', endTime: '12:00' }),
        ]);
        const add = vi.spyOn(scheduledTaskRepo, 'addEmployee');

        await expect(planningBoardService.assignEmployee({ weekStart: monday, taskId: id(10), employeeId: id(1) }))
            .rejects.toMatchObject({ status: 409, message: 'Anna Holm kan ikke tage besøget: overlapper med Hallens Butik.' });
        expect(add).not.toHaveBeenCalled();
    });

    it('regner sluttiden ud fra besøgets opgaver: 07:00 giver 07–09:30, 10:00 giver 10–12:30', async () => {
        mockWeek([scheduled({ expectedMinutes: 150 })]);
        const update = vi.spyOn(scheduledTaskRepo, 'reschedule').mockResolvedValue({});

        await planningBoardService.reschedule({ weekStart: monday, taskId: id(10), date: monday, startTime: '07:00' });
        await planningBoardService.reschedule({ weekStart: monday, taskId: id(10), date: monday, startTime: '10:00' });

        expect(update).toHaveBeenNthCalledWith(1, id(10), { date: monday, startTime: '07:00', endTime: '09:30' });
        expect(update).toHaveBeenNthCalledWith(2, id(10), { date: monday, startTime: '10:00', endTime: '12:30' });
    });

    it('giver en forståelig fejl, når planen allerede har et besøg på den nye dato', async () => {
        mockWeek([scheduled()]);
        vi.spyOn(scheduledTaskRepo, 'reschedule').mockRejectedValue({ code: 11000 });

        await expect(planningBoardService.reschedule({ weekStart: monday, taskId: id(10), date: d('2026-12-08'), startTime: '09:00', endTime: '10:00' }))
            .rejects.toMatchObject({ isUserError: true, status: 409 });
    });

    it('fortæller hvor besøget er flyttet hen, når det forlader ugen', async () => {
        mockWeek([scheduled()]);
        vi.spyOn(scheduledTaskRepo, 'reschedule').mockResolvedValue({});

        const { notice } = await planningBoardService.reschedule({ weekStart: monday, taskId: id(10), date: d('2026-12-15'), startTime: '09:00', endTime: '10:00' });

        expect(notice).toBe('Besøget er flyttet til tirsdag 15. december.');
    });

    // Planens opgavelinjer: ugentligt på de givne dage
    const planTasks = (...days) => vi.spyOn(cleaningTaskRepo, 'findActiveByPlanIds')
        .mockResolvedValue([{ frequency: 'weekly', category: 'cleaning', days }]);

    it('gør tid og medarbejdere til en fast aftale og flytter de senere besøg med', async () => {
        mockWeek([scheduled({ employeeIds: [id(1)] })]);
        planTasks('monday');
        vi.spyOn(scheduledTaskRepo, 'reschedule').mockResolvedValue({});
        vi.spyOn(fixedVisitRepo, 'findByPlanIds').mockResolvedValue([]);
        const save = vi.spyOn(fixedVisitRepo, 'save').mockResolvedValue({});
        const following = vi.spyOn(scheduledTaskRepo, 'findFollowing').mockResolvedValue([
            { _id: id(40), startTime: null, employeeIds: [], expectedMinutes: 150 },
        ]);
        const apply = vi.spyOn(scheduledTaskRepo, 'applyChanges').mockResolvedValue({ updated: 1, removed: 0 });

        const { notice } = await planningBoardService.reschedule({ weekStart: monday, taskId: id(10), date: monday, startTime: '08:00', fixedDays: ['monday'] });

        expect(save).toHaveBeenCalledWith(id(30), 'monday', { startTime: '08:00', employeeIds: [id(1)] });
        expect(following).toHaveBeenCalledWith(id(30), monday, 'monday');
        expect(apply.mock.calls[0][0].updates[0].set).toEqual({ startTime: '08:00', endTime: '10:30', employeeIds: [id(1)] });
        expect(notice).toBe('Fast hver mandag kl. 08:00 med Anna Holm. 1 senere besøg følger nu aftalen.');
    });

    it('gemmer aftalen for alle de valgte dage på én gang', async () => {
        mockWeek([scheduled({ employeeIds: [id(1)] })]);
        planTasks('monday', 'tuesday', 'thursday');
        vi.spyOn(scheduledTaskRepo, 'reschedule').mockResolvedValue({});
        vi.spyOn(fixedVisitRepo, 'findByPlanIds').mockResolvedValue([]);
        const save = vi.spyOn(fixedVisitRepo, 'save').mockResolvedValue({});
        vi.spyOn(scheduledTaskRepo, 'findFollowing').mockResolvedValue([]);
        vi.spyOn(scheduledTaskRepo, 'applyChanges').mockResolvedValue({ updated: 0, removed: 0 });

        const { notice } = await planningBoardService.reschedule({
            weekStart: monday, taskId: id(10), date: monday, startTime: '08:00', fixedDays: ['thursday', 'monday', 'tuesday'],
        });

        expect(save.mock.calls.map(c => c[1])).toEqual(['monday', 'tuesday', 'thursday']);
        expect(notice).toBe('Fast man, tirs og tors kl. 08:00 med Anna Holm.');
    });

    it('afviser en dag, planen ikke har besøg på', async () => {
        mockWeek([scheduled()]);
        planTasks('monday');

        await expect(planningBoardService.reschedule({ weekStart: monday, taskId: id(10), date: monday, startTime: '08:00', fixedDays: ['monday', 'saturday'] }))
            .rejects.toMatchObject({ message: 'Planen har ikke besøg hver lørdag.' });
    });

    it('stopper aftalen på de dage, der ikke længere er valgt', async () => {
        mockWeek([scheduled({ employeeIds: [id(1)] })]);
        planTasks('monday', 'tuesday');
        vi.spyOn(scheduledTaskRepo, 'reschedule').mockResolvedValue({});
        const old = { startTime: '08:00', employeeIds: [id(1)] };
        vi.spyOn(fixedVisitRepo, 'findByPlanIds').mockResolvedValue([{ ...old, day: 'monday' }, { ...old, day: 'tuesday' }]);
        vi.spyOn(fixedVisitRepo, 'save').mockResolvedValue({});
        const remove = vi.spyOn(fixedVisitRepo, 'remove').mockResolvedValue({});
        vi.spyOn(scheduledTaskRepo, 'findFollowing').mockResolvedValue([]);
        vi.spyOn(scheduledTaskRepo, 'applyChanges').mockResolvedValue({ updated: 0, removed: 0 });

        const { notice } = await planningBoardService.reschedule({ weekStart: monday, taskId: id(10), date: monday, startTime: '09:00', fixedDays: ['monday'] });

        expect(remove).toHaveBeenCalledWith(id(30), 'tuesday');
        expect(notice).toBe('Fast hver mandag kl. 09:00 med Anna Holm. Aftalen gælder ikke længere hver tirsdag.');
    });

    it('gør ikke tidspunktet fast, når besøget samtidig flyttes til en anden dag', async () => {
        mockWeek([scheduled()]);
        const update = vi.spyOn(scheduledTaskRepo, 'reschedule');

        await expect(planningBoardService.reschedule({ weekStart: monday, taskId: id(10), date: d('2026-12-08'), startTime: '07:00', fixedDays: ['tuesday'] }))
            .rejects.toMatchObject({ isUserError: true });
        expect(update).not.toHaveBeenCalled();
    });

    it('stopper hele aftalen og rydder de senere besøg, der fulgte den', async () => {
        mockWeek([scheduled()]);
        const rule = { startTime: '07:00', employeeIds: [id(1)] };
        vi.spyOn(fixedVisitRepo, 'findByPlanIds').mockResolvedValue([
            { ...rule, day: 'monday' }, { ...rule, day: 'tuesday' }, { ...rule, day: 'wednesday' },
            { startTime: '10:00', employeeIds: [], day: 'friday' },
        ]);
        const remove = vi.spyOn(fixedVisitRepo, 'remove').mockResolvedValue({});
        vi.spyOn(scheduledTaskRepo, 'findFollowing').mockResolvedValue([
            { _id: id(40), startTime: '07:00', employeeIds: [id(1)], expectedMinutes: 150 },
            { _id: id(41), startTime: '09:00', employeeIds: [id(1)], expectedMinutes: 150 },
        ]);
        const apply = vi.spyOn(scheduledTaskRepo, 'applyChanges').mockResolvedValue({ updated: 1, removed: 0 });

        const { notice } = await planningBoardService.stopFixed({ weekStart: monday, taskId: id(10) });

        expect(remove.mock.calls.map(c => c[1])).toEqual(['monday', 'tuesday', 'wednesday']);
        expect(apply.mock.calls[0][0].updates.map(u => u.id)).toEqual([id(40)]);
        expect(notice).toBe('Den faste aftale man–ons er stoppet. 3 senere besøg mangler nu tid og medarbejder.');
    });

    describe('forslag og kompetencer', () => {
        const bo2 = { _id: id(2), fullName: 'Bo Berg', employment: { ...bo.employment, areas: ['ostsjaelland'] }, skills: [id(70)] };
        const annaOstsjaelland = { ...user, employment: { ...user.employment, areas: ['ostsjaelland'] } };
        const inOstsjaelland = { _id: id(20), name: 'Hovedkontor', address: 'Algade 1, 4000 Roskilde' };
        const skill = (n, name) => ({ _id: id(n), name });

        it('henter besøgets kompetencer fra opgaveskabelonerne, hver kun én gang', async () => {
            mockWeek([scheduled({ tasks: [{ cleaningTaskId: id(50) }, { cleaningTaskId: id(51) }] })]);
            const lookup = vi.spyOn(cleaningTaskRepo, 'findWithTemplateSkills').mockResolvedValue([
                { _id: id(50), templateId: { skills: [skill(70, 'Hovedrengøring')] } },
                { _id: id(51), templateId: { skills: [skill(70, 'Hovedrengøring'), skill(71, 'Vinduer')] } },
            ]);

            const b = await planningBoardService.getBoard(monday);

            expect(lookup).toHaveBeenCalledWith([id(50), id(51)]);
            expect(visit(b, id(10)).requiredSkills).toEqual([{ id: id(70), name: 'Hovedrengøring' }, { id: id(71), name: 'Vinduer' }]);
        });

        it('finder bygningens område ud fra postnummeret eller adressen', async () => {
            mockWeek([
                scheduled({ locationId: { ...inOstsjaelland, postalCode: '5000' } }),
                scheduled({ _id: id(11), locationId: inOstsjaelland }),
            ]);

            const b = await planningBoardService.getBoard(monday);

            expect(visit(b, id(10)).areaLabel).toBe('Fyn');
            expect(visit(b, id(11)).areaLabel).toBe('Østsjælland');
        });

        it('foreslår den, der har været hos kunden før', async () => {
            mockWeek([scheduled({ startTime: '09:00', locationId: inOstsjaelland })], { users: [annaOstsjaelland, bo2] });
            scheduledTaskRepo.findKnownEmployeesByCustomer.mockResolvedValue([{ customerId: id(60), employeeIds: [id(1)] }]);

            const b = await planningBoardService.getBoard(monday);

            expect(scheduledTaskRepo.findKnownEmployeesByCustomer).toHaveBeenCalledWith([id(60)]);
            expect(visit(b, id(10)).suggestedName).toBe('Anna Holm');
        });

        it('viser det næstbedste forslag i panelet, når det bedste er afvist', async () => {
            mockWeek([scheduled({ startTime: '09:00', locationId: inOstsjaelland })], { users: [annaOstsjaelland, bo2] });
            vi.spyOn(scheduledTaskRepo, 'findByIdWithDetails').mockResolvedValue({ ...scheduled(), planId: { _id: id(30), name: 'Plan' } });
            vi.spyOn(fixedVisitRepo, 'findByPlanIds').mockResolvedValue([]);
            vi.spyOn(cleaningTaskRepo, 'findActiveByPlanIds').mockResolvedValue([]);
            const b = await planningBoardService.getBoard(monday);

            const panel = await planningBoardService.getVisitPanel(b, id(10), [id(2)]);

            expect(panel.proposal).toMatchObject({ id: id(1), reason: 'Ledig, Østsjælland' });
            expect(panel.rejectedIds).toEqual([id(2)]);
            expect(panel.areaLabel).toBe('Østsjælland');
        });

        it('sætter en medarbejder fra et andet område på med en advarsel', async () => {
            const fynUser = { ...user, employment: { ...user.employment, areas: ['fyn'] } };
            const before = scheduled({ startTime: '09:00', locationId: inOstsjaelland });
            mockWeek([before], { users: [fynUser] });
            scheduledTaskRepo.findForBoard.mockResolvedValueOnce([before]).mockResolvedValueOnce([{ ...before, employeeIds: [id(1)] }]);
            const add = vi.spyOn(scheduledTaskRepo, 'addEmployee').mockResolvedValue({});

            const { warnings } = await planningBoardService.assignEmployee({ weekStart: monday, taskId: id(10), employeeId: id(1) });

            expect(add).toHaveBeenCalled();
            expect(warnings).toEqual(['Uden for område (Østsjælland)']);
        });

        it('sætter aldrig nogen på besøget af sig selv, når tavlen og panelet vises', async () => {
            mockWeek([scheduled({ startTime: '09:00' })], { users: [annaOstsjaelland] });
            vi.spyOn(scheduledTaskRepo, 'findByIdWithDetails').mockResolvedValue({ ...scheduled(), planId: { _id: id(30) } });
            vi.spyOn(fixedVisitRepo, 'findByPlanIds').mockResolvedValue([]);
            vi.spyOn(cleaningTaskRepo, 'findActiveByPlanIds').mockResolvedValue([]);
            const add = vi.spyOn(scheduledTaskRepo, 'addEmployee');

            const panel = await planningBoardService.getVisitPanel(await planningBoardService.getBoard(monday), id(10));

            expect(panel.proposal.id).toBe(id(1));
            expect(add).not.toHaveBeenCalled();
        });
    });
});
