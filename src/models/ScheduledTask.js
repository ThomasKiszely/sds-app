const mongoose = require('mongoose');
const { scheduledTaskStatuses } = require('../utils/scheduledTaskStatus');
const { timePattern } = require('../utils/timePattern');

// Et planlagt besøg: én rengøringsplan på én dato.
// CleaningTask er en linje i planen; her samles de linjer, der falder på datoen.
const scheduledTaskSchema = new mongoose.Schema({
   planId: { type: mongoose.Schema.Types.ObjectId, ref: "CleaningPlan", required: true },
   customerId: { type: mongoose.Schema.Types.ObjectId, ref: "Customer", required: true },
   locationId: { type: mongoose.Schema.Types.ObjectId, ref: "Location", required: true },

  // Midnat UTC for den planlagte dag
    date: { type: Date, required: true },

    // Starttidspunkt "HH:MM" på dagen. null indtil planlæggeren lægger besøget på tavlen.
    startTime: { type: String, match: timePattern, default: null },
    // Sluttidspunkt "HH:MM". null = regnes ud fra starttid og forventet tid.
    endTime: { type: String, match: timePattern, default: null },

    // Tildelte medarbejdere. Tom liste betyder "ingen tildelt".
    employeeIds: [{ type: mongoose.Schema.Types.ObjectId, ref: "User" }],

    status: {
        type: String,
        enum: Object.values(scheduledTaskStatuses),
        default: scheduledTaskStatuses.planned,
        required: true,
    },

  expectedMinutes: { type: Number, required: true, default: 0 },

  // Kopi af planens linjer på genereringstidspunktet
    tasks: [{
     cleaningTaskId: { type: mongoose.Schema.Types.ObjectId, ref: "CleaningTask" },
     name: String,
      roomName: String,
       minutes: Number,
   }],

  createdAt: { type: Date, default: Date.now },
});

// Nøglen der forhindrer dubletter, når der genereres flere gange
scheduledTaskSchema.index({ planId: 1, date: 1 }, { unique: true });
scheduledTaskSchema.index({ date: 1 });
// Tavlen slår op pr. medarbejder og uge
scheduledTaskSchema.index({ employeeIds: 1, date: 1 });

module.exports = mongoose.model("ScheduledTask", scheduledTaskSchema);