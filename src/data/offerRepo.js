const Offer = require("../models/Offer");

class OfferRepo {

    async create(data) {
        return await Offer.create(data);
    }

    async findById(id) {
        return await Offer.findById(id);
    }

    async update(id, data) {
        return await Offer.findByIdAndUpdate(id, data, { returnDocument: "after" });
    }

    async findByCustomerId(customerId) {
        return await Offer.find({ customerId }).sort({ createdAt: -1 });
    }

    async findByPlanId(planId) {
        return await Offer.find({ planId }).sort({ createdAt: -1 });
    }

    async findByGroupId(groupId) {
        return await Offer.find({ groupId }).sort({ _id: 1 });
    }

    // Planens sendte tilbud og resten af de samlede tilbud, de hører til
    async findSentWithGroup(planId) {
        const planOffers = await Offer.find({ planId, status: "sent" });
        const groupIds = planOffers.map(offer => offer.groupId).filter(Boolean);

        return await Offer.find({ status: "sent", $or: [{ planId }, { groupId: { $in: groupIds } }] });
    }

    // Ændrer kun tilbuddet, hvis det stadig er sendt. Giver null, hvis en anden nåede det først.
    async updateIfSent(id, data) {
        return await Offer.findOneAndUpdate({ _id: id, status: "sent" }, data, { returnDocument: "after" });
    }

    async updateSentInGroup(groupId, data) {
        return await Offer.updateMany({ groupId, status: "sent" }, data);
    }

    async clearGroupSignature(groupId) {
        return await Offer.updateMany({ groupId }, { signatureToken: null, signatureTokenExpiresAt: null });
    }
}

module.exports = new OfferRepo();
