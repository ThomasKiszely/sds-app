const mongoose = require('mongoose');
const { days } = require('../utils/dayEnum');
const { timePattern } = require('../utils/timePattern');

// Fast aftale for en rengøringsplans besøg på én ugedag: samme starttid og samme medarbejdere
// hver uge. Nye besøg får den, når de dannes, så planneren ikke skal planlægge dem igen.
// Sluttiden gemmes ikke her: den følger af hvert besøgs opgaver.
const fixedVisitSchema = new mongoose.Schema({
    planId: { type: mongoose.Schema.Types.ObjectId, ref: 'CleaningPlan', required: true },
    day: { type: String, enum: Object.values(days), required: true },
    startTime: { type: String, match: timePattern, required: true },
    employeeIds: [{ type: mongoose.Schema.Types.ObjectId, ref: 'User' }],
    updatedAt: { type: Date, default: Date.now },
});

fixedVisitSchema.index({ planId: 1, day: 1 }, { unique: true });

module.exports = mongoose.model('FixedVisit', fixedVisitSchema);
