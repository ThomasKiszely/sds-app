const groupOfferService = require("../services/groupOfferService");
const pdfService = require("../services/pdfService");
const { parseAddress } = require("../utils/addressUtil");
const { makePdfFilename } = require("../utils/pdfFilenameUtil");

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

        const groupId = await groupOfferService.createGroupOffer(req.params.id, {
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

        res.setHeader("HX-Location", JSON.stringify({
            path: `/offers/group/${groupId}/view`,
            target: "#content",
            swap: "innerHTML show:window:top"
        }));

        return res.status(200).end();
    } catch (error) {
        next(error);
    }
}

async function viewGroupOffer(req, res, next) {
    try {
        const groupOffer = await groupOfferService.getGroupOffer(req.params.groupId);
        const senderAddress = parseAddress(groupOffer.sender.address || "Maglemølle 25, 4700 Næstved");

        return res.render("offers/groupView", { groupOffer, senderAddress });
    } catch (error) {
        next(error);
    }
}

async function pdfGroupOffer(req, res, next) {
    try {
        const groupOffer = await groupOfferService.getGroupOffer(req.params.groupId);
        if (!groupOffer.canDownload) return res.status(410).send("Tilbuddet er lukket eller udløbet");

        const pdfBuffer = await pdfService.generateGroupOfferPdf(groupOffer);
        const filename = makePdfFilename("tilbud", groupOffer.customer.name);

        res.setHeader("Content-Type", "application/pdf");
        res.setHeader("Content-Disposition", `attachment; filename="${filename}"`);
        return res.send(pdfBuffer);
    } catch (error) {
        next(error);
    }
}

async function acceptGroupView(req, res, next) {
    try {
        const groupOffer = await groupOfferService.getGroupOfferToAccept(req.params.groupId, req.query.token);
        if (!groupOffer) return res.status(403).render("offers/invalid");

        return res.render("offers/groupAccept", { groupOffer, csrfToken: req.csrfToken() });
    } catch (error) {
        next(error);
    }
}

async function acceptGroupOffer(req, res, next) {
    try {
        const { name, email } = req.body;
        const accepted = await groupOfferService.acceptGroupOffer(req.params.groupId, req.query.token, { name, email });
        if (!accepted) return res.status(403).render("offers/invalid");

        return res.render("offers/accepted", { offer: accepted, buildingCount: accepted.buildingCount });
    } catch (error) {
        next(error);
    }
}

module.exports = {
    showGroupOfferForm,
    createGroupOffer,
    viewGroupOffer,
    pdfGroupOffer,
    acceptGroupView,
    acceptGroupOffer
};
