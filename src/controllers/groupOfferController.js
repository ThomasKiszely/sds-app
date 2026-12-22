const groupOfferService = require("../services/groupOfferService");
const customerGroupService = require("../services/customerGroupService");

async function showGroupOfferForm(req, res, next) {
    try {
        return res.render("customers/groupOffer", await groupOfferService.getGroupOfferPage(req.params.id, req.session.user));
    } catch (error) {
        next(error);
    }
}

async function createGroupOffer(req, res, next) {
    try {
        const user = req.session.user;
        const { locationIds, paymentTerms, terminationNotice } = req.body;

        await groupOfferService.createGroupOffer(req.params.id, {
            locationIds,
            terms: { paymentTerms, terminationNotice },
            sender: {
                fullName: user.fullName,
                position: user.position,
                phoneNumber: user.phoneNumber,
                email: user.email,
                address: user.address
            },
            user
        });

        res.setHeader("HX-Trigger", JSON.stringify({ toast: "Samlet tilbud oprettet" }));
        return res.render("customers/details", await customerGroupService.getCustomerPage(req.params.id, user));
    } catch (error) {
        next(error);
    }
}

module.exports = { showGroupOfferForm, createGroupOffer };
