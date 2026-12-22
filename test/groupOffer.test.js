import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
const customerGroupService = require('../src/services/customerGroupService');
const offerRepo = require('../src/data/offerRepo');
const offerService = require('../src/services/offerService');
const contractService = require('../src/services/contractService');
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

describe('visning af et samlet tilbud', () => {
    const offer = (name, { discountPercent = 10, hourlyRate = 300, ...overrides } = {}) => ({
        planId: `plan-${name}`, customerId: 'customer-1', status: 'sent',
        createdAt: new Date('2026-12-22'), signatureTokenExpiresAt: new Date(Date.now() + 100000),
        snapshot: {
            plan: {
                subtotalBeforeDiscount: 1000, discountPercent, environmentalFeePercent: 2, hourlyRate,
                environmentalFeeAmount: 18, totalMonthlyPrice: 918, paymentTermsLabel: 'Netto 30 dage',
            },
            location: { name, address: 'Vej 1, 4700 Næstved' },
            customer: { name: 'Firma A/S' }, sender: {}, consumables: [], signatureLink: 'https://link',
            tasks: [
                { name: 'Gulv', roomName: 'Kontor', category: 'daily', frequency: 'weekly', days: ['monday'] },
                { name: 'Borde', roomName: 'Kontor', category: 'daily', frequency: 'weekly', days: ['tuesday'] },
                { name: 'Vinduer', roomName: 'Gang', category: 'other', frequency: 'adHoc', isAddOn: true },
            ],
        },
        ...overrides,
    });
    const groupOf = (...offers) => {
        vi.spyOn(offerRepo, 'findByGroupId').mockResolvedValue(offers);
        return groupOfferService.getGroupOffer('group-1');
    };

    afterEach(() => vi.restoreAllMocks());

    it('viser dage, lokaler og pris med og uden rabat for hver bygning', async () => {
        const { buildings } = await groupOf(offer('Lager'), offer('Butik'));

        expect(buildings.map(b => b.name)).toEqual(['Butik', 'Lager']);
        expect(buildings[0]).toMatchObject({
            operatingDays: 'mandag til tirsdag', roomCount: 2, monthlyPrice: 918, priceWithoutDiscount: 1020,
        });
        expect(buildings[0].addOns.map(task => task.name)).toEqual(['Vinduer']);
    });

    it('lægger priserne sammen', async () => {
        const { totals } = await groupOf(offer('A'), offer('B'));

        expect(totals).toEqual({ monthlyPrice: 1836, priceWithoutDiscount: 2040, environmentalFeeAmount: 36, hasDiscount: true, hourlyRates: [{ hourlyRate: 300, buildingNames: ['A', 'B'] }] });
    });

    it('samler bygninger med samme timepris', async () => {
        const { totals } = await groupOf(offer('A 10'), offer('A 2'), offer('B', { hourlyRate: 320 }));

        expect(totals.hourlyRates).toEqual([
            { hourlyRate: 300, buildingNames: ['A 2', 'A 10'] },
            { hourlyRate: 320, buildingNames: ['B'] },
        ]);
    });

    it.each([
        ['sent', {}, {}, true],
        ['accepted', { status: 'accepted' }, { status: 'accepted' }, true],
        ['sent', { status: 'accepted' }, {}, true],
        ['closed', { status: 'expired' }, { status: 'expired' }, false],
        ['timedOut', { signatureTokenExpiresAt: new Date(0) }, { signatureTokenExpiresAt: new Date(0) }, false],
    ])('har status %s ud fra tilbuddene %o og %o', async (status, first, second, canDownload) => {
        await expect(groupOf(offer('A', first), offer('B', second))).resolves.toMatchObject({ status, canDownload });
    });

    it('fejler, når det samlede tilbud ikke findes', async () => {
        await expect(groupOf()).rejects.toMatchObject({ isUserError: true, status: 404 });
    });
});

