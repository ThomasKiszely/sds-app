const contractRepo = require("../data/contractRepo");
const cleaningPlanRepo = require("../data/cleaningPlanRepo");
const offerService = require("../services/offerService");
const pdfService = require("../services/pdfService");
const { parseAddress } = require("../utils/addressUtil");

// -----------------------------------------------------
// GENERATE CONTRACT (snapshot + DB record)
// -----------------------------------------------------
// acceptedOfferId sendes med, når kunden accepterer. Kontrakten får så tilbuddets id,
// så en accept, der bliver gentaget, aldrig kan give to kontrakter.
async function generateContract({ planId, acceptedOfferId = null, generatedBy = "system" }) {
    const existing = acceptedOfferId ? await contractRepo.findById(acceptedOfferId) : null;
    if (existing) return existing;

    const plan = await cleaningPlanRepo.findByIdWithCustomer(planId);
    if (!plan) throw new Error("Plan findes ikke");

    const offerId = acceptedOfferId || plan.offerId;
    if (!offerId) {
        throw new Error("Planen har ikke et tilbud – kan ikke oprette kontrakt");
    }

    const offer = await offerService.getOfferById(offerId);
    if (!offer) throw new Error("Tilbud findes ikke");

    const customer = plan.customerId;
    if (!customer) throw new Error("Kunde findes ikke");

    const location = plan.locationId;

    const { street, zip, city } = parseAddress(customer.customerAddress);
    const locationAddress = parseAddress(location?.address || customer.customerAddress);

    const snapshot = {
        plan: {
            ...offer.snapshot.plan
        },
        sender: offer.snapshot.sender || {},
        customer: {
            name: customer.customerName,
            email: customer.customerEmail,
            phone: customer.phoneNumber,
            cvr: customer.cvr,
            address: customer.customerAddress,
            street,
            zip,
            city,
            contactPerson: customer.contactPerson
        },
        location: {
            name: location?.name || null,
            address: location?.address || customer.customerAddress,
            street: locationAddress.street,
            zip: locationAddress.zip,
            city: locationAddress.city,
            contactPerson: location?.contactPerson || null
        },
        consumables: offer.snapshot.consumables || [],
        offerId,
        acceptedAt: offer.acceptedAt || null,
        acceptedByName: offer.acceptedByName || null,
        acceptedByEmail: offer.acceptedByEmail || null
    };

    const contract = await createOnce({
        ...(acceptedOfferId && { _id: acceptedOfferId }),
        customerId: customer._id,
        planId,
        offerId,
        generatedBy,
        snapshot,
        paymentTerms: offer.paymentTerms,
        terminationNotice: offer.terminationNotice,
        isActive: true
    });
    await contractRepo.deactivateOtherContractsForPlan(planId, contract._id);

    return contract;
}

async function createOnce(contractData) {
    try {
        return await contractRepo.create(contractData);
    } catch (error) {
        const isAlreadyCreated = error.code === 11000 && contractData._id;
        if (!isAlreadyCreated) throw error;

        return contractRepo.findById(contractData._id);
    }
}


// -----------------------------------------------------
// GENERATE PDF (on-the-fly)
// -----------------------------------------------------
async function getContractPdf(contractId) {
    const contract = await contractRepo.findById(contractId);
    if (!contract) throw new Error("Kontrakt findes ikke");

    return pdfService.generateContractPdf(contract);
}

// -----------------------------------------------------
// LIST CONTRACTS
// -----------------------------------------------------
async function listContractsForPlan(planId) {
        return contractRepo.findByPlanId(planId);
}

async function listContractsForCustomer(customerId) {
    return contractRepo.findByCustomerId(customerId);
}

async function findByPlanId(planId) {
    return contractRepo.findOneByPlanId(planId);
}

async function getContractById(contractId) {
    return contractRepo.findById(contractId);
}

module.exports = {
    generateContract,
    getContractPdf,
    listContractsForPlan,
    listContractsForCustomer,
    findByPlanId,
    getContractById
};
