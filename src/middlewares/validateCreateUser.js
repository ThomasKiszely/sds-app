const { userRoles } = require("../utils/userRoles");
const { userError } = require("../utils/userError");
const { normalizeAddress, hasZipAndCity, ADDRESS_FORMAT_MESSAGE } = require("../utils/addressUtil");

function validateCreateUser(req, res, next) {
    const { userName, fullName, role, position, phoneNumber, email, address } = req.body;

    const forbidden = /[<>/\\{}$]/;

    // --- userName ---
    if (!userName || typeof userName !== "string") {
        return next(userError("Ugyldigt brugernavn", 400));
    }
    if (userName.trim().length === 0) {
        return next(userError("Brugernavn må ikke være tomt", 400));
    }
    if (userName.length > 50) {
        return next(userError("Brugernavn er for langt", 400));
    }
    if (forbidden.test(userName)) {
        return next(userError("Brugernavn indeholder ugyldige tegn", 400));
    }

    // --- fullName ---
    if (!fullName || typeof fullName !== "string") {
        return next(userError("Ugyldigt fuldt navn", 400));
    }
    if (fullName.trim().length === 0) {
        return next(userError("Fuldt navn må ikke være tomt", 400));
    }
    if (fullName.length > 100) {
        return next(userError("Fuldt navn er for langt", 400));
    }
    if (forbidden.test(fullName)) {
        return next(userError("Fuldt navn indeholder ugyldige tegn", 400));
    }

    // --- position ---
    if (position !== undefined) {
        if (typeof position !== "string" || position.trim().length === 0) {
            return next(userError("Ugyldig stilling", 400));
        }
        if (forbidden.test(position)) {
            return next(userError("Stilling indeholder ugyldige tegn", 400));
        }
    }

    // --- phoneNumber ---
    if (phoneNumber !== undefined) {
        if (typeof phoneNumber !== "string") {
            return next(userError("Ugyldigt telefonnummer", 400));
        }

        if (/\s/.test(phoneNumber)) {
            return next(
                userError("Telefonnummer må ikke indeholde mellemrum", 400)
            );
        }

        if (!/^\+?\d{8,15}$/.test(phoneNumber)) {
            return next(
                userError(
                    "Telefonnummer må kun indeholde cifre og et eventuelt '+' først i nummeret",
                    400
                )
            );
        }
    }

    // --- email ---
    if (email !== undefined) {
        const emailRegex = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
        if (!emailRegex.test(email)) {
            return next(userError("Ugyldig email", 400));
        }
    }

    // --- address ---
    if (address !== undefined) {
        if (typeof address !== "string" || address.trim().length === 0) {
            return next(userError("Ugyldig adresse", 400));
        }

        if (forbidden.test(address)) {
            return next(userError("Adresse indeholder ugyldige tegn", 400));
        }

        req.body.address = normalizeAddress(address);

        if (!hasZipAndCity(req.body.address)) {
            return next(userError(ADDRESS_FORMAT_MESSAGE, 400));
        }
    }

    // --- role ---
    if (role !== undefined) {
        if (typeof role !== "string") {
            return next(userError("Ugyldig rolle-type", 400));
        }

        if (!Object.values(userRoles).includes(role)) {
            return next(userError("Ugyldig rolle", 400));
        }
    }

    next();
}

module.exports = { validateCreateUser };
