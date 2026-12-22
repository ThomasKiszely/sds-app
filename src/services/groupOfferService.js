const offerRepo = require("../data/offerRepo");
const cleaningPlanService = require("./cleaningPlanService");
const customerGroupService = require("./customerGroupService");
const offerService = require("./offerService");
const contractService = require("./contractService");
const { calculateTotalsFromSubtotal } = require("./priceService");
const { userError, ensureExists } = require("../utils/userError");
const { buildingStatus, appliedDiscountPercent } = require("../utils/customerGroup");
const { paymentTermLabels } = require("../utils/paymentTerms");
const { terminationNoticeLabels } = require("../utils/terminationNotice");

// Hvorfor bygningen ikke kan komme med i et samlet tilbud. null betyder, at den kan vælges.
function notSelectableReason({ status, basePrice }) {
    if (status === buildingStatus.active) return "Har allerede en aktiv aftale";
    if (status === buildingStatus.noPlan) return "Har ingen plan";
    if (!(basePrice > 0)) return "Planen har ingen pris endnu";
    return null;
}

function describeChoice(building, groupDiscountPercent) {
    const [plan] = building.currentPlans;
    const reason = notSelectableReason(building);

    // Prisen regnes med den aktuelle grupperabat, som tilbuddet også får
    const monthlyPrice = reason ? null : calculateTotalsFromSubtotal({
        subtotal: building.basePrice,
        discountPercent: appliedDiscountPercent({ discountPercent: plan.discountPercent, groupDiscountPercent }),
        environmentalFeePercent: plan.environmentalFeePercent,
    }).total;

    return {
        locationId: building.locationId,
        name: building.name,
        address: building.address,
        hasSentOffer: building.status === buildingStatus.offerSent,
        plan,
        reason,
        monthlyPrice,
    };
}

async function getChoices(customerId, user) {
    const { customer, overview } = await customerGroupService.getCustomerPage(customerId, user);
    const choices = overview.buildings.map(building => describeChoice(building, overview.groupDiscountPercent));

    return { customer, choices };
}

async function getGroupOfferPage(customerId, user) {
    return {
        ...await getChoices(customerId, user),
        paymentTermLabels,
        terminationNoticeLabels,
    };
}

async function createGroupOffer(customerId, { locationIds, terms, sender, user }) {
    const { choices } = await getChoices(customerId, user);
    const selected = locationIds.map(id => choices.find(choice => String(choice.locationId) === id));

    if (selected.includes(undefined)) throw userError("En af bygningerne hører ikke til kunden");

    const blocked = selected.find(choice => choice.reason);
    if (blocked) throw userError(`${blocked.name} kan ikke komme med: ${blocked.reason}`);

    return offerService.createGroupOffer(selected.map(choice => choice.plan), { ...terms, sender });
}

function groupStatus(offers) {
    const [{ signatureTokenExpiresAt }] = offers;

    if (offers.every(offer => offer.status === "accepted")) return "accepted";
    if (offers.some(offer => offer.status === "expired")) return "closed";
    if (signatureTokenExpiresAt && signatureTokenExpiresAt < Date.now()) return "timedOut";
    return "sent";
}

function describeOfferedBuilding(offer) {
    const { plan, location, tasks, consumables } = offer.snapshot;

    return {
        planId: offer.planId,
        name: location.name || plan.name,
        address: location.address,
        operatingDays: cleaningPlanService.describeOperatingDays(tasks),
        roomCount: new Set(tasks.map(task => task.roomName).filter(Boolean)).size,
        discountPercent: plan.discountPercent,
        monthlyPrice: plan.totalMonthlyPrice,
        priceWithoutDiscount: calculateTotalsFromSubtotal({
            subtotal: plan.subtotalBeforeDiscount,
            discountPercent: 0,
            environmentalFeePercent: plan.environmentalFeePercent,
        }).total,
        environmentalFeeAmount: plan.environmentalFeeAmount,
        hourlyRate: plan.hourlyRate,
        addOns: tasks.filter(task => task.isAddOn),
        consumables,
    };
}

