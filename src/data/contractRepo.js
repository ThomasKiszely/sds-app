const Contract = require("../models/Contract");

async function create(data) {
    return Contract.create(data);
}

async function findById(id) {
    return Contract.findById(id);
}

async function findByCustomerId(customerId) {
    return Contract.find({ customerId }).sort({ generatedAt: -1 });
}

async function findByPlanId(planId) {
    return Contract.find({ planId }).sort({ generatedAt: -1 });
}

async function findOneByPlanId(planId) {
    return Contract.findOne({ planId }).sort({ generatedAt: -1 });
}



async function deactivateOtherContractsForPlan(planId, contractId) {
    return Contract.updateMany(
        { planId, _id: { $ne: contractId } },
        { isActive: false }
    );
}

module.exports = {
    create,
    findById,
    findByCustomerId,
    findByPlanId,
    deactivateOtherContractsForPlan,
    findOneByPlanId
};
