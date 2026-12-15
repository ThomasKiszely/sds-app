// Planlægningstavlen med tidsakse.
// - Træk en medarbejder fra listen ind på et besøg (eller panelets felt) for at tildele.
// - Træk et besøgskort til en anden dag eller tid for at flytte det.
// - Klik på et kort åbner besøgspanelet; det følger med i hvert svar fra serveren.
// Serveren regner timer, køretid og konflikter og tegner #content forfra.

(function () {
    const SNAP_MINUTES = 15;

    // Overlever at #content tegnes forfra
    let filter = 'all';
    let search = '';
    let drag = null;

    const boardEl = () => document.querySelector('[data-planning-board]');
    const openPanelId = () => document.querySelector('#overlay [data-pboard-panel]')?.dataset.pboardPanel || null;

    function toMinutes(time) {
        const [h, m] = time.split(':').map(Number);
        return h * 60 + m;
    }

    function toTime(minutes) {
        const clamped = Math.min(Math.max(Math.round(minutes), 0), 23 * 60 + 59);
        return `${String(Math.floor(clamped / 60)).padStart(2, '0')}:${String(clamped % 60).padStart(2, '0')}`;
    }

    function post(path, values) {
        const board = boardEl();
        htmx.ajax('POST', path, {
            target: '#content',
            swap: 'innerHTML',
            values: { week: board.dataset.week, ...values },
        });
    }

    function toast(message) {
        // toast.js lægger showCenterToast globalt
        if (typeof window.showCenterToast === 'function') window.showCenterToast(message);
    }

    // ------------ Medarbejder -> besøg ------------

    function conflictOf(target, employeeId) {
        try {
            return JSON.parse(target.dataset.conflicts || '{}')[employeeId] || null;
        } catch {
            return null;
        }
    }

    // Fx "Anna Holm kommer op på 186 t i december. Grænsen er 180 t", eller null
    function hourWarningOf(target, employeeId) {
        try {
            return JSON.parse(target.dataset.hourWarnings || '{}')[employeeId] || null;
        } catch {
            return null;
        }
    }

    function markAvailability(board, employeeId) {
        board.classList.toggle('is-dragging-employee', Boolean(employeeId));
        board.querySelectorAll('.pboard-card').forEach(card => {
            const available = (card.dataset.available || '').split(' ').includes(employeeId);
            card.classList.toggle('is-available', Boolean(employeeId) && available);
        });
    }

    function clearDropTarget() {
        document.querySelectorAll('.is-drop-ok, .is-drop-blocked').forEach(el => {
            el.classList.remove('is-drop-ok', 'is-drop-blocked');
        });
    }

    function showDropTarget(target) {
        if (target.classList.contains('is-drop-ok') || target.classList.contains('is-drop-blocked')) return;
        clearDropTarget();
        const conflict = conflictOf(target, drag.employeeId);
        target.classList.add(conflict ? 'is-drop-blocked' : 'is-drop-ok');
        const label = target.querySelector('.pboard-card-drop');
        if (label) label.textContent = conflict ? conflict : `Slip for at tildele ${drag.firstName}`;
    }

    // ------------ Besøg -> ny dag/tid ------------

    function removePreview() {
        document.querySelectorAll('.pboard-drop-preview').forEach(el => el.remove());
    }

    // Starttid ud fra musens position i dagens kolonne, afrundet til et kvarter
    function startFromPointer(col, clientY) {
        const board = boardEl();
        const hourPx = Number(board.dataset.hourPx);
        const from = Number(board.dataset.axisFrom) * 60;
        const to = Number(board.dataset.axisTo) * 60;
        const y = clientY - col.getBoundingClientRect().top;
        const raw = from + (y / hourPx) * 60 - drag.grabMinutes;
        const snapped = Math.round(raw / SNAP_MINUTES) * SNAP_MINUTES;
        return Math.min(Math.max(snapped, from), to - Math.min(drag.duration, to - from));
    }

    function showPreview(col, start) {
        const board = boardEl();
        const hourPx = Number(board.dataset.hourPx);
        const from = Number(board.dataset.axisFrom) * 60;
        let preview = col.querySelector('.pboard-drop-preview');
        if (!preview) {
            removePreview();
            preview = document.createElement('div');
            preview.className = 'pboard-drop-preview';
            col.appendChild(preview);
        }
        preview.style.top = `${((start - from) * hourPx) / 60 + 2}px`;
        preview.style.height = `${Math.max((drag.duration * hourPx) / 60 - 4, 20)}px`;
        preview.textContent = `${toTime(start)}–${toTime(start + drag.duration)}`;
    }

    // ------------ Fælles træk-hændelser ------------

    document.addEventListener('dragstart', function (evt) {
        const board = boardEl();
        if (!board) return;

        const member = evt.target.closest?.('.pboard-staff-member');
        if (member && board.contains(member)) {
            drag = {
                kind: 'employee',
                employeeId: member.dataset.employeeId,
                firstName: member.dataset.name.split(' ')[0],
                source: member,
            };
            evt.dataTransfer.effectAllowed = 'copy';
            evt.dataTransfer.setData('text/plain', member.dataset.name);
            member.classList.add('is-dragging');
            markAvailability(board, drag.employeeId);
            return;
        }

        const card = evt.target.closest?.('.pboard-card');
        if (card && board.contains(card)) {
            const hourPx = Number(board.dataset.hourPx);
            const onAxis = Boolean(card.closest('.pboard-col'));
            drag = {
                kind: 'visit',
                taskId: card.dataset.taskId,
                duration: Number(card.dataset.duration),
                // Hvor på kortet der blev grebet, så kortet ikke hopper under musen
                grabMinutes: onAxis ? ((evt.clientY - card.getBoundingClientRect().top) / hourPx) * 60 : 0,
                source: card,
            };
            evt.dataTransfer.effectAllowed = 'move';
            evt.dataTransfer.setData('text/plain', card.dataset.taskId);
            requestAnimationFrame(() => card.classList.add('is-moving'));
        }
    });

    document.addEventListener('dragover', function (evt) {
        if (!drag) return;

        if (drag.kind === 'employee') {
            const target = evt.target.closest?.('[data-drop-task]');
            if (!target) return clearDropTarget();
            evt.preventDefault();
            evt.dataTransfer.dropEffect = 'copy';
            showDropTarget(target);
            return;
        }

        const col = evt.target.closest?.('.pboard-col');
        if (!col) return removePreview();
        evt.preventDefault();
        evt.dataTransfer.dropEffect = 'move';
        showPreview(col, startFromPointer(col, evt.clientY));
    });

    document.addEventListener('drop', function (evt) {
        if (!drag) return;

        if (drag.kind === 'employee') {
            const target = evt.target.closest?.('[data-drop-task]');
            if (!target) return;
            evt.preventDefault();
            const conflict = conflictOf(target, drag.employeeId);
            // Tavlen dobbeltbooker ikke: forklar i stedet for at tildele
            if (conflict) {
                toast(`${drag.firstName} kan ikke tage besøget: ${conflict.charAt(0).toLowerCase()}${conflict.slice(1)}.`);
                return;
            }
            // Over timegrænsen er tilladt, men planlæggeren skal sige ja til det
            const hourWarning = hourWarningOf(target, drag.employeeId);
            if (hourWarning && !window.confirm(`${hourWarning}. Vil du stadig sætte medarbejderen på?`)) return;
            post('/planningBoard/assign', { taskId: target.dataset.dropTask, employeeId: drag.employeeId });
            return;
        }

        const col = evt.target.closest?.('.pboard-col');
        if (!col) return;
        evt.preventDefault();
        const start = startFromPointer(col, evt.clientY);
        post('/planningBoard/move', {
            taskId: drag.taskId,
            date: col.dataset.date,
            startTime: toTime(start),
        });
    });

    document.addEventListener('dragend', function () {
        if (!drag) return;
        drag.source.classList.remove('is-dragging', 'is-moving');
        const board = boardEl();
        if (board) markAvailability(board, null);
        clearDropTarget();
        removePreview();
        drag = null;
    });

    // ------------ Panel, filter og søgning ------------

    // Alle kald til tavlen sender det åbne besøg med, så panelet tegnes med i svaret
    document.body.addEventListener('htmx:configRequest', function (evt) {
        if (!evt.detail.path.startsWith('/planningBoard')) return;
        const panelId = openPanelId();
        if (!panelId || evt.detail.parameters.panel || evt.detail.path.includes('panel=')) return;
        evt.detail.parameters.panel = panelId;
    });

    function syncSelection() {
        const panelId = openPanelId();
        document.querySelectorAll('.pboard-card.is-selected').forEach(card => {
            if (card.dataset.taskId !== panelId) card.classList.remove('is-selected');
        });
    }

    // Panelet lukkes af editor.js (luk-knap og Escape); fjern markeringen bagefter
    document.addEventListener('click', () => setTimeout(syncSelection, 0));
    document.addEventListener('keydown', evt => { if (evt.key === 'Escape') setTimeout(syncSelection, 0); });

    function applyFilter(board) {
        board.dataset.filter = filter;
        document.querySelectorAll('.pboard-filter [data-filter]').forEach(btn => {
            btn.setAttribute('aria-pressed', String(btn.dataset.filter === filter));
        });
    }

    function applySearch(board) {
        const query = search.trim().toLocaleLowerCase('da');
        board.querySelectorAll('.pboard-staff-member').forEach(member => {
            member.hidden = Boolean(query) && !member.dataset.name.toLocaleLowerCase('da').includes(query);
        });
    }

    document.addEventListener('click', function (evt) {
        const btn = evt.target.closest?.('.pboard-filter [data-filter]');
        const board = boardEl();
        if (!btn || !board) return;
        filter = btn.dataset.filter;
        applyFilter(board);
    });

    document.addEventListener('input', function (evt) {
        if (!evt.target.matches?.('[data-staff-search]')) return;
        search = evt.target.value;
        applySearch(boardEl());
    });

    // "Alle dage": vælg alle de ugedage, planen har besøg på
    document.addEventListener('click', function (evt) {
        const btn = evt.target.closest?.('[data-all-days]');
        if (!btn) return;
        btn.closest('.pboard-days').querySelectorAll('input[name="fixedDays"]:not(:disabled)')
            .forEach(input => { input.checked = true; });
    });

    // Sluttiden i panelet følger starttiden: start + besøgets varighed (fra opgaverne)
    document.addEventListener('input', function (evt) {
        const start = evt.target;
        if (!start.matches?.('[data-time-form] input[name="startTime"]')) return;
        const form = start.closest('[data-time-form]');
        const end = form.querySelector('[data-end-time]');
        end.textContent = start.value ? toTime(toMinutes(start.value) + Number(form.dataset.duration)) : '–';
    });

    // ------------ Opstart ------------

    function placeNowLine(board) {
        const line = board.querySelector('.pboard-now');
        if (!line) return;
        const now = new Date();
        const minutes = now.getHours() * 60 + now.getMinutes();
        const from = Number(board.dataset.axisFrom) * 60;
        const to = Number(board.dataset.axisTo) * 60;
        line.hidden = minutes < from || minutes > to;
        line.style.top = `${((minutes - from) * Number(board.dataset.hourPx)) / 60}px`;
    }

    // Samme uge tegnet forfra: behold scroll. Ny uge: rul til ugens første besøg.
    let savedScroll = null;

    document.addEventListener('htmx:beforeSwap', function () {
        const board = boardEl();
        const scroller = board?.querySelector('.pboard-cal-scroll');
        if (scroller) savedScroll = { week: board.dataset.week, top: scroller.scrollTop, left: scroller.scrollLeft };
    });

    function restoreScroll(board) {
        const scroller = board.querySelector('.pboard-cal-scroll');
        if (!scroller || scroller.dataset.placed) return;
        scroller.dataset.placed = '1';
        if (savedScroll && savedScroll.week === board.dataset.week) {
            scroller.scrollTop = savedScroll.top;
            scroller.scrollLeft = savedScroll.left;
            return;
        }
        const tops = [...board.querySelectorAll('.pboard-col .pboard-card')].map(c => c.offsetTop);
        scroller.scrollTop = tops.length ? Math.max(Math.min(...tops) - 24, 0) : 0;
    }

    function initPlanningBoard() {
        const board = boardEl();
        if (!board) return;
        // Træk kræver mus eller pen. På touch åbnes panelet, og der tilføjes med knapper.
        if (!window.matchMedia('(pointer: fine)').matches) {
            board.querySelectorAll('[draggable="true"]').forEach(el => el.setAttribute('draggable', 'false'));
        }
        applyFilter(board);
        applySearch(board);
        const searchInput = board.querySelector('[data-staff-search]');
        if (searchInput && searchInput.value !== search) searchInput.value = search;
        placeNowLine(board);
        restoreScroll(board);
        syncSelection();
    }

    // Afvist ændring: hent tavlen igen, så den viser det gemte. Fejlteksten vises af toast.js.
    // Ikke fra panelet: dets knapper ændrer intet på forhånd, og planlæggerens valg
    // (fx ugedagene i en fast aftale) skal blive stående, så de kan rettes og gemmes igen.
    document.body.addEventListener('htmx:responseError', function (evt) {
        if (!evt.detail.requestConfig?.path?.startsWith('/planningBoard/')) return;
        if (evt.detail.elt?.closest?.('.pboard-panel')) return;
        const board = boardEl();
        if (!board) return;
        htmx.ajax('GET', `/planningBoard?week=${board.dataset.week}`, { target: '#content', swap: 'innerHTML' });
    });

    document.addEventListener('htmx:afterSettle', initPlanningBoard);
    // history.js gendanner #content med innerHTML ved tilbage/frem
    window.addEventListener('popstate', () => setTimeout(initPlanningBoard, 0));
    document.addEventListener('DOMContentLoaded', initPlanningBoard);
    setInterval(() => { const board = boardEl(); if (board) placeNowLine(board); }, 60000);
})();
