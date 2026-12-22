document.addEventListener("htmx:confirm", (event) => {
    const form = event.target.closest("[data-active-plan-count]");
    if (!form) return;

    const activePlanCount = Number(form.dataset.activePlanCount);
    if (activePlanCount === 0) return;

    const newRate = form.elements.groupDiscountPercent.value.replace(".", ",");
    const plans = activePlanCount === 1 ? "1 aktiv aftale" : `${activePlanCount} aktive aftaler`;

    event.preventDefault();
    const isConfirmed = window.confirm(
        `Sæt grupperabatten til ${newRate} %?\n\n` +
        `${plans} får den nye pris med det samme. Prisen stiger for aftaler, der har en højere rabat i dag.`
    );
    if (isConfirmed) event.detail.issueRequest(true);
});
