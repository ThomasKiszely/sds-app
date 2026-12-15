// Grænsen er ikke en pris, så den må gerne have en standardværdi (modsat timepris og tillæg i settingsGuard)
const DEFAULT_MONTHLY_HOUR_LIMIT = 180;
const MAX_MONTHLY_HOUR_LIMIT = 400;

const monthNames = ['januar', 'februar', 'marts', 'april', 'maj', 'juni',
    'juli', 'august', 'september', 'oktober', 'november', 'december'];

const MONTH_KEY = /^\d{4}-(0[1-9]|1[0-2])$/;

function monthKeyOf(date) {
    return `${date.getUTCFullYear()}-${String(date.getUTCMonth() + 1).padStart(2, '0')}`;
}

function parseMonthKey(value) {
    if (typeof value !== 'string' || !MONTH_KEY.test(value)) {
        return null;
    }
    const [year, month] = value.split('-').map(Number);
    return new Date(Date.UTC(year, month - 1, 1));
}

function monthRange(key) {
    const from = parseMonthKey(key);
    return { from, to: new Date(Date.UTC(from.getUTCFullYear(), from.getUTCMonth() + 1, 0)) };
}

function addMonths(key, count) {
    const first = parseMonthKey(key);
    return monthKeyOf(new Date(Date.UTC(first.getUTCFullYear(), first.getUTCMonth() + count, 1)));
}

function monthName(key) {
    return monthNames[Number(key.slice(5, 7)) - 1];
}

function hourLimitOf(settings) {
    return settings?.monthlyHourLimit ?? DEFAULT_MONTHLY_HOUR_LIMIT;
}

module.exports = {
    DEFAULT_MONTHLY_HOUR_LIMIT, MAX_MONTHLY_HOUR_LIMIT,
    monthKeyOf, parseMonthKey, monthRange, addMonths, monthName, hourLimitOf,
};
