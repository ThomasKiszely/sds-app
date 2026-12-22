const offerRepo = require("../data/offerRepo");
const cleaningTaskRepo = require("../data/cleaningTaskRepo");
const cleaningPlanRepo = require("../data/cleaningPlanRepo");
const locationRepo = require("../data/locationRepo");
const customerService = require("../services/customerService");
const customerGroupService = require("../services/customerGroupService");
const { parseAddress } = require("../utils/addressUtil");
const { categoryLabels } = require("../utils/categoryEnum");
const { unitsLabels } = require("../utils/unitEnum");
const { frequencyLabels } = require("../utils/frequencyEnum");
const systemSettingsService = require("../services/systemSettingsService");
const { assertEnvironmentalFee } = require("../utils/settingsGuard");


const crypto = require("crypto");
const mongoose = require("mongoose");
require('dotenv').config();
const { userError } = require("../utils/userError");
const { categoryTypes } = require("../utils/categoryEnum");
const { calculateTaskPrice, calculateTotals } = require("../services/priceService");
const { terminationNoticeLabels } = require("../utils/terminationNotice");
const { paymentTermLabels } = require("../utils/paymentTerms");
const { appliedDiscountPercent } = require("../utils/customerGroup");

async function getOfferById(id) {
    return await offerRepo.findById(id);
}

function createSignature() {
    return {
        token: crypto.randomBytes(32).toString("hex"),
        expiresAt: Date.now() + (30 * 24 * 60 * 60 * 1000)
    };
}

function buildSignatureLink({ offerId, groupId, token }) {
    const baseUrl = process.env.BASE_URL || "https://sds-app-production-a900.up.railway.app";
    const offerPath = groupId ? `group/${groupId}` : offerId;

    return `${baseUrl}/offers/${offerPath}/accept?token=${token}`;
}

// Bygger tilbuddet uden at gemme det, så alle planer i et samlet tilbud kan tjekkes, før noget gemmes.
// Tilbud i samme gruppe deler groupId og signature.
async function buildOfferData(
    planId,
    { environmentalFeePercent, paymentTerms, terminationNotice, sender = {} },
    { groupId = null, signature = createSignature() } = {}
) {
    const plan = await cleaningPlanRepo.findById(planId);
    if (!plan) throw userError("Rengøringsplanen findes ikke");
    if (plan.acceptedAt) {
        throw userError("Kunden har allerede accepteret et tilbud på planen. Lav en ny plan for at sende et nyt tilbud.");
    }

    // Planer med et sendt tilbud følger ikke med, når grupperabatten ændres, så den aktuelle sats hentes her
    const groupDiscountPercent = await customerService.getGroupDiscountPercent(plan.customerId);
    const discountPercent = appliedDiscountPercent({ discountPercent: plan.discountPercent, groupDiscountPercent });

    const systemSettings = await systemSettingsService.getSettings();
    const envFee = assertEnvironmentalFee(environmentalFeePercent ?? systemSettings.environmentalFee);

    // Betalingsbetingelser og opsigelsesvarsel skal vælges eksplicit – ingen stille standard
    const resolvedPaymentTerms = paymentTerms || plan.paymentTerms;
    if (!resolvedPaymentTerms) {
        throw userError("Betalingsbetingelser mangler. Vælg dem under 'Avanceret' på planen, før tilbuddet oprettes.");
    }
    const resolvedTerminationNotice = terminationNotice || plan.terminationNotice;
    if (!resolvedTerminationNotice) {
        throw userError("Opsigelsesvarsel mangler. Vælg det under 'Avanceret' på planen, før tilbuddet oprettes.");
    }

    const rawTasks = await cleaningTaskRepo.findByPlanId(planId);
    if (!rawTasks || rawTasks.length === 0) {
        throw userError("Rengøringsplanen har ingen opgaver");
    }

    const hourlyRate = plan.hourlyRate;

    const customer = await customerService.getCustomerById(plan.customerId);
    const { street, zip, city } = parseAddress(customer.customerAddress);

    const location = await locationRepo.getLocationById(plan.locationId);
    const locationAddress = location?.address || customer.customerAddress;

    const enrichedTasks = rawTasks.map(t => {
        const plain = typeof t.toObject === "function" ? t.toObject() : t;
        const { monthlyPrice, pricePerTime, duration } = calculateTaskPrice(plain, hourlyRate);

        return {
            ...plain,
            monthlyPrice,
            pricePerTime,
            durationPerTask: duration
        };
    });

    const consumables = enrichedTasks.filter(t => t.category === categoryTypes.consumables);
    const normalTasks = enrichedTasks.filter(t => t.category !== categoryTypes.consumables);

    const totals = calculateTotals({
        tasks: enrichedTasks,
        discountPercent,
        environmentalFeePercent: envFee
    });

    // Tilbuddets id genereres på forhånd, så acceptlinket peger på tilbuddet (ruten slår op på offer-id)
    const offerId = new mongoose.Types.ObjectId();

    const signatureLink = buildSignatureLink({ offerId, groupId, token: signature.token });

    const snapshot = {
        offerMeta: {
            createdAt: new Date(),
            status: "sent"
        },

        plan: {
            name: plan.name,
            description: plan.description,
            hourlyRate: plan.hourlyRate,
            subtotalBeforeDiscount: totals.subtotal,
            discountPercent,
            discountAmount: totals.discountAmount,
            environmentalFeePercent: envFee,
            environmentalFeeAmount: totals.environmentalFeeAmount,
            indexRegulationPercent: plan.indexRegulationPercent,
            totalMonthlyPrice: totals.total,
            paymentTerms: resolvedPaymentTerms,
            paymentTermsLabel: paymentTermLabels[resolvedPaymentTerms],
            terminationNotice: resolvedTerminationNotice,
            terminationNoticeLabel: terminationNoticeLabels[resolvedTerminationNotice],
            createdAt: plan.createdAt,
            updatedAt: plan.updatedAt
        },

        sender: {
            fullName: sender.fullName || null,
            position: sender.position || null,
            phoneNumber: sender.phoneNumber || null,
            email: sender.email || null,
            address: sender.address || null
        },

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
            address: locationAddress,
            ...parseAddress(locationAddress)
        },

        tasks: normalTasks.map(t => ({
            name: t.name,
            category: t.category,
            categoryLabel: categoryLabels[t.category],
            unit: t.unit,
            unitLabel: unitsLabels[t.unit],
            amount: t.amount,
            roomName: t.roomName,
            isAddOn: t.isAddOn,
            customPrice: t.customPrice,
            durationPerUnit: t.durationPerUnit,
            durationPerTask: t.durationPerTask,
            frequency: t.frequency,
            frequencyLabel: frequencyLabels[t.frequency],
            days: t.days,
            pricePerTime: t.pricePerTime,
            monthlyPrice: t.monthlyPrice,
            description: t.description
        })),

        consumables: consumables.map(c => ({
            name: c.name,
            amount: c.amount,
            unit: c.unit,
            unitLabel: unitsLabels[c.unit],
            pricePerUnit: c.customPrice,
            frequency: c.frequency,
            frequencyLabel: frequencyLabels[c.frequency],
            monthlyPrice: c.monthlyPrice,
            pricePerTime: c.pricePerTime,
            durationPerUnit: c.durationPerUnit,
            durationPerTask: c.durationPerTask,
            days: c.days,
            description: c.description
        })),

        signatureLink
    };

    return {
        _id: offerId,
        customerId: plan.customerId,
        planId,
        groupId,
        snapshot,
        status: "sent",
        signatureToken: signature.token,
        signatureTokenExpiresAt: signature.expiresAt,
        paymentTerms: resolvedPaymentTerms,
        terminationNotice: resolvedTerminationNotice,
    };
}

