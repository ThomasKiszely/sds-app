// Planlægningstavlen: træk et besøg fra "Ikke besat" ind på en medarbejder og dag,
// mellem celler, eller tilbage til listen. Serveren regner timer, køretid og
// advarsler om og tegner #content forfra.

(function () {
    function postMove(board, item, from, to) {
        htmx.ajax('POST', '/planningBoard/move', {
            target: '#content',
            swap: 'innerHTML',
            values: {
                week: board.dataset.week,
                taskId: item.dataset.taskId,
                fromEmployeeId: from.dataset.employeeId || '',
                employeeId: to.dataset.employeeId || '',
                // Listen har ingen dato: besøget beholder sin dag
                date: to.dataset.date || item.dataset.date,
            },
        });
    }

    function initPlanningBoard() {
        const board = document.querySelector('[data-planning-board]');
        if (!board || board._planningBoardInit || typeof Sortable === 'undefined') return;
        board._planningBoardInit = true;

        board.querySelectorAll('.pb-dropzone').forEach(zone => {
            new Sortable(zone, {
                group: 'planning-board',
                animation: 150,
                draggable: '[data-task-id]',
                // Rækkefølgen i en celle styres af starttiden, ikke af træk
                sort: false,
                onEnd: function (evt) {
                    if (evt.from === evt.to) return;
                    postMove(board, evt.item, evt.from, evt.to);
                },
            });
        });
    }

    // Afvist flytning (fx dato uden for ugen): Sortable har allerede flyttet kortet
    // i browseren, så hent tavlen igen. Fejlteksten vises af toast.js.
    document.body.addEventListener('htmx:responseError', function (evt) {
        if (evt.detail.requestConfig?.path !== '/planningBoard/move') return;
        const board = document.querySelector('[data-planning-board]');
        if (!board) return;
        htmx.ajax('GET', `/planningBoard?week=${board.dataset.week}`, { target: '#content', swap: 'innerHTML' });
    });

    document.addEventListener('htmx:load', initPlanningBoard);
    document.addEventListener('htmx:afterSwap', initPlanningBoard);
    // history.js gendanner #content med innerHTML ved tilbage/frem
    window.addEventListener('popstate', () => setTimeout(initPlanningBoard, 0));
    document.addEventListener('DOMContentLoaded', initPlanningBoard);
})();
