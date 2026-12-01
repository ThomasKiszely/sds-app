// Status på et planlagt besøg. "inProgress" og "completed" sættes først,
// når tjek ind og afslut besøg findes.
module.exports.scheduledTaskStatuses = {
    planned: "planned",
    inProgress: "inProgress",
    completed: "completed",
};

module.exports.scheduledTaskStatusLabels = {
    planned: "Planlagt",
    inProgress: "I gang",
    completed: "Afsluttet",
};
