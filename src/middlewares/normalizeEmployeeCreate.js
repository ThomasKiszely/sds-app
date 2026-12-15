const { userError } = require('../utils/userError');

const OPTIONAL_FIELDS = ['phoneNumber', 'position', 'address'];

// Gør formularen "Opret medarbejder" klar til validateCreateUser:
// tomme valgfri felter fjernes, så de ikke valideres som ugyldige,
// og e-mail er påkrævet. validateCreateUser tjekker bagefter formatet.
function normalizeEmployeeCreate(req, res, next) {
    if (!req.body || typeof req.body !== 'object') {
        return next(userError('E-mail er påkrævet', 400));
    }

    for (const field of OPTIONAL_FIELDS) {
        if (typeof req.body[field] === 'string' && req.body[field].trim() === '') {
            delete req.body[field];
        }
    }

    const { email } = req.body;
    if (typeof email !== 'string' || email.trim() === '') {
        return next(userError('E-mail er påkrævet', 400));
    }
    req.body.email = email.trim();

    next();
}

module.exports = { normalizeEmployeeCreate };
