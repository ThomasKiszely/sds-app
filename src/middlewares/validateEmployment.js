const { areas } = require("../utils/areas");
const { userError } = require("../utils/userError");

// Checkbokse sender en streng ved ét valg og et array ved flere
function toArray(value) {
    if (value === undefined || value === "") return [];
    return Array.isArray(value) ? value : [value];
}

/**
 * Samler de flade formularfelter til req.body.employment
 * og validerer dem. Køres efter validateCreateUser.
 */
function validateEmployment(req, res, next) {
    const { startDate } = req.body;
    const selectedAreas = toArray(req.body.areas);

    const employment = {};

    // --- startdato ---
    if (startDate !== undefined && startDate !== "") {
        const date = new Date(startDate);
        if (Number.isNaN(date.getTime())) {
            return next(userError("Ugyldig startdato", 400));
        }
        employment.startDate = date;
    }

    // --- områder ---
    if (!selectedAreas.every(a => Object.values(areas).includes(a))) {
        return next(userError("Ugyldigt område", 400));
    }
    if (selectedAreas.length > 0) {
        employment.areas = selectedAreas;
    }

    req.body.employment = Object.keys(employment).length > 0 ? employment : undefined;
    next();
}

module.exports = { validateEmployment };