async function saveOffer(offerData) {
    const offer = await offerRepo.create(offerData);
    await cleaningPlanRepo.updateById(offerData.planId, { offerId: offer._id });

    return offer;
}

// Lukker planens sendte tilbud, så kunden ikke kan acceptere et gammelt link.
// Var det et samlet tilbud, lukkes det for alle bygninger, og deres planer bliver kladder igen.
async function closeSentOffers(planId, customerId) {
    const offerIds = (await offerRepo.findSentWithGroup(planId)).map(offer => offer._id);
    if (offerIds.length === 0) return;

    await offerRepo.expireSent(offerIds);
    await cleaningPlanRepo.clearOffers(offerIds);
    await customerGroupService.updatePlansWithGroupDiscount(customerId);
}

async function createOffer(planId, options) {
    const offerData = await buildOfferData(planId, options);
    await closeSentOffers(planId, offerData.customerId);

    return saveOffer(offerData);
}

// Ét tilbud pr. plan med fælles groupId, accept-link og udløb.
// Alle tilbud bygges først, så en fejl på én plan ikke efterlader et halvt samlet tilbud.
async function createGroupOffer(plans, options) {
    const group = { groupId: new mongoose.Types.ObjectId(), signature: createSignature() };
    const offersData = [];

    for (const plan of plans) {
        const planOptions = { ...options, environmentalFeePercent: plan.environmentalFeePercent };
        offersData.push(await buildOfferData(plan._id, planOptions, group));
    }
    for (const offerData of offersData) {
        await closeSentOffers(offerData.planId, offerData.customerId);
    }
    for (const offerData of offersData) {
        await saveOffer(offerData);
    }

    return group.groupId;
}




async function sendOffer(offerId) {
    const offer = await offerRepo.findById(offerId);
    if (!offer) throw userError("Tilbud findes ikke");

    offer.status = "sent";
    offer.updatedAt = new Date();

    return await offerRepo.update(offerId, offer);
}

async function acceptOffer(offerId, { name, email }) {
    const offer = await offerRepo.findById(offerId);
    if (!offer) throw userError("Tilbud findes ikke");

    if (offer.status !== "sent") {
        throw userError("Kun sendte tilbud kan accepteres");
    }

    offer.signatureToken = null;
    offer.signatureTokenExpiresAt = null;
    offer.status = "accepted";
    offer.acceptedByName = name;
    offer.acceptedByEmail = email;
    offer.acceptedAt = new Date();

    await offerRepo.update(offerId, offer);

    // Planen er inaktiv indtil kunden har accepteret tilbuddet
    await cleaningPlanRepo.updateById(offer.planId, {
        isActive: true,
        acceptedAt: offer.acceptedAt,
        acceptedByName: name,
        acceptedByEmail: email
    });
    await customerGroupService.updatePlansWithGroupDiscount(offer.customerId);

    return offer;
}

async function listOffersForCustomer(customerId) {
    return await offerRepo.findByCustomerId(customerId);
}

async function listOffersForPlan(planId) {
    return await offerRepo.findByPlanId(planId);
}



module.exports = {
    getOfferById,
    createOffer,
    createGroupOffer,
    sendOffer,
    acceptOffer,
    listOffersForCustomer,
    listOffersForPlan,
};
