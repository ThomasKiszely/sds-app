const buildingStatus = {
    active: "active",
    offerSent: "offerSent",
    draft: "draft",
    noPlan: "noPlan",
};

function isCustomerGroup(buildingCount) {
    return buildingCount >= 2;
}

function appliedDiscountPercent({ discountPercent, groupDiscountPercent } = {}) {
    return groupDiscountPercent > 0 ? groupDiscountPercent : discountPercent || 0;
}

function planStatus(plan) {
    const hasEnded = plan.acceptedAt && !plan.isActive;

    if (hasEnded) return buildingStatus.noPlan;
    if (plan.isActive) return buildingStatus.active;
    if (plan.offerId) return buildingStatus.offerSent;
    return buildingStatus.draft;
}

function shouldGetGroupDiscount(plan, groupDiscountPercent) {
    const currentDiscount = appliedDiscountPercent(plan);
    const newDiscount = appliedDiscountPercent({ discountPercent: plan.discountPercent, groupDiscountPercent });
    const becomesCheaper = newDiscount > currentDiscount;

    const status = planStatus(plan);
    return status === buildingStatus.draft || (status === buildingStatus.active && becomesCheaper);
}

function findCurrentPlans(plansNewestFirst) {
    const plansWithStatus = (status) => plansNewestFirst.filter(plan => planStatus(plan) === status);

    const activePlans = plansWithStatus(buildingStatus.active);
    const [newestOffer] = plansWithStatus(buildingStatus.offerSent);
    const [newestDraft] = plansWithStatus(buildingStatus.draft);

    if (activePlans.length > 0) return activePlans;
    if (newestOffer) return [newestOffer];
    if (newestDraft) return [newestDraft];
    return [];
}

module.exports = {
    buildingStatus,
    isCustomerGroup,
    appliedDiscountPercent,
    planStatus,
    shouldGetGroupDiscount,
    findCurrentPlans,
};