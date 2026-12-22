import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
const mongoose = require('mongoose');
const offerRepo = require('../src/data/offerRepo');
const locationRepo = require('../src/data/locationRepo');
const cleaningPlanRepo = require('../src/data/cleaningPlanRepo');
const cleaningTaskRepo = require('../src/data/cleaningTaskRepo');
const customerService = require('../src/services/customerService');
const customerGroupService = require('../src/services/customerGroupService');
const systemSettingsService = require('../src/services/systemSettingsService');
const offerService = require('../src/services/offerService');
const Offer = require('../src/models/Offer');
const { paymentTerms } = require('../src/utils/paymentTerms');
const { terminationNotice } = require('../src/utils/terminationNotice');

const newId = () => new mongoose.Types.ObjectId();

const customer = { customerName: 'Firma A/S', customerAddress: 'Erhvervsvej 12, 4000 Roskilde' };
const warehouse = { _id: newId(), name: 'Lager', address: 'Industrivej 8, 4600 Køge' };
const plan = {
    _id: newId(), customerId: newId(), locationId: warehouse._id, name: 'Rengøring af lager',
    hourlyRate: 300, discountPercent: 0, groupDiscountPercent: 10, environmentalFeePercent: 2,
};
const terms = {
    environmentalFeePercent: 2,
    paymentTerms: Object.keys(paymentTerms)[0],
    terminationNotice: Object.keys(terminationNotice)[0],
};

