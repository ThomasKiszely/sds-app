import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
const contractRepo = require('../src/data/contractRepo');
const cleaningPlanRepo = require('../src/data/cleaningPlanRepo');
const offerService = require('../src/services/offerService');
const contractService = require('../src/services/contractService');

describe('kontrakt ved accept', () => {
    beforeEach(() => {
        vi.spyOn(cleaningPlanRepo, 'findByIdWithCustomer').mockResolvedValue({
            offerId: 'newest-offer', customerId: { _id: 'customer-1', customerAddress: 'Vej 1, 4700 Næstved' },
        });
        vi.spyOn(offerService, 'getOfferById').mockImplementation(async (id) => ({ _id: id, snapshot: { plan: { name: id } } }));
        vi.spyOn(contractRepo, 'findById').mockResolvedValue(null);
        vi.spyOn(contractRepo, 'create').mockImplementation(async (data) => ({ _id: 'new-contract', ...data }));
        vi.spyOn(contractRepo, 'deactivateOtherContractsForPlan').mockResolvedValue({});
    });

    afterEach(() => vi.restoreAllMocks());

    it('bygger på det tilbud, kunden accepterede, og ikke planens nyeste', async () => {
        const contract = await contractService.generateContract({ planId: 'plan-1', acceptedOfferId: 'accepted-offer' });

        expect(contract).toMatchObject({ _id: 'accepted-offer', offerId: 'accepted-offer', snapshot: { plan: { name: 'accepted-offer' } } });
        expect(contractRepo.deactivateOtherContractsForPlan).toHaveBeenCalledWith('plan-1', 'accepted-offer');
    });

    it('laver ikke en ny kontrakt, når accepten bliver gentaget', async () => {
        contractRepo.findById.mockResolvedValue({ _id: 'accepted-offer' });

        await contractService.generateContract({ planId: 'plan-1', acceptedOfferId: 'accepted-offer' });

        expect(contractRepo.create).not.toHaveBeenCalled();
    });

    it('bruger kontrakten fra den anden, hvis to accepter kommer samtidig', async () => {
        contractRepo.create.mockRejectedValue(Object.assign(new Error('duplicate key'), { code: 11000 }));
        contractRepo.findById.mockResolvedValueOnce(null).mockResolvedValueOnce({ _id: 'accepted-offer' });

        await expect(contractService.generateContract({ planId: 'plan-1', acceptedOfferId: 'accepted-offer' })).resolves.toEqual({ _id: 'accepted-offer' });
    });

    it('bruger planens nyeste tilbud, når en kontrakt laves manuelt', async () => {
        const contract = await contractService.generateContract({ planId: 'plan-1' });

        expect(contract).toMatchObject({ _id: 'new-contract', offerId: 'newest-offer' });
    });
});
