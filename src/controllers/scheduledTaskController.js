const scheduledTaskService = require('../services/scheduledTaskService');
const { toIsoDate } = require('../utils/scheduleRules');
const { formatDuration } = require('../utils/durationUtil');
const { scheduledTaskStatusLabels } = require('../utils/scheduledTaskStatus');

async function renderPage(req, res, result) {
    const { from, to } = req.period;
    const days = await scheduledTaskService.listForPeriod(from, to);

    return res.render('scheduledTasks/page', {
        from: toIsoDate(from),
        to: toIsoDate(to),
        days,
        result,
        formatDuration,
    });
}

// GET /scheduledTasks?from&to (HTMX -> #content)
async function showPage(req, res, next) {
    try {
        return await renderPage(req, res, null);
    } catch (error) {
        next(error);
    }
}

// POST /scheduledTasks/generate (HTMX -> #content)
async function generate(req, res, next) {
    try {
        const result = await scheduledTaskService.generateForPeriod(req.period.from, req.period.to);
        return await renderPage(req, res, result);
    } catch (error) {
        next(error);
    }
}

// GET /scheduledTasks/:id (HTMX -> #overlay)
async function showDetails(req, res, next) {
    try {
        const task = await scheduledTaskService.getDetails(req.params.id);

        return res.render('scheduledTasks/_detailsDrawer', {
            task,
            statusLabels: scheduledTaskStatusLabels,
            formatDuration,
        });
    } catch (error) {
        next(error);
    }
}

module.exports = {
    showPage,
    generate,
    showDetails,
};