describe('accept af et samlet tilbud', () => {
    const customer = { name: 'Jens', email: 'jens@firma.test' };
    const snapshot = {
        plan: { name: 'Plan', subtotalBeforeDiscount: 1000, discountPercent: 0, environmentalFeePercent: 2, environmentalFeeAmount: 20, totalMonthlyPrice: 1020 },
        location: { name: 'Lager', address: 'Vej 1' }, tasks: [], consumables: [],
    };
    let offers;

    beforeEach(() => {
        offers = ['offer-1', 'offer-2'].map((id, index) => ({
            _id: id, planId: `plan-${index + 1}`, customerId: 'customer-1', groupId: 'group-1', snapshot,
            status: 'sent', signatureToken: 'token', signatureTokenExpiresAt: new Date(Date.now() + 100000),
        }));
        const updateSent = (matches, data) => {
            const found = offers.filter(offer => matches(offer) && offer.status === 'sent');
            found.forEach(offer => Object.assign(offer, data));
            return found;
        };

        vi.spyOn(offerRepo, 'findByGroupId').mockImplementation(async () => offers);
        vi.spyOn(offerRepo, 'findById').mockImplementation(async (id) => offers.find(offer => offer._id === id));
        vi.spyOn(offerRepo, 'updateIfSent').mockImplementation(async (id, data) => updateSent(offer => offer._id === id, data)[0] || null);
        vi.spyOn(offerRepo, 'updateSentInGroup').mockImplementation(async (_, data) => updateSent(() => true, data));
        vi.spyOn(offerRepo, 'clearGroupSignature').mockImplementation(async () => offers.forEach(offer => { offer.signatureToken = null; }));
        vi.spyOn(offerService, 'activatePlan').mockResolvedValue();
        vi.spyOn(contractService, 'generateContract').mockResolvedValue({});
        vi.spyOn(customerGroupService, 'updatePlansWithGroupDiscount').mockResolvedValue();
    });

    afterEach(() => vi.restoreAllMocks());

    it('accepterer alle bygninger og laver én kontrakt pr. bygning', async () => {
        const accepted = await groupOfferService.acceptGroupOffer('group-1', 'token', customer);

        expect(accepted).toEqual({ acceptedByName: 'Jens', buildingCount: 2 });
        expect(offers.map(offer => [offer.status, offer.acceptedByName, offer.signatureToken])).toEqual([
            ['accepted', 'Jens', null],
            ['accepted', 'Jens', null],
        ]);
        expect(offerService.activatePlan.mock.calls.map(([offer]) => offer.planId)).toEqual(['plan-1', 'plan-2']);
        expect(contractService.generateContract.mock.calls).toEqual([
            [{ planId: 'plan-1', acceptedOfferId: 'offer-1' }],
            [{ planId: 'plan-2', acceptedOfferId: 'offer-2' }],
        ]);
    });

    it('lader kunden gøre accepten færdig, hvis noget fejler undervejs', async () => {
        contractService.generateContract.mockRejectedValueOnce(new Error('databasen svarer ikke'));
        await expect(groupOfferService.acceptGroupOffer('group-1', 'token', customer)).rejects.toThrow();

        await groupOfferService.acceptGroupOffer('group-1', 'token', { name: 'En anden', email: 'x@firma.test' });

        expect(offers.map(offer => [offer.acceptedByName, offer.signatureToken])).toEqual([['Jens', null], ['Jens', null]]);
    });

    it.each([
        ['forkert token', () => 'forkert'],
        ['manglende token', () => undefined],
        ['udløbet link', () => { offers[0].signatureTokenExpiresAt = new Date(0); return 'token'; }],
        ['lukket tilbud', () => { offers[0].status = 'expired'; return 'token'; }],
        ['tilbud, der allerede er accepteret', () => { offers.forEach(offer => { offer.signatureToken = null; }); return null; }],
    ])('afviser %s', async (_, prepareToken) => {
        const token = prepareToken();

        await expect(groupOfferService.getGroupOfferToAccept('group-1', token)).resolves.toBeNull();
        await expect(groupOfferService.acceptGroupOffer('group-1', token, customer)).resolves.toBeNull();
        expect(contractService.generateContract).not.toHaveBeenCalled();
    });
});
