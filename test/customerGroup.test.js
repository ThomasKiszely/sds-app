import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
const customerRepo = require('../src/data/customerRepo');
const locationRepo = require('../src/data/locationRepo');
const cleaningPlanRepo = require('../src/data/cleaningPlanRepo');
const cleaningTaskRepo = require('../src/data/cleaningTaskRepo');
const customerService = require('../src/services/customerService');
const cleaningPlanService = require('../src/services/cleaningPlanService');
const customerGroupService = require('../src/services/customerGroupService');
const locationService = require('../src/services/locationService');
const { appliedDiscountPercent, planStatus, findCurrentPlans } = require('../src/utils/customerGroup');
const { validateGroupDiscount } = require('../src/middlewares/validateGroupDiscount');

const headOffice = { _id: 'loc-1', name: 'Hovedkontor', address: 'Erhvervsvej 12, 4000 Roskilde' };
const warehouse = { _id: 'loc-2', name: 'Lager', address: 'Industrivej 8, 4600 Køge' };

const activePlan = {
    _id: 'plan-1', locationId: 'loc-1', isActive: true, offerId: 'offer-1',
    subtotalBeforeDiscount: 10000, discountPercent: 5, groupDiscountPercent: 8,
    environmentalFeePercent: 2, totalMonthlyPrice: 9384,
};
const draftPlan = {
    _id: 'plan-2', locationId: 'loc-2', isActive: false,
    subtotalBeforeDiscount: 4000, discountPercent: 0, groupDiscountPercent: 0,
    environmentalFeePercent: 2, totalMonthlyPrice: 4080,
};

describe('grupperabat', () => {
    beforeEach(() => {
        vi.spyOn(customerService, 'getCustomerById').mockResolvedValue({ _id: 'customer-1' });
        vi.spyOn(customerRepo, 'getGroupDiscountPercent').mockResolvedValue(8);
        vi.spyOn(customerRepo, 'updateCustomer').mockResolvedValue({ toObject: () => ({}) });
        vi.spyOn(locationRepo, 'getLocationsForCustomer').mockResolvedValue([headOffice, warehouse]);
        vi.spyOn(cleaningPlanRepo, 'findByLocationIds').mockResolvedValue([activePlan, draftPlan]);
        vi.spyOn(cleaningPlanRepo, 'updateById').mockResolvedValue({});
        vi.spyOn(cleaningPlanService, 'recalculatePlanTotal').mockResolvedValue();
        vi.spyOn(cleaningTaskRepo, 'findActiveByPlanIds').mockResolvedValue([
            { durationPerUnit: 1, amount: 60, frequency: 'weekly', days: ['monday', 'friday'] },
        ]);
    });

    afterEach(() => vi.restoreAllMocks());

    it('erstatter planens egen rabat i stedet for at lægge dem sammen', () => {
        expect(appliedDiscountPercent({ discountPercent: 5, groupDiscountPercent: 8 })).toBe(8);
        expect(appliedDiscountPercent({ discountPercent: 10, groupDiscountPercent: 8 })).toBe(8);
    });

    it('bruger planens egen rabat, når gruppen ingen rabat har', () => {
        expect(appliedDiscountPercent({ discountPercent: 5, groupDiscountPercent: 0 })).toBe(5);
        expect(appliedDiscountPercent({})).toBe(0);
    });

    it('viser status, priser, timer og besparelse for kundens bygninger', async () => {
        const { overview } = await customerGroupService.getCustomerPage('customer-1', { role: 'seller' });

        expect(overview.buildings.map(building => building.status)).toEqual(['active', 'draft']);
        expect(overview.activeBuildingCount).toBe(1);
        expect(overview.monthlyPrice).toBe(13464);
        expect(overview.weeklyHours).toBe(2);
        expect(overview.monthlySaving).toBe(306);
    });

    it('giver ikke planner priser eller rabat', async () => {
        const page = await customerGroupService.getCustomerPage('customer-1', { role: 'planner' });

        expect(page.overview).toBeNull();
    });

    it('retter kun kladder, når admin ændrer rabatten', async () => {
        customerRepo.getGroupDiscountPercent.mockResolvedValue(10);

        await customerGroupService.updateGroupDiscount('customer-1', 10);

        expect(customerRepo.updateCustomer).toHaveBeenCalledWith('customer-1', { groupDiscountPercent: 10 });
        expect(cleaningPlanRepo.updateById.mock.calls).toEqual([['plan-2', { groupDiscountPercent: 10 }]]);
        expect(cleaningPlanService.recalculatePlanTotal.mock.calls).toEqual([['plan-2']]);
    });

    it('afviser grupperabat til en kunde med én bygning', async () => {
        locationRepo.getLocationsForCustomer.mockResolvedValue([headOffice]);

        await expect(customerGroupService.updateGroupDiscount('customer-1', 10)).rejects.toMatchObject({ status: 400 });
        expect(customerRepo.updateCustomer).not.toHaveBeenCalled();
    });

    it('giver ingen grupperabat til en kunde med én bygning', async () => {
        locationRepo.getLocationsForCustomer.mockResolvedValue([headOffice]);

        expect(await customerService.getGroupDiscountPercent('customer-1')).toBe(0);
    });

    it('fjerner grupperabatten fra kladden, når der kun er én bygning tilbage', async () => {
        vi.spyOn(locationRepo, 'getLocationById').mockResolvedValue({ ...headOffice, customerId: 'customer-1' });
        vi.spyOn(locationRepo, 'deleteLocation').mockResolvedValue({});
        locationRepo.getLocationsForCustomer.mockResolvedValue([warehouse]);

        await locationService.deleteLocation('loc-1');

        expect(cleaningPlanRepo.updateById.mock.calls).toEqual([['plan-2', { groupDiscountPercent: 0 }]]);
        expect(cleaningPlanService.recalculatePlanTotal.mock.calls).toEqual([['plan-2']]);
    });

    it('giver kladden grupperabat, når kunden får en ny bygning', async () => {
        vi.spyOn(customerRepo, 'getCustomerById').mockResolvedValue({});
        vi.spyOn(locationRepo, 'createLocation').mockResolvedValue(headOffice);

        await locationService.createLocation('customer-1', { name: headOffice.name, address: headOffice.address });

        expect(cleaningPlanRepo.updateById.mock.calls).toEqual([['plan-2', { groupDiscountPercent: 8 }]]);
    });

    it('lader ikke sælger ændre rabatten via kundens oplysninger', async () => {
        vi.spyOn(customerRepo, 'getCustomerById').mockResolvedValue({});

        await customerService.updateCustomer('customer-1', { customerName: 'Nordvej', groupDiscountPercent: 50 });

        expect(customerRepo.updateCustomer).toHaveBeenCalledWith('customer-1', { customerName: 'Nordvej' });
    });
});

