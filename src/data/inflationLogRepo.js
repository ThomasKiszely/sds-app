const InflationLog = require('../models/InflationLog');

async function findByYear(year) {
    return InflationLog.findOne({ year });
}

//$lt er "less than" operator, så vi kan tjekke, om der findes en log for et tidligere år
async function existsBeforeYear(year) {
    return InflationLog.exists({ year: { $lt: year } });
}

async function create(data){
    return InflationLog.create(data);
}

module.exports = {
    findByYear,
    existsBeforeYear,
    create
};