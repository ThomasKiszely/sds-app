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
        return await Offer.find({ groupId });
    }

    // Planens sendte tilbud og resten af de samlede tilbud, de hører til
    async findSentWithGroup(planId) {
        const planOffers = await Offer.find({ planId, status: "sent" });
        const groupIds = planOffers.map(offer => offer.groupId).filter(Boolean);

        return await Offer.find({ status: "sent", $or: [{ planId }, { groupId: { $in: groupIds } }] });
    }

    async expireSent(offerIds) {
        return await Offer.updateMany(
            { _id: { $in: offerIds }, status: "sent" },
            { status: "expired", signatureToken: null, signatureTokenExpiresAt: null }
        );
    }
}

module.exports = new OfferRepo();
