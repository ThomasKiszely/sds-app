const { categoryTypes } = require("./categoryEnum");
const { frequencies, frequencyLabels } = require("./frequencyEnum");
const { daysLabels } = require("./dayEnum");
const { calculateProgramCodeForRoom } = require("./programCodeUtil");

// Tekst til bemærkningerne, fx "Aftørring af badekar – Hver anden uge, fredag"
function describeAddOn(task) {
    const frequency = frequencyLabels[task.frequency] || task.frequency;

    const dayNames = Object.keys(daysLabels)
        .filter(day => (task.days || []).includes(day))
        .map(day => daysLabels[day].toLowerCase())
        .join(", ");

    return `${task.name} – ${[frequency, dayNames].filter(Boolean).join(", ")}`;
}

function groupSdsTasksByRoom(tasks) {
    const rooms = {};

    for (const t of tasks) {

        // Kun SDS-opgaver skal grouped
        const isSds =
            t.category === categoryTypes.daily ||
            t.category === categoryTypes.floor ||
            t.category === categoryTypes.inventory;

        if (!isSds && !t.isAddOn) continue;

        // SDS-opgaver SKAL have rum og også ekstraopgaver
        if (!t.roomName || t.roomName.trim() === "") continue;

        if (!rooms[t.roomName]) {
            rooms[t.roomName] = { sds: [], addOns: [] };
        }

        //små opgaver holdes ude af programkoden
        if (t.isAddOn) {
            rooms[t.roomName].addOns.push(t);
        } else {
            rooms[t.roomName].sds.push(t);
        }
    }

    // Beregn programkode pr rum
    for (const roomName of Object.keys(rooms)) {
        const { sds: sdsTasks, addOns } = rooms[roomName];

        // Sortér SDS-opgaver efter kategori (daily, floor, inventory)
        sdsTasks.sort((a, b) => a.category.localeCompare(b.category));

        rooms[roomName].programCode = calculateProgramCodeForRoom(sdsTasks);

        // SDS-opgaver der ikke sker ugentligt indgår ikke i programkoden (kun days.length tælles),
        // så de vises i stedet som bemærkninger på rummet (fx "Radiatorer – Halvårlig")
        const irregularNotes = sdsTasks
            .filter(t => t.frequency && t.frequency !== frequencies.weekly)
            .map(t => `${t.name} – ${frequencyLabels[t.frequency] || t.frequency}`);

        rooms[roomName].extraNotes = [...irregularNotes,
            ...addOns.map(describeAddOn)];
    }

    return rooms;
}

module.exports = { groupSdsTasksByRoom };
