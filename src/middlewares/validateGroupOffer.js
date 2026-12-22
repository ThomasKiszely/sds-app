const { userError } = require("../utils/userError");
const { paymentTerms } = require("../utils/paymentTerms");
const { terminationNotice } = require("../utils/terminationNotice");

// Én afkrydset bygning kommer som tekst, flere som en liste (og rigtig mange som et objekt)
function toUniqueList(value) {
    const values = typeof value === "string" ? [value] : Object.values(value || {});
    return [...new Set(values.map(String))];
}

function validateGroupOffer(req, res, next) {
    const body = req.body || {};
    const locationIds = toUniqueList(body.locationIds);

    if (locationIds.length === 0) return next(userError("Vælg mindst én bygning"));
    if (!Object.hasOwn(paymentTerms, body.paymentTerms)) return next(userError("Vælg betalingsbetingelser"));
    if (!Object.hasOwn(terminationNotice, body.terminationNotice)) return next(userError("Vælg opsigelsesvarsel"));

    req.body.locationIds = locationIds;
    next();
}

module.exports = { validateGroupOffer };
