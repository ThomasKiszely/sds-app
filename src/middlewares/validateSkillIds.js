const { userError } = require('../utils/userError');

// Afkrydsningsfelterne sendes som én tekst, en liste eller slet ikke.
// Gør det altid til en liste af id'er og fjern den tomme værdi fra det skjulte felt.
function validateSkillIds(req, res, next) {
    const raw = req.body.skills;
    const list = raw === undefined ? [] : (Array.isArray(raw) ? raw : [raw]);
    const ids = list.map(id => String(id).trim()).filter(id => id !== '');

    if (!ids.every(id => /^[0-9a-fA-F]{24}$/.test(id))) {
        return next(userError('Ugyldig kompetence.'));
    }

    req.body.skills = ids;
    next();
}

module.exports = { validateSkillIds };