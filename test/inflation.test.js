import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
const InflationLog = require('../src/models/InflationLog');
const CleaningPlan = require('../src/models/CleaningPlan');
const SystemSettings = require('../src/models/SystemSettings');
const cleaningPlanRepo = require('../src/data/cleaningPlanRepo');
const cleaningTaskRepo = require('../src/data/cleaningTaskRepo');
const systemSettingsRepo = require('../src/data/systemSettingsRepo');
const { runInflationAdjustment, runInflationCatchUp } = require('../src/services/inflationService');

// Databasen erstattes på modellerne, så testen også gælder, efter at kaldene er flyttet til repositories
const plan = { _id: 'plan-1', hourlyRate: 300, environmentalFeePercent: 0 };
const task = { _id: 'task-1', customPrice: 100 };

// CleaningPlan.find bruges både med og uden .sort()
function queryFor(result) {
    const query = Promise.resolve(result);
    query.sort = () => Promise.resolve(result);
    return query;
}

describe('indeksregulering', () => {
    let createLog;
    let updatePlan;
    let updateTask;
    let updateSystemRate;

    beforeEach(() => {
        vi.spyOn(console, 'log').mockImplementation(() => {});
        vi.spyOn(InflationLog, 'findOne').mockResolvedValue(null);
        vi.spyOn(InflationLog, 'exists').mockResolvedValue(null);
        createLog = vi.spyOn(InflationLog, 'create').mockResolvedValue({});
        vi.spyOn(SystemSettings, 'findOne').mockResolvedValue({ inflationRate: 0.1, hourlyRate: 400, environmentalFee: 0 });
        vi.spyOn(CleaningPlan, 'find').mockImplementation(() => queryFor([plan]));
        vi.spyOn(cleaningPlanRepo, 'findById').mockResolvedValue(plan);
        updatePlan = vi.spyOn(cleaningPlanRepo, 'updateById').mockResolvedValue({});
        vi.spyOn(cleaningTaskRepo, 'findByPlanId').mockResolvedValue([task]);
        updateTask = vi.spyOn(cleaningTaskRepo, 'updateById').mockResolvedValue({});
        updateSystemRate = vi.spyOn(systemSettingsRepo, 'updateHourlyRate').mockResolvedValue({});
    });

    afterEach(() => {
        vi.useRealTimers();
        vi.restoreAllMocks();
    });

    it('regulerer timepriser og særpriser og logger kørslen', async () => {
        await runInflationAdjustment();

        expect(updateSystemRate).toHaveBeenCalledWith(440);
        expect(updatePlan).toHaveBeenCalledWith('plan-1', { hourlyRate: 330 });
        expect(updateTask).toHaveBeenCalledWith('task-1', { customPrice: 110 });
        expect(createLog).toHaveBeenCalledWith(expect.objectContaining({ rate: 0.1 }));
    });

    it('gør ingenting, når den allerede er kørt i år', async () => {
        InflationLog.findOne.mockResolvedValue({ year: 2026 });

        await runInflationAdjustment();

        expect(updatePlan).not.toHaveBeenCalled();
        expect(createLog).not.toHaveBeenCalled();
    });

    it('fejler uden at ændre priser, når satsen mangler', async () => {
        SystemSettings.findOne.mockResolvedValue({ hourlyRate: 400 });

        await expect(runInflationAdjustment()).rejects.toThrow('Indeksreguleringen er ikke sat');
        expect(updateSystemRate).not.toHaveBeenCalled();
        expect(createLog).not.toHaveBeenCalled();
    });

    it('venter til januar, når den aldrig har kørt før', async () => {
        vi.useFakeTimers();
        vi.setSystemTime(new Date('2026-06-15T12:00:00Z'));

        await runInflationCatchUp();

        expect(updatePlan).not.toHaveBeenCalled();
        expect(createLog).not.toHaveBeenCalled();
    });
});