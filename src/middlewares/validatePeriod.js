const { userError } = require('../utils/userError');
const { parseIsoDate, todayUtc, mondayOf, addDays, daysBetween } = require('../utils/scheduleRules');

const MAX_PERIOD_DAYS = 92;

// Sætter req.period = { from, to } som Date (midnat UTC).
// defaultToCurrentWeek: uden datoer vises indeværende uge (man–søn).
function validatePeriod({ defaultToCurrentWeek = false } = {}) {
      return (req, res, next) => {
          const source = req.method === 'GET' ? req.query : req.body;

            if (defaultToCurrentWeek && !source.from && !source.to) {
              const from = mondayOf(todayUtc());
           req.period = { from, to: addDays(from, 6) };
           return next();
       }

      const from = parseIsoDate(source.from);
     const to = parseIsoDate(source.to);

       if (!from || !to) throw userError('Vælg en gyldig fra- og til-dato.');
      if (to < from) throw userError('Til-datoen skal ligge efter fra-datoen.');
     if (daysBetween(from, to) + 1 > MAX_PERIOD_DAYS) {
           throw userError(`Perioden må højst være ${MAX_PERIOD_DAYS} dage.`);
      }

      req.period = { from, to };
       next();
   };
}

module.exports = { validatePeriod };