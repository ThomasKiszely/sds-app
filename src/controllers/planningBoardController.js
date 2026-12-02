const planningBoardService = require('../services/planningBoardService');
const { parseIsoDate, todayUtc, mondayOf, addDays, toIsoDate } = require('../utils/scheduleRules');
const { isObjectId } = require('../utils/isObjectId');
const { userError } = require('../utils/userError');
const { formatDuration } = require('../utils/durationUtil');
const { TRAVEL_MINUTES_BETWEEN_LOCATIONS } = require('../utils/planningBoard');

// ?week=YYYY-MM-DD (en hvilken som helst dag i ugen). Uden: indeværende uge.
function weekStartFrom(value) {
    if (value === undefined || value === '') return mondayOf(todayUtc());
    const date = parseIsoDate(value);
    if (!date) throw userError('Vælg en gyldig uge.');
    return mondayOf(date);
}

// Valgfrit id: tom streng = intet
function optionalId(value, message) {
    if (value === undefined || value === '') return null;
    if (!isObjectId(value)) throw userError(message);
    return value;
}

function render(res, board, warnings) {
    const weekStart = parseIsoDate(board.weekStart);
    return res.render('planningBoard/page', {
        board,
        warnings,
        prevWeek: toIsoDate(addDays(weekStart, -7)),
        nextWeek: toIsoDate(addDays(weekStart, 7)),
        formatDuration,
        travelEstimateMinutes: TRAVEL_MINUTES_BETWEEN_LOCATIONS,
    });
}

// GET /planningBoard?week (HTMX -> #content)
async function showBoard(req, res, next) {
    try {
        const board = await planningBoardService.getBoard(weekStartFrom(req.query.week));
        return render(res, board, null);
    } catch (error) {
        next(error);
    }
}

// POST /planningBoard/move (HTMX -> #content)
async function moveTask(req, res, next) {
    try {
        const { week, taskId, employeeId, fromEmployeeId, date } = req.body;
        if (!isObjectId(taskId)) throw userError('Ugyldig opgave.');
        const day = parseIsoDate(date);
        if (!day) throw userError('Ugyldig dato.');

        const { board, warnings } = await planningBoardService.moveTask({
            weekStart: weekStartFrom(week),
            taskId,
            employeeId: optionalId(employeeId, 'Ugyldig medarbejder.'),
            fromEmployeeId: optionalId(fromEmployeeId, 'Ugyldig medarbejder.'),
            date: day,
        });
        return render(res, board, warnings);
    } catch (error) {
        next(error);
    }
}

module.exports = {
    showBoard,
    moveTask,
};
