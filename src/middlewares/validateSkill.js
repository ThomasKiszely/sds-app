const { userError } = require('../utils/userError');

// Tjekker formen på en kompetence fra formularen: et tal og et navn
module.exports = function validateSkill(req, res, next) {
    const number = Number(req.body.number);
    const name = typeof req.body.name === 'string' ? req.body.name.trim() : '';

    if (!Number.isInteger(number) || number < 1 || number > 999) {
        return next(userError('Tallet skal være et helt tal fra 1 til 999.'));
    }
    if (!name) return next(userError('Kompetencen skal have et navn.'));
    if (name.length > 50) return next(userError('Navnet må højst være 50 tegn.'));

    // Videre som rigtigt tal og navn uden mellemrum omkring
    req.body.number = number;
    req.body.name = name;
    next();
};