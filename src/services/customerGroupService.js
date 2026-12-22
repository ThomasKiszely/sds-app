const customerRepo = require("../data/customerRepo");
const locationRepo = require("../data/locationRepo");
const cleaningPlanRepo = require("../data/cleaningPlanRepo");
const cleaningTaskRepo = require("../data/cleaningTaskRepo");
const customerService = require("./customerService");
const cleaningPlanService = require("./cleaningPlanService");
const { calculateTotalsFromSubtotal, calculateWeeklyHours } = require("./priceService");
const { userError } = require("../utils/userError");
const { canSell } = require("../utils/viewHelpers");
const {
    buildingStatus, isCustomerGroup, appliedDiscountPercent, planStatus,
    isDraftOrActive, isDraftOrBecomesCheaper, findCurrentPlans,
} = require("../utils/customerGroup");

function sumOf(items, valueOf) {
    return items.reduce((sum, item) => sum + valueOf(item), 0);
}

function describeBuilding(location, plans) {
    const currentPlans = findCurrentPlans(plans);
    const [mainPlan] = currentPlans;

    return {
        locationId: location._id,
        name: location.name,
        address: location.address,
        currentPlans,
        status: mainPlan ? planStatus(mainPlan) : buildingStatus.noPlan,
        planId: mainPlan?._id,
        offerId: mainPlan?.offerId,
        discountPercent: mainPlan ? appliedDiscountPercent(mainPlan) : 0,
        basePrice: sumOf(currentPlans, plan => plan.subtotalBeforeDiscount),
        monthlyPrice: sumOf(currentPlans, plan => plan.totalMonthlyPrice),
    };
}

function monthlySavingFromGroup(plan) {
    if (!(plan.groupDiscountPercent > 0)) return 0;

    const priceWithOwnDiscount = calculateTotalsFromSubtotal({
        subtotal: plan.subtotalBeforeDiscount,
        discountPercent: plan.discountPercent,
        environmentalFeePercent: plan.environmentalFeePercent,
    }).total;

    return priceWithOwnDiscount - plan.totalMonthlyPrice;
}

async function getGroupOverview(customerId, locations) {
    const plans = await cleaningPlanRepo.findByLocationIds(locations.map(location => location._id));
    const plansFor = (location) => plans.filter(plan => String(plan.locationId) === String(location._id));

    const buildings = locations.map(location => describeBuilding(location, plansFor(location)));
    const currentPlans = buildings.flatMap(building => building.currentPlans);
    const tasks = await cleaningTaskRepo.findActiveByPlanIds(currentPlans.map(plan => plan._id));

    return {
        isGroup: isCustomerGroup(locations.length),
        groupDiscountPercent: await customerService.getGroupDiscountPercent(customerId),
        buildings,
        activeBuildingCount: buildings.filter(building => building.status === buildingStatus.active).length,
        activePlanCount: currentPlans.filter(plan => planStatus(plan) === buildingStatus.active).length,
        monthlyPrice: sumOf(buildings, building => building.monthlyPrice),
        monthlySaving: sumOf(currentPlans, monthlySavingFromGroup),
        weeklyHours: calculateWeeklyHours(tasks),
    };
}

async function getCustomerPage(customerId, user) {
    const customer = await customerService.getCustomerById(customerId);
    const locations = await locationRepo.getLocationsForCustomer(customerId);
    const overview = canSell(user) ? await getGroupOverview(customerId, locations) : null;

    return { customer, locations, overview, user };
}

async function getBuildingPage(location, user) {
    if (!canSell(user)) return { location, building: null, user };

    const plans = await cleaningPlanRepo.findByLocationIds([location._id]);
    return { location, building: describeBuilding(location, plans), user };
}

async function updatePlansWithGroupDiscount(customerId, shouldUpdate = isDraftOrBecomesCheaper) {
    const groupDiscountPercent = await customerService.getGroupDiscountPercent(customerId);
    const locations = await locationRepo.getLocationsForCustomer(customerId);
    const plans = await cleaningPlanRepo.findByLocationIds(locations.map(location => location._id));
    const plansToUpdate = plans.filter(plan => shouldUpdate(plan, groupDiscountPercent));

    for (const plan of plansToUpdate) {
        await cleaningPlanRepo.updateById(plan._id, { groupDiscountPercent });
        await cleaningPlanService.recalculatePlanTotal(plan._id);
    }
}

async function updateGroupDiscount(customerId, groupDiscountPercent) {
    await customerService.getCustomerById(customerId);
    const locations = await locationRepo.getLocationsForCustomer(customerId);

    if (!isCustomerGroup(locations.length)) {
        throw userError("Kunden skal have mindst to bygninger for at få grupperabat", 400);
    }

    await customerRepo.updateCustomer(customerId, { groupDiscountPercent });
    await updatePlansWithGroupDiscount(customerId, isDraftOrActive);
}

module.exports = { getCustomerPage, getBuildingPage, updateGroupDiscount, updatePlansWithGroupDiscount };