function sumTotals(buildings) {
    const sum = (field) => buildings.reduce((total, building) => total + building[field], 0);
    const hourlyRates = [...new Set(buildings.map(building => building.hourlyRate))];

    return {
        monthlyPrice: sum("monthlyPrice"),
        priceWithoutDiscount: sum("priceWithoutDiscount"),
        environmentalFeeAmount: sum("environmentalFeeAmount"),
        hasDiscount: buildings.some(building => building.discountPercent > 0),
        hourlyRates: hourlyRates.map(hourlyRate => ({
            hourlyRate,
            buildingNames: buildings.filter(building => building.hourlyRate === hourlyRate).map(building => building.name),
        })),
    };
}

// Samler gruppens tilbud til ét. Alt læses fra tilbuddenes snapshots, så det ikke ændrer sig, efter det er sendt.
async function getGroupOffer(groupId) {
    const offers = await offerRepo.findByGroupId(groupId);
    ensureExists(offers[0], "Tilbud ikke fundet");

    const [first] = offers;
    const status = groupStatus(offers);
    const buildings = offers
        .map(describeOfferedBuilding)
        .sort((a, b) => a.name.localeCompare(b.name, "da", { numeric: true }));

    return {
        groupId,
        customerId: first.customerId,
        status,
        canDownload: ["sent", "accepted"].includes(status),
        sentAt: first.createdAt,
        validTo: first.signatureTokenExpiresAt,
        signatureLink: first.snapshot.signatureLink,
        accepted: { name: first.acceptedByName, email: first.acceptedByEmail, at: first.acceptedAt },
        customer: first.snapshot.customer,
        sender: first.snapshot.sender,
        paymentTermsLabel: first.snapshot.plan.paymentTermsLabel,
        terminationNoticeLabel: first.snapshot.plan.terminationNoticeLabel,
        buildings,
        totals: sumTotals(buildings),
    };
}

// Gruppens første tilbud, hvis kundens link er gyldigt, ellers null.
// Er det allerede accepteret, men har stadig sit token, blev en accept afbrudt og må gøres færdig.
async function findFirstOfferToAccept(groupId, token) {
    const [firstOffer] = await offerRepo.findByGroupId(groupId);

    if (!firstOffer?.signatureToken || firstOffer.signatureToken !== token) return null;
    if (firstOffer.status === "accepted") return firstOffer;

    const isOpen = firstOffer.status === "sent" && firstOffer.signatureTokenExpiresAt > Date.now();
    return isOpen ? firstOffer : null;
}

async function getGroupOfferToAccept(groupId, token) {
    return await findFirstOfferToAccept(groupId, token) ? getGroupOffer(groupId) : null;
}

// Alle bygninger accepteres eller ingen. Databasen kan ikke ændre flere tilbud på én gang, så det første
// tilbud afgør det: Når det er accepteret, er hele gruppen det. Token slettes til sidst, så kunden kan
// sende formularen igen, hvis noget fejler undervejs. Giver null, hvis linket ikke er gyldigt.
async function acceptGroupOffer(groupId, token, { name, email }) {
    const offerToAccept = await findFirstOfferToAccept(groupId, token);
    if (!offerToAccept) return null;

    await offerRepo.updateIfSent(offerToAccept._id, {
        status: "accepted",
        acceptedByName: name,
        acceptedByEmail: email,
        acceptedAt: new Date()
    });
    const { status, acceptedByName, acceptedByEmail, acceptedAt } = await offerRepo.findById(offerToAccept._id);
    if (status !== "accepted") return null;

    await offerRepo.updateSentInGroup(groupId, { status, acceptedByName, acceptedByEmail, acceptedAt });

    for (const offer of await offerRepo.findByGroupId(groupId)) {
        await offerService.activatePlan(offer);
        await contractService.generateContract({ planId: offer.planId, acceptedOfferId: offer._id });
    }

    await customerGroupService.updatePlansWithGroupDiscount(offerToAccept.customerId);
    await offerRepo.clearGroupSignature(groupId);

    return { acceptedByName, buildingCount: (await getGroupOffer(groupId)).buildings.length };
}

module.exports = { getGroupOfferPage, createGroupOffer, getGroupOffer, getGroupOfferToAccept, acceptGroupOffer };