describe('planens status', () => {
    it('følger planen fra kladde til afsluttet', () => {
        expect(planStatus({ isActive: false })).toBe('draft');
        expect(planStatus({ isActive: false, offerId: 'offer-1' })).toBe('offerSent');
        expect(planStatus({ isActive: true, offerId: 'offer-1', acceptedAt: new Date() })).toBe('active');
        expect(planStatus({ isActive: false, offerId: 'offer-1', acceptedAt: new Date() })).toBe('noPlan');
    });

    it('tæller alle aktive planer, men kun det nyeste tilbud', () => {
        const newestOffer = { offerId: 'offer-2' };
        const olderOffer = { offerId: 'offer-1' };
        const active = [{ isActive: true }, { isActive: true }];

        expect(findCurrentPlans([newestOffer, ...active])).toEqual(active);
        expect(findCurrentPlans([{}, newestOffer, olderOffer])).toEqual([newestOffer]);
        expect(findCurrentPlans([])).toEqual([]);
    });
});

describe('validering af satsen', () => {
    const validate = (groupDiscountPercent) => {
        const req = { body: { groupDiscountPercent } };
        const next = vi.fn();
        validateGroupDiscount(req, {}, next);
        return { error: next.mock.calls[0][0], percent: req.body.groupDiscountPercent };
    };

    it.each(['-1', '100.1', '', undefined, 'otte'])('afviser %s', (input) => {
        expect(validate(input).error).toMatchObject({ isUserError: true, status: 400 });
    });

    it.each([['0', 0], ['7,5', 7.5], ['100', 100]])('godkender %s', (input, percent) => {
        expect(validate(input)).toEqual({ error: undefined, percent });
    });
});
