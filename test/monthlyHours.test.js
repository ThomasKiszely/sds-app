import { describe, it, expect, vi, afterEach } from 'vitest';
const { monthRange, addMonths, parseMonthKey, monthName, hourLimitOf } = require('../src/utils/monthlyHours');
const { parseIsoDate } = require('../src/utils/scheduleRules');
const systemSettingsService = require('../src/services/systemSettingsService');
const systemSettingsRepo = require('../src/data/systemSettingsRepo');

describe('monthlyHours', () => {
    it('giver første og sidste dag i måneden som midnat UTC', () => {
        expect(monthRange('2026-12')).toEqual({ from: parseIsoDate('2026-12-01'), to: parseIsoDate('2026-12-31') });
        expect(monthRange('2028-02').to).toEqual(parseIsoDate('2028-02-29'));
    });

    it('skifter år, når måneden går forbi december eller januar', () => {
        expect(addMonths('2026-12', 1)).toBe('2027-01');
        expect(addMonths('2026-01', -1)).toBe('2025-12');
    });

    it('afviser en måned, der ikke er ÅÅÅÅ-MM', () => {
        expect(parseMonthKey('2026-13')).toBeNull();
        expect(parseMonthKey('2026-1')).toBeNull();
        expect(parseMonthKey(['2026-12'])).toBeNull();
    });

    it('navngiver måneden på dansk', () => {
        expect(monthName('2026-05')).toBe('maj');
    });

    it('bruger 180 timer, indtil admin har sat en grænse', () => {
        expect(hourLimitOf({})).toBe(180);
        expect(hourLimitOf({ monthlyHourLimit: 175 })).toBe(175);
    });
});

describe('timegrænse i systemindstillinger', () => {
    afterEach(() => vi.restoreAllMocks());

    it('gemmer en ny grænse i hele timer', async () => {
        const save = vi.spyOn(systemSettingsRepo, 'updateMonthlyHourLimit').mockResolvedValue({});
        await systemSettingsService.updateMonthlyHourLimit('175');
        expect(save).toHaveBeenCalledWith(175);
    });

    it('afviser en tom, negativ eller brudt grænse', async () => {
        const save = vi.spyOn(systemSettingsRepo, 'updateMonthlyHourLimit');
        for (const value of ['', '0', '-5', '172.5', '401']) {
            await expect(systemSettingsService.updateMonthlyHourLimit(value)).rejects.toMatchObject({ isUserError: true });
        }
        expect(save).not.toHaveBeenCalled();
    });
});
