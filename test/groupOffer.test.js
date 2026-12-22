import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
const customerGroupService = require('../src/services/customerGroupService');
const offerService = require('../src/services/offerService');
const { validateGroupOffer } = require('../src/middlewares/validateGroupOffer');
const groupOfferService = require('../src/services/groupOfferService');

const plan = (id) => ({ _id: id, discountPercent: 5, groupDiscountPercent: 5, environmentalFeePercent: 2 });
const building = (locationId, status, basePrice, currentPlans) => ({ locationId, name: `Bygning ${locationId}`, address: 'Vej 1', status, basePrice, currentPlans });

const user = { role: 'seller' };
const terms = { paymentTerms: 'netto30', terminationNotice: 'month3' };
const create = (locationIds) =>
    groupOfferService.createGroupOffer('customer-1', { locationIds, terms, sender: { fullName: 'Anna' }, user });

describe('valg af bygninger til samlet tilbud', () => {
    beforeEach(() => {
        vi.spyOn(customerGroupService, 'getCustomerPage').mockResolvedValue({
            customer: { _id: 'customer-1' },
            overview: {
                groupDiscountPercent: 10,
                buildings: [
                    building('draft', 'draft', 1000, [plan('plan-1')]),
                    building('sent', 'offerSent', 2000, [plan('plan-2')]),
                    building('active', 'active', 3000, [plan('plan-3')]),
                    building('noPlan', 'noPlan', 0, []),
                    building('empty', 'draft', 0, [plan('plan-4')]),
                ],
            },
        });
        vi.spyOn(offerService, 'createGroupOffer').mockResolvedValue('group-1');
    });

    afterEach(() => vi.restoreAllMocks());

    it('lader kun bygninger med en færdig plan blive valgt', async () => {
        const { choices } = await groupOfferService.getGroupOfferPage('customer-1', user);

        expect(choices.filter(choice => !choice.reason).map(choice => choice.locationId)).toEqual(['draft', 'sent']);
        expect(choices.find(choice => choice.locationId === 'sent').hasSentOffer).toBe(true);
    });

    it('viser prisen med den aktuelle grupperabat', async () => {
        const { choices } = await groupOfferService.getGroupOfferPage('customer-1', user);

        expect(choices[0].monthlyPrice).toBe(918);
    });

    it('laver tilbud på planerne for de valgte bygninger', async () => {
        await expect(create(['draft', 'sent'])).resolves.toBe('group-1');

        const [plans, options] = offerService.createGroupOffer.mock.calls[0];
        expect(plans.map(p => p._id)).toEqual(['plan-1', 'plan-2']);
        expect(options).toEqual({ ...terms, sender: { fullName: 'Anna' } });
    });

    it.each([
        ['en aktiv aftale', ['draft', 'active'], 'aktiv aftale'],
        ['en bygning uden plan', ['noPlan'], 'ingen plan'],
        ['en plan uden pris', ['empty'], 'ingen pris'],
        ['en anden kundes bygning', ['draft', 'other'], 'hører ikke til kunden'],
    ])('afviser %s', async (_, locationIds, message) => {
        await expect(create(locationIds)).rejects.toMatchObject({ isUserError: true, message: expect.stringContaining(message) });

        expect(offerService.createGroupOffer).not.toHaveBeenCalled();
    });
});

describe('formularen til samlet tilbud', () => {
    const validate = (body) => {
        const req = { body };
        const next = vi.fn();
        validateGroupOffer(req, {}, next);
        return { locationIds: req.body.locationIds, error: next.mock.calls[0][0] };
    };

    it.each([
        ['én bygning', 'a', ['a']],
        ['flere bygninger uden dubletter', ['a', 'b', 'a'], ['a', 'b']],
        ['rigtig mange bygninger', { 0: 'a', 1: 'b' }, ['a', 'b']],
    ])('tager imod %s', (_, locationIds, expected) => {
        expect(validate({ ...terms, locationIds })).toEqual({ locationIds: expected, error: undefined });
    });

    it.each([
        ['ingen bygninger', { ...terms }, 'mindst én bygning'],
        ['manglende betaling', { locationIds: 'a', terminationNotice: 'month3' }, 'betalingsbetingelser'],
        ['ukendt opsigelse', { ...terms, locationIds: 'a', terminationNotice: 'toString' }, 'opsigelsesvarsel'],
    ])('afviser %s', (_, body, message) => {
        expect(validate(body).error).toMatchObject({ isUserError: true, message: expect.stringContaining(message) });
    });
});
