const CleaningPlan = require('../models/CleaningPlan');
const mongoose = require('mongoose');

async function create(data) {
    return CleaningPlan.create(data);
}

async function findById(id) {
    return CleaningPlan.findById(id);
}

async function findByIdWithCustomer(id) {
    return CleaningPlan.findById(id).populate("customerId").populate("locationId");
}

async function findByCustomerId(customerId) {
    return CleaningPlan.find({
        customerId: new mongoose.Types.ObjectId(customerId),
        isActive: true
    }).populate("locationId");
}


async function findAllActive() {
    return CleaningPlan.find({ isActive: true }).sort({ createdAt: -1 });
}

// Planer kunden har accepteret (via tilbud) og som stadig er aktive
async function findAllAccepted() {
    return CleaningPlan.find({ isActive: true, acceptedAt: { $ne: null } });
}

async function findAllDeleted() {
    return CleaningPlan.find({ isActive: false }).sort({ createdAt: -1 });
}

async function updateById(id, data) {
    return CleaningPlan.findByIdAndUpdate(id, data, { returnDocument: 'after' });
}

async function clearOffers(offerIds) {
    return CleaningPlan.updateMany({ offerId: { $in: offerIds } }, { offerId: null });
}

async function findByLocationId(locationId) {
    return CleaningPlan.find({ locationId });
}

async function findByLocationIds(locationIds) {
    return CleaningPlan.find({ locationId: { $in: locationIds } }).sort({ createdAt: -1 });
}

module.exports = {
    create,
    findById,
    findAllActive,
    findAllAccepted,
    findAllDeleted,
    updateById,
    clearOffers,
    findByCustomerId,
    findByLocationId,
    findByLocationIds,
    findByIdWithCustomer
};
