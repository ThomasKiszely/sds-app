const mongoose = require('mongoose');
const ScheduledTask = require('../models/ScheduledTask');
const { DAY_KEYS } = require('../utils/fixedVisits');
const { scheduledTaskStatuses } = require('../utils/scheduledTaskStatus');
const { todayUtc } = require('../utils/scheduleRules');
const { isObjectId } = require('../utils/isObjectId');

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

// Ikke påbegyndte besøg i perioden: dem, synkroniseringen må overveje at ændre
async function findPlanned(from, to) {
    return ScheduledTask.find(
        { date: { $gte: from, $lte: to }, status: scheduledTaskStatuses.planned },
        { planId: 1, date: 1, startTime: 1, employeeIds: 1, expectedMinutes: 1 }
    ).lean();
}

// Filter, der kun rammer besøget, hvis det stadig står, som da det blev læst.
// Så går en samtidig ændring fra en planlægger ikke tabt.
function unchangedSince(id, { startTime, employeeIds }) {
    return {
        _id: id,
        status: scheduledTaskStatuses.planned,
        startTime,
        ...(employeeIds.length === 0 ? { 'employeeIds.0': { $exists: false } } : { employeeIds }),
    };
}

/**
 * Skriver ændringer fra utils/fixedVisits i én omgang.
 * updates: [{ id, expect, set }], deletes: [{ id, expect }]
 */
async function applyChanges({ updates = [], deletes = [] }) {
    const ops = [
        ...updates.map(u => ({ updateOne: { filter: unchangedSince(u.id, u.expect), update: { $set: u.set } } })),
        ...deletes.map(d => ({ deleteOne: { filter: unchangedSince(d.id, d.expect) } })),
    ];
    if (ops.length === 0) return { updated: 0, removed: 0 };
    const result = await ScheduledTask.bulkWrite(ops, { ordered: false });
    return { updated: result.modifiedCount, removed: result.deletedCount };
}

async function findByIdWithDetails(id) {
    return ScheduledTask.findById(id)
        .populate('customerId', 'customerName')
        .populate('locationId', 'name address')
        .populate('planId', 'name')
        .populate('employeeIds', 'fullName')
        .lean();
}

// Planlægningstavlen: kunde og bygning til kortene, ingen planer
async function findForBoard(from, to) {
    return ScheduledTask.find({ date: { $gte: from, $lte: to } })
        .populate('customerId', 'customerName')
        .populate('locationId', 'name address postalCode')
        .lean();
}

async function findForHours(from, to) {
    return ScheduledTask.find(
        { date: { $gte: from, $lte: to }, 'employeeIds.0': { $exists: true } },
        { date: 1, expectedMinutes: 1, employeeIds: 1 }
    ).lean();
}

// Hvilke medarbejdere har været på et besøg hos hver kunde før beforeDate: [{ customerId, employeeIds }]
async function findKnownEmployeesByCustomer(customerIds, beforeDate = todayUtc()) {
    const ids = customerIds.map(String).filter(isObjectId);
    if (ids.length === 0) return [];
    return ScheduledTask.aggregate([
        { $match: { customerId: { $in: ids.map(id => new mongoose.Types.ObjectId(id)) }, date: { $lt: beforeDate } } },
        { $unwind: '$employeeIds' },
        { $group: { _id: '$customerId', employeeIds: { $addToSet: '$employeeIds' } } },
        { $project: { _id: 0, customerId: '$_id', employeeIds: 1 } },
    ]);
}

// Medarbejdere tilføjes og fjernes enkeltvis, så to planlæggere ikke overskriver hinanden
async function addEmployee(id, employeeId, time) {
    return ScheduledTask.findByIdAndUpdate(
        id,
        { $addToSet: { employeeIds: employeeId }, ...(time ? { $set: time } : {}) },
        { returnDocument: 'after', runValidators: true }
    );
}

async function removeEmployee(id, employeeId) {
    return ScheduledTask.findByIdAndUpdate(
        id,
        { $pull: { employeeIds: employeeId } },
        { returnDocument: 'after' }
    );
}

// Dato og tidspunkt i én skrivning. Kaster MongoDB-fejl 11000,
// hvis planen allerede har et besøg på datoen, og så ændres intet.
async function reschedule(id, { date, startTime, endTime }) {
    return ScheduledTask.findByIdAndUpdate(
        id,
        { date, startTime, endTime },
        { returnDocument: 'after', runValidators: true }
    );
}

// Planens ikke påbegyndte besøg efter datoen after på ugedagen day (dayEnum)
async function findFollowing(planId, after, day) {
    return ScheduledTask.find(
        {
            planId,
            date: { $gt: after },
            status: scheduledTaskStatuses.planned,
            // $dayOfWeek: 1 = søndag; getUTCDay: 0 = søndag
            $expr: { $eq: [{ $dayOfWeek: '$date' }, DAY_KEYS.indexOf(day) + 1] },
        },
        { startTime: 1, employeeIds: 1, expectedMinutes: 1 }
    ).lean();
}

module.exports = {
    insertMissing,
    findPlanned,
    applyChanges,
    findByIdWithDetails,
    findForBoard,
    findForHours,
    findKnownEmployeesByCustomer,
    addEmployee,
    removeEmployee,
    reschedule,
    findFollowing,
};