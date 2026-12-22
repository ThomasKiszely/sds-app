const { userError } = require("../utils/userError");

function validateGroupDiscount(req, res, next) {
    const input = String(req.body.groupDiscountPercent ?? "").trim().replace(",", ".");
    const percent = Number(input);
    const isValid = input !== "" && percent >= 0 && percent <= 100;

    if (!isValid) {
        return next(userError("Grupperabatten skal være mellem 0 og 100 %", 400));
    }

    req.body.groupDiscountPercent = percent;
    next();
}

module.exports = { validateGroupDiscount };
