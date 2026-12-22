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

function isDraftOrActive(plan) {
    return [buildingStatus.draft, buildingStatus.active].includes(planStatus(plan));
}

function isDraftOrBecomesCheaper(plan, groupDiscountPercent) {
    const newDiscount = appliedDiscountPercent({ discountPercent: plan.discountPercent, groupDiscountPercent });
    const becomesCheaper = newDiscount > appliedDiscountPercent(plan);

    return planStatus(plan) === buildingStatus.draft || (isDraftOrActive(plan) && becomesCheaper);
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
    isDraftOrActive,
    isDraftOrBecomesCheaper,
    findCurrentPlans,
};