describe('tilbud', () => {
    beforeEach(() => {
        vi.spyOn(cleaningPlanRepo, 'findById').mockResolvedValue(plan);
        vi.spyOn(cleaningPlanRepo, 'updateById').mockResolvedValue({});
        vi.spyOn(cleaningTaskRepo, 'findByPlanId').mockResolvedValue([
            { name: 'Gulvvask', category: 'daily', amount: 60, durationPerUnit: 1, frequency: 'weekly', days: ['monday'] },
        ]);
        vi.spyOn(locationRepo, 'getLocationById').mockResolvedValue(warehouse);
        vi.spyOn(customerService, 'getCustomerById').mockResolvedValue(customer);
        vi.spyOn(customerService, 'getGroupDiscountPercent').mockResolvedValue(10);
        vi.spyOn(customerGroupService, 'updatePlansWithGroupDiscount').mockResolvedValue();
        vi.spyOn(cleaningPlanRepo, 'clearOffers').mockResolvedValue({});
        vi.spyOn(offerRepo, 'findSentWithGroup').mockResolvedValue([]);
        vi.spyOn(offerRepo, 'findByGroupId').mockResolvedValue([]);
        vi.spyOn(offerRepo, 'findById').mockResolvedValue(null);
        vi.spyOn(offerRepo, 'updateIfSent').mockResolvedValue({});
        vi.spyOn(systemSettingsService, 'getSettings').mockResolvedValue({ environmentalFee: 2 });
        vi.spyOn(offerRepo, 'create').mockImplementation(async (data) => data);
    });

    afterEach(() => vi.restoreAllMocks());

    it('gemmer et almindeligt tilbud på planen med sit eget accept-link', async () => {
        const offer = await offerService.createOffer(plan._id, terms);

        expect(offer.groupId).toBeNull();
        expect(offer.status).toBe('sent');
        expect(offer.snapshot.signatureLink).toContain(`/offers/${offer._id}/accept?token=${offer.signatureToken}`);
        expect(offer.signatureTokenExpiresAt).toBeGreaterThan(Date.now());
        expect(cleaningPlanRepo.updateById).toHaveBeenCalledWith(plan._id, { offerId: offer._id });
    });

    it('gemmer bygningens navn og adresse ved siden af kundens', async () => {
        const { snapshot } = await offerService.createOffer(plan._id, terms);

        expect(snapshot.location).toMatchObject({
            name: 'Lager', address: 'Industrivej 8, 4600 Køge', street: 'Industrivej 8', zip: '4600', city: 'Køge',
        });
        expect(snapshot.customer.city).toBe('Roskilde');
    });

    it('bruger kundens adresse, hvis bygningen er slettet', async () => {
        locationRepo.getLocationById.mockResolvedValue(null);

        const { snapshot } = await offerService.createOffer(plan._id, terms);

        expect(snapshot.location).toMatchObject({ name: null, address: customer.customerAddress });
    });

    it('lukker de gamle tilbud, før det nye gemmes', async () => {
        offerRepo.findSentWithGroup.mockResolvedValue([{ _id: 'old-1' }, { _id: 'old-2' }]);

        const offer = await offerService.createOffer(plan._id, terms);

        expect(offerRepo.findSentWithGroup).toHaveBeenCalledWith(plan._id);
        expect(offerRepo.updateIfSent.mock.calls.map(([id, data]) => [id, data.status, data.signatureToken])).toEqual([
            ['old-1', 'expired', null],
            ['old-2', 'expired', null],
        ]);
        expect(cleaningPlanRepo.clearOffers).toHaveBeenCalledWith(['old-1', 'old-2']);
        expect(customerGroupService.updatePlansWithGroupDiscount).toHaveBeenCalledWith(plan.customerId);
        expect(offerRepo.updateIfSent.mock.invocationCallOrder[0]).toBeLessThan(offerRepo.create.mock.invocationCallOrder[0]);
        expect(cleaningPlanRepo.updateById).toHaveBeenLastCalledWith(plan._id, { offerId: offer._id });
    });

    it('lader det gamle tilbud være, hvis det nye ikke kan laves', async () => {
        offerRepo.findSentWithGroup.mockResolvedValue([{ _id: 'old-1' }]);
        cleaningTaskRepo.findByPlanId.mockResolvedValue([]);

        await expect(offerService.createOffer(plan._id, terms)).rejects.toThrow('ingen opgaver');

        expect(offerRepo.updateIfSent).not.toHaveBeenCalled();
        expect(offerRepo.create).not.toHaveBeenCalled();
    });

    it('laver ikke et nyt tilbud på en plan, kunden har accepteret', async () => {
        cleaningPlanRepo.findById.mockResolvedValue({ ...plan, acceptedAt: new Date() });

        await expect(offerService.createOffer(plan._id, terms)).rejects.toThrow('allerede accepteret');

        expect(offerRepo.updateIfSent).not.toHaveBeenCalled();
    });

    it('lukker et samlet tilbud fra det første tilbud, så det ikke støder sammen med kundens accept', async () => {
        offerRepo.findSentWithGroup.mockResolvedValue([{ _id: 'old-2', groupId: 'group-1' }, { _id: 'old-1', groupId: 'group-1' }]);
        offerRepo.findByGroupId.mockResolvedValue([{ _id: 'old-1' }, { _id: 'old-2' }]);

        await offerService.createOffer(plan._id, terms);

        expect(offerRepo.updateIfSent.mock.calls[0][0]).toBe('old-1');
    });

    it('laver ikke et nyt tilbud, hvis kunden når at acceptere det gamle først', async () => {
        offerRepo.findSentWithGroup.mockResolvedValue([{ _id: 'old-1' }]);
        offerRepo.updateIfSent.mockResolvedValue(null);
        offerRepo.findById.mockResolvedValue({ status: 'accepted' });

        await expect(offerService.createOffer(plan._id, terms)).rejects.toMatchObject({ status: 409 });

        expect(cleaningPlanRepo.clearOffers).not.toHaveBeenCalled();
        expect(offerRepo.create).not.toHaveBeenCalled();
    });

    it('laver ikke et nyt tilbud, hvis kunden accepterer, mens det bliver bygget', async () => {
        cleaningPlanRepo.findById.mockResolvedValue({ ...plan, offerId: 'old-1' });
        offerRepo.findById.mockResolvedValueOnce({ status: 'sent' }).mockResolvedValueOnce({ status: 'accepted' });

        await expect(offerService.createOffer(plan._id, terms)).rejects.toMatchObject({ status: 409 });

        expect(offerRepo.create).not.toHaveBeenCalled();
    });

    it('accepterer kun et tilbud, der stadig er sendt', async () => {
        offerRepo.updateIfSent.mockResolvedValue(null);

        await expect(offerService.acceptOffer('old-1', { name: 'Jens', email: 'j@firma.test' })).rejects.toThrow('Kun sendte tilbud');

        expect(cleaningPlanRepo.updateById).not.toHaveBeenCalled();
    });

    it('bruger kundens aktuelle grupperabat, også når planens er forældet', async () => {
        customerService.getGroupDiscountPercent.mockResolvedValue(15);

        const { snapshot } = await offerService.createOffer(plan._id, terms);

        expect(snapshot.plan.discountPercent).toBe(15);
    });

    describe('samlet tilbud', () => {
        const otherPlan = { ...plan, _id: newId(), environmentalFeePercent: 3 };
        const savedOffers = () => offerRepo.create.mock.calls.map(([data]) => data);

        beforeEach(() => {
            cleaningPlanRepo.findById.mockImplementation(async (id) => [plan, otherPlan].find(p => p._id === id));
        });

        it('gemmer ét tilbud pr. plan med fælles link og udløb', async () => {
            const groupId = await offerService.createGroupOffer([plan, otherPlan], terms);
            const [first, second] = savedOffers();

            expect([first.planId, second.planId]).toEqual([plan._id, otherPlan._id]);
            expect([first.groupId, second.groupId]).toEqual([groupId, groupId]);
            expect(first.snapshot.signatureLink).toContain(`/offers/group/${groupId}/accept?token=${first.signatureToken}`);
            expect(second.snapshot.signatureLink).toBe(first.snapshot.signatureLink);
            expect(second.signatureTokenExpiresAt).toBe(first.signatureTokenExpiresAt);
            expect(second.snapshot.plan.environmentalFeePercent).toBe(3);
            await new Offer(first).validate();
        });

        it('gemmer og lukker intet, hvis én af planerne fejler', async () => {
            offerRepo.findSentWithGroup.mockResolvedValue([{ _id: 'old-1' }]);
            cleaningTaskRepo.findByPlanId.mockResolvedValueOnce([
                { name: 'Gulvvask', category: 'daily', amount: 60, durationPerUnit: 1, frequency: 'weekly', days: ['monday'] },
            ]).mockResolvedValueOnce([]);

            await expect(offerService.createGroupOffer([plan, otherPlan], terms)).rejects.toThrow('ingen opgaver');

            expect(offerRepo.updateIfSent).not.toHaveBeenCalled();
            expect(offerRepo.create).not.toHaveBeenCalled();
        });
    });
});
