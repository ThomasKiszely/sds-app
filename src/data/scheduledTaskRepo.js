const ScheduledTask = require('../models/ScheduledTask');

async function insertMissing(visits) {
    const ops = visits.map(({ planId, date, ...rest}) => ({
        updateOne: {
            filter: { planId, date },
            update: { $setOnInsert: { ...rest, createdAt: new Date() }},
            upsert: true,
        },
    }));

    const result = await ScheduledTask.bulkWrite(ops, { ordered: false });
    return result.upsertedCount;
}

async function findByPeriod(from, to) {
        return ScheduledTask.find({ date: { $gte: from, $lte: to } })
            .populate('customerId', 'customerName')
            .populate('locationId', 'name address')
            .populate('planId', 'name')
            .sort({ date: 1 })
            .lean();
}

async function findByIdWithDetails(id) {
    return ScheduledTask.findById(id)
        .populate('customerId', 'customerName')
        .populate('locationId', 'name address')
        .populate('planId', 'name')
        .populate('employeeIds', 'fullName')
        .lean();
}

module.exports = {
    insertMissing,
    findByPeriod,
    findByIdWithDetails,
};