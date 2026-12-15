const planningBoardService = require('../services/planningBoardService');
const { parseIsoDate, todayUtc, mondayOf, addDays, toIsoDate } = require('../utils/scheduleRules');
const { isObjectId } = require('../utils/isObjectId');
const { timePattern } = require('../utils/timePattern');
const { userError } = require('../utils/userError');
const { formatDuration } = require('../utils/durationUtil');
const { TRAVEL_MINUTES_BETWEEN_LOCATIONS, MAX_SWAP_MOVES, idsInRejectionKey } = require('../utils/planningBoard');
const { DAY_KEYS } = require('../utils/fixedVisits');

// ?week=YYYY-MM-DD (en hvilken som helst dag i ugen). Uden: indeværende uge.
function weekStartFrom(value) {
    if (value === undefined || value === '') return mondayOf(todayUtc());
    const date = parseIsoDate(value);
    if (!date) throw userError('Vælg en gyldig uge.');
    return mondayOf(date);
}

function requireId(value, message) {
    if (!isObjectId(value)) throw userError(message);
    return value;
}

function requireTime(value, message) {
    if (typeof value !== 'string' || !timePattern.test(value)) throw userError(message);
    return value;
}

// Loft over afviste forslag i adressen. Så mange klikker ingen planlægger sig igennem.
const MAX_REJECTED = 50;

// ?rejected=<nøgle>,<nøgle>: forslag, planlæggeren har afvist i panelet. Gemmes ikke.
// En nøgle er et medarbejder-id, eller ved en ombytning id'er sat sammen (se idsInRejectionKey).
// Nøgler, der ikke består af gyldige id'er, ignoreres.
function rejectedIdsFrom(value) {
    if (typeof value !== 'string') return [];
    return value.split(',')
        .filter(key => idsInRejectionKey(key)?.every(isObjectId))
        .slice(0, MAX_REJECTED);
}

// ?panel=<besøg> / panel=<besøg>: besøget, der er åbent i panelet. Panelet tegnes med i svaret
// (hx-swap-oob i #overlay), så tavle og panel altid viser det samme.
// Kun ved HTMX-kald: ved fuld sideindlæsning findes #overlay allerede i layoutet.
async function panelFor(req, board, value, rejectedIds) {
    if (!req.get('HX-Request') || value === undefined || value === '') return { panelRequested: false, panel: null };
    if (!isObjectId(value)) return { panelRequested: true, panel: null };
    return { panelRequested: true, panel: await planningBoardService.getVisitPanel(board, value, rejectedIds) };
}

async function render(req, res, { board, warnings = null, notice = null }, panelValue, rejectedIds = []) {
    const weekStart = parseIsoDate(board.weekStart);
    const { panelRequested, panel } = await panelFor(req, board, panelValue, rejectedIds);
    return res.render('planningBoard/page', {
        board,
        warnings,
        notice,
        panel,
        panelRequested,
        todayIso: toIsoDate(todayUtc()),
        prevWeek: toIsoDate(addDays(weekStart, -7)),
        nextWeek: toIsoDate(addDays(weekStart, 7)),
        formatDuration,
        travelEstimateMinutes: TRAVEL_MINUTES_BETWEEN_LOCATIONS,
    });
}

// Fælles for alle ændringer: læs uge og besøg, kald servicen, tegn tavlen forfra (HTMX -> #content)
function action(readInput, run) {
    return async (req, res, next) => {
        try {
            const input = {
                weekStart: weekStartFrom(req.body.week),
                taskId: requireId(req.body.taskId, 'Ugyldigt besøg.'),
                ...readInput(req.body),
            };
            return await render(req, res, await run(input), req.body.panel);
        } catch (error) {
            next(error);
        }
    };
}

// GET /planningBoard?week&panel&rejected
async function showBoard(req, res, next) {
    try {
        const board = await planningBoardService.openWeek(weekStartFrom(req.query.week));
        return await render(req, res, { board }, req.query.panel, rejectedIdsFrom(req.query.rejected));
    } catch (error) {
        next(error);
    }
}

// POST /planningBoard/assign
const assignEmployee = action(
    body => ({ employeeId: requireId(body.employeeId, 'Vælg en medarbejder.') }),
    planningBoardService.assignEmployee
);

// POST /planningBoard/unassign
const removeEmployee = action(
    body => ({ employeeId: requireId(body.employeeId, 'Ugyldig medarbejder.') }),
    planningBoardService.removeEmployee
);

// reassignments=<besøg>:<afløser>,<besøg>:<afløser>: hvem der overtager de besøg, medarbejderen flyttes fra
function reassignmentsFrom(value) {
    if (typeof value !== 'string' || value === '') throw userError('Vælg hvem der overtager.');
    const pairs = value.split(',');
    if (pairs.length > MAX_SWAP_MOVES) throw userError('Der er for mange besøg i byttet.');
    return pairs.map(pair => {
        const parts = pair.split(':');
        if (parts.length !== 2) throw userError('Ugyldigt byt.');
        const [taskId, employeeId] = parts;
        return {
            taskId: requireId(taskId, 'Ugyldigt besøg.'),
            employeeId: requireId(employeeId, 'Vælg en afløser.'),
        };
    });
}

// POST /planningBoard/swap: godkend et forslag om at bytte en medarbejder over fra et andet besøg
const swapEmployee = action(
    body => ({
        employeeId: requireId(body.employeeId, 'Vælg en medarbejder.'),
        reassignments: reassignmentsFrom(body.reassignments),
    }),
    planningBoardService.swapEmployee
);

// fixedDays=monday&fixedDays=friday, kun når "Fast" er valgt
function fixedDaysFrom(body) {
    if (body.scope !== 'fixed') return [];
    const days = [].concat(body.fixedDays ?? []);
    if (days.length === 0) throw userError('Vælg mindst én ugedag til den faste aftale.');
    if (!days.every(day => DAY_KEYS.includes(day))) throw userError('Ugyldig ugedag.');
    return [...new Set(days)];
}

// POST /planningBoard/move: ny dato og/eller nyt tidspunkt (træk af kortet eller panelet)
const reschedule = action(
    body => {
        const date = parseIsoDate(body.date);
        if (!date) throw userError('Vælg en gyldig dato.');
        return {
            date,
            // Sluttiden regnes ud fra besøgets opgaver
            startTime: requireTime(body.startTime, 'Angiv et gyldigt starttidspunkt.'),
            // "Fast": tidspunkt og medarbejdere gentages hver uge på de valgte ugedage
            fixedDays: fixedDaysFrom(body),
        };
    },
    planningBoardService.reschedule
);

// POST /planningBoard/fixed/stop
const stopFixed = action(() => ({}), planningBoardService.stopFixed);

module.exports = {
    showBoard,
    stopFixed,
    assignEmployee,
    removeEmployee,
    swapEmployee,
    reschedule,
};
