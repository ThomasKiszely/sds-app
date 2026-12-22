const Location = require("../models/Location");

async function createLocation(data) {
    return Location.create(data);
}

async function getLocationById(id) {
    return Location.findById(id);
}

async function getLocationsForCustomer(customerId) {
    return Location.find({ customerId }).sort({ name: 1 });
}

async function countBuildingsPerCustomer() {
    const counts = await Location.aggregate([{ $group: { _id: "$customerId", buildingCount: { $sum: 1 } } }]);
    return new Map(counts.map(({ _id, buildingCount }) => [String(_id), buildingCount]));
}

async function updateLocation(id, data) {
    return Location.findByIdAndUpdate(
        id,
        data,
        { returnDocument: 'after', runValidators: true }
    );
}

async function deleteLocation(id) {
    return Location.findByIdAndDelete(id);
}

module.exports = {
    createLocation,
    getLocationById,
    getLocationsForCustomer,
    countBuildingsPerCustomer,
    updateLocation,
    deleteLocation
};
