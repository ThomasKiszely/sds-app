const customerGroupService = require("./customerGroupService");
const offerService = require("./offerService");
const { calculateTotalsFromSubtotal } = require("./priceService");
const { userError } = require("../utils/userError");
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

module.exports = { getGroupOfferPage, createGroupOffer };
