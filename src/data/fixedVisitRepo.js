const FixedVisit = require('../models/FixedVisit');

async function findByPlanIds(planIds) {
    return FixedVisit.find({ planId: { $in: planIds } }).lean();
}

async function findOne(planId, day) {
    return FixedVisit.findOne({ planId, day }).lean();
}

async function save(planId, day, { startTime, employeeIds }) {
    return FixedVisit.findOneAndUpdate(
        { planId, day },
        { startTime, employeeIds, updatedAt: new Date() },
        { upsert: true, returnDocument: 'after', runValidators: true }
    );
}

async function remove(planId, day) {
    return FixedVisit.deleteOne({ planId, day });
}

module.exports = {
    findByPlanIds,
    findOne,
    save,
    remove,
};
