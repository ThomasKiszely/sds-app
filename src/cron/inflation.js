//Bestemmer hvornår inflationsjusteringen skal køres (1. januar kl. 03:00 dansk tid)
const cron = require('node-cron');
const inflationService = require('../services/inflationService');


/**
 * Starter den årlige indeksregulering (1. januar kl. 03:00 dansk tid)
 * og kører catch-up ved opstart, hvis serveren var nede 1. januar.
 * Kaldes fra server.js efter forbindelsen til MongoDB er oprettet.
 */
function startInflationCron() {
    cron.schedule('0 3 1 1 *', async () => {
        try {
            await inflationService.runInflationAdjustment();
        } catch (err) {
            console.error("❌ Inflations-justering fejlede:", err);
        }
    }, {
        timezone: 'Europe/Copenhagen',
        name: 'inflation',
        noOverlap: true
    });

    inflationService.runInflationCatchUp().catch(err => {
        console.error("❌ Inflations catch-up fejlede:", err);
    });

    console.log("Inflations-cron startet (1. januar kl. 03:00).");
}

module.exports = {
    startInflationCron,
};
