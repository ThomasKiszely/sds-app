const { icon } = require('./icons');
const { userRoles, roleGroups } = require('./userRoles');

// Navneendelser, der ikke er et efternavn ("Christopher Montgomery III" -> "CM")
const NAME_SUFFIXES = /^(jr\.?|sr\.?|ii|iii|iv)$/i;

// Initialer til avatarer: "Anna Holm" -> "AH"
function initials(name) {
    if (!name) return '?';
    const parts = String(name).trim().split(/\s+/).filter(p => p && !NAME_SUFFIXES.test(p));
    // Array.from tager hele tegn, så emoji og sammensatte bogstaver ikke deles
    const firstChar = (word) => (word ? Array.from(word)[0] : '');
    const first = firstChar(parts[0]);
    const last = parts.length > 1 ? firstChar(parts[parts.length - 1]) : '';
    return (first + last).toUpperCase() || '?';
}

// Beløb i danske kroner: 23169 -> "23.169 kr."
function kr(value, decimals = 0) {
    const n = Number(value) || 0;
    return n.toLocaleString('da-DK', {
        minimumFractionDigits: decimals,
        maximumFractionDigits: decimals,
    }) + ' kr.';
}

const roleLabels = {
    [userRoles.admin]: 'Admin',
    [userRoles.planner]: 'Planlægning',
    [userRoles.seller]: 'Salg',
    [userRoles.cleaner]: 'Rengøring',
    [userRoles.sellerPlanner]: 'Salg og planlægning',
};

function roleLabel(role) {
    return roleLabels[role] || role || '';
}

// Salg (admin og seller) må se priser og oprette/ændre kunder, planer og tilbud.
// Samme gruppe som requireRole(...roleGroups.sales) på ruterne.
function canSell(user) {
    return Boolean(user) && roleGroups.sales.includes(user.role);
}

module.exports = { icon, initials, kr, roleLabel, canSell };
