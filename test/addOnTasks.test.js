import { describe, it, expect, vi, beforeEach } from 'vitest';
const newPlanDraftService = require('../src/services/newPlanDraftService');
const newPlanService = require('../src/services/newPlanService');
const cleaningPlanService = require('../src/services/cleaningPlanService');
const cleaningTaskService = require('../src/services/cleaningTaskService');
const cleaningTaskTemplateService = require('../src/services/cleaningTaskTemplateService');
const cleaningTaskTemplateRepo = require('../src/data/cleaningTaskTemplateRepo');
const cleaningTaskRepo = require('../src/data/cleaningTaskRepo');
const { groupSdsTasksByRoom } = require('../src/utils/groupedUtil');

// En "ekstraopgave" (isAddOn) er en lille opgave i et lokale ud over bundlen
// (daglig, gulv og inventar). Den tæller med i prisen, men ikke i programkoden.

// Skabelonen "Aftørring af badekar": 10 minutter pr. styk
const bathtubTemplate = {
    _id: 'tpl-badekar',
    name: 'Aftørring af badekar',
    category: 'extra',
    unit: 'stk',
    durationPerUnit: 10,
    frequency: 'biweekly'
};

// Bundlens inventaropgave på et badeværelse
function inventoryBundleTask() {
    return {
        name: 'Inventar',
        roomName: 'Bad 1',
        category: 'inventory',
        unit: 'm2',
        amount: 10,
        durationPerUnit: 1,
        frequency: 'weekly',
        days: ['tuesday']
    };
}

// En ekstraopgave, der allerede ligger på lokalet
function bathtubAddOn() {
    return {
        name: 'Aftørring af badekar',
        roomName: 'Bad 1',
        category: 'extra',
        unit: 'stk',
        amount: 1,
        durationPerUnit: 10,
        frequency: 'biweekly',
        days: ['friday'],
        isAddOn: true
    };
}

// Kladde med ét badeværelse. Timepris 300 kr. = 5 kr. pr. minut
function bathroomDraft(tasks) {
    const draft = newPlanDraftService.initDraft({ hourlyRate: 300, environmentalFee: 4 });
    draft.rooms = [{ name: 'Bad 1', size: 10 }];
    draft.tasks = tasks;
    return draft;
}

describe('ekstraopgaver - tilføj til lokale i en kladde', () => {
    beforeEach(() => {
        vi.restoreAllMocks();
    });

    it('lægger opgaven ved siden af bundlen med mængden 1', async () => {
        vi.spyOn(cleaningTaskTemplateService, 'findTemplateById').mockResolvedValue(bathtubTemplate);
        const draft = bathroomDraft([inventoryBundleTask()]);

        await newPlanDraftService.addTaskToRoomInDraft(draft, 'Bad 1', 'tpl-badekar');

        expect(draft.tasks).toHaveLength(2);
        expect(draft.tasks[1].isAddOn).toBe(true);
        expect(draft.tasks[1].amount).toBe(1);
    });

    it('erstatter ikke bundlen, selvom kategorien er den samme', async () => {
        vi.spyOn(cleaningTaskTemplateService, 'findTemplateById').mockResolvedValue({
            ...bathtubTemplate,
            category: 'inventory'
        });
        const draft = bathroomDraft([inventoryBundleTask()]);

        await newPlanDraftService.addTaskToRoomInDraft(draft, 'Bad 1', 'tpl-badekar');

        expect(draft.tasks.map(t => t.name)).toEqual(['Inventar', 'Aftørring af badekar']);
        expect(draft.tasks[1].isAddOn).toBe(true);
    });

    it('udfylder bundlen, hvis pladsen i kategorien er ledig', async () => {
        vi.spyOn(cleaningTaskTemplateService, 'findTemplateById').mockResolvedValue({
            ...bathtubTemplate,
            category: 'inventory'
        });
        const draft = bathroomDraft([]);

        await newPlanDraftService.addTaskToRoomInDraft(draft, 'Bad 1', 'tpl-badekar');

        expect(draft.tasks[0].isAddOn).toBe(false);
        expect(draft.tasks[0].amount).toBe(10); // lokalets m²
    });

    it('regner ekstraopgavens pris med i lokalets månedspris', () => {
        const draft = bathroomDraft([bathtubAddOn()]);

        newPlanDraftService.priceAllTasks(draft);

        // 10 min x 5 kr. = 50 kr. pr. gang, hver anden uge = 50 x 2,17
        expect(draft.tasks[0].monthlyPrice).toBe(108.5);
    });
});

describe('ekstraopgaver - ændringer på hele lokalet i en kladde', () => {
    it('beholder sine dage, når lokalets dage ændres', () => {
        const draft = bathroomDraft([inventoryBundleTask(), bathtubAddOn()]);

        newPlanDraftService.setDaysForRoomInDraft(draft, 'Bad 1', ['monday']);
        newPlanDraftService.addDayToDraft(draft, 'Bad 1', null, 'wednesday');
        newPlanDraftService.removeDayFromDraft(draft, 'Bad 1', null, 'friday');

        const [bundle, addOn] = draft.tasks;
        expect(bundle.days).toEqual(['monday', 'wednesday']);
        expect(addOn.days).toEqual(['friday']);
    });

    it('beholder sin mængde, når lokalets størrelse ændres', () => {
        const draft = bathroomDraft([inventoryBundleTask(), bathtubAddOn()]);

        newPlanDraftService.updateRoomInDraft(draft, 'Bad 1', 'Bad 1', 25);

        const [bundle, addOn] = draft.tasks;
        expect(bundle.amount).toBe(25);
        expect(addOn.amount).toBe(1);
    });
});

describe('ekstraopgaver - rengøringsplanen', () => {
    // Samme kategori som bundlen, så vi kan se, at de holdes adskilt
    const tasks = [
        { ...inventoryBundleTask(), description: 'Bundlens instruktion' },
        {
            ...bathtubAddOn(),
            category: 'inventory',
            frequency: 'weekly',
            days: ['friday', 'saturday'],
            description: 'Ekstraopgavens instruktion',
            duration: 10,
            monthlyPrice: 430
        }
    ];

    it('tæller ikke med i programkoden', () => {
        const room = groupSdsTasksByRoom(tasks)['Bad 1'];

        expect(room.programCode).toBe('001'); // kun bundlens ene dag
    });

    it('vises under lokalets bemærkninger med frekvens og dage', () => {
        const room = groupSdsTasksByRoom(tasks)['Bad 1'];

        expect(room.extraNotes).toEqual(['Aftørring af badekar – Ugentlig, fredag, lørdag']);
    });

    it('tæller med i tiden pr. dag', () => {
        const totals = cleaningPlanService.buildDailyTimeTotals(groupSdsTasksByRoom(tasks));

        expect(totals.map(t => t.day)).toContain('Fredag');
        expect(totals.map(t => t.day)).toContain('Lørdag');
    });

    it('vises ikke også under "Øvrige opgaver", når den har en månedspris', () => {
        const { monthlyOtherTasks, perTimeTasks } = cleaningPlanService.categorizeOtherTasks(tasks);

        expect(monthlyOtherTasks).toEqual([]);
        expect(perTimeTasks).toEqual([]);
    });

    it('vises med pris pr. gang, når den ikke har en månedspris', () => {
        const adHocAddOn = { ...bathtubAddOn(), frequency: 'adHoc', monthlyPrice: 0 };

        const { perTimeTasks } = cleaningPlanService.categorizeOtherTasks([adHocAddOn]);

        expect(perTimeTasks).toEqual([adHocAddOn]);
    });

    it('kommer ikke med i instruktionen til programkoden', () => {
        const { inventoryDescriptions } = cleaningPlanService.extractInstructionDescriptions(tasks);

        expect(inventoryDescriptions).toEqual(['Bundlens instruktion']);
    });
});

describe('ekstraopgaver - gemte planer', () => {
    beforeEach(() => {
        vi.restoreAllMocks();
        // Ingen database: alle kald, der ville gemme noget, erstattes
        vi.spyOn(cleaningPlanService, 'recalculatePlanTotal').mockResolvedValue();
    });

    it('markerer en ny opgave som ekstraopgave', async () => {
        vi.spyOn(cleaningTaskTemplateRepo, 'findTemplateById').mockResolvedValue(bathtubTemplate);
        vi.spyOn(cleaningTaskRepo, 'findByPlanId').mockResolvedValue([inventoryBundleTask()]);
        const createSpy = vi.spyOn(cleaningTaskService, 'createCleaningTask').mockResolvedValue({});

        await newPlanService.addTaskToPlan('plan-1', { templateId: 'tpl-badekar', roomName: 'Bad 1' });

        expect(createSpy).toHaveBeenCalledWith('plan-1', expect.objectContaining({
            isAddOn: true,
            amount: 1,
            days: ['monday']
        }));
    });

    it('ændrer kun bundlen, når lokalets dage ændres', async () => {
        vi.spyOn(cleaningTaskRepo, 'findByPlanId').mockResolvedValue([
            { ...inventoryBundleTask(), _id: 'bundle' },
            { ...bathtubAddOn(), _id: 'ekstra' }
        ]);
        const updateSpy = vi.spyOn(cleaningTaskRepo, 'updateById').mockResolvedValue({});

        await newPlanService.setDaysForRoomInPlan('plan-1', { roomName: 'Bad 1', days: ['monday'] });

        expect(updateSpy).toHaveBeenCalledTimes(1);
        expect(updateSpy).toHaveBeenCalledWith('bundle', { days: ['monday'] });
    });
});
