const customerService = require("../services/customerService");
const customerGroupService = require("../services/customerGroupService");
const cleaningPlanService = require("../services/cleaningPlanService");
const locationService = require("../services/locationService");
const contractService = require("../services/contractService");
const systemSettingsService = require("../services/systemSettingsService");
const newPlanDraftService = require("../services/newPlanDraftService");

function renderCustomerList(req, res, customers, total) {
    const filter = req.query.filter || "active";
    const search = req.query.search || "";
    const sort = req.query.sort || "name";
    const page = Number(req.query.page) || 1;
    const pageSize = 20;
    const buildingFilter = req.query.buildingFilter || "all";

    return res.render("customers/list", {
        customers,
        buildingFilter,
        user: req.session.user,
        filter,
        search,
        sort,
        page,
        pageSize,
        total
    });
}


// -----------------------------
// API ENDPOINTS (JSON)
// -----------------------------

async function createCustomer(req, res, next) {
    try {
        const customer = await customerService.createCustomer(req.body);
        return res.status(201).json({ success: true, customer });
    } catch (error) {
        next(error);
    }
}

async function getCustomer(req, res, next) {
    try {
        const customer = await customerService.getCustomerById(req.params.id);
        return res.status(200).json({ success: true, customer });
    } catch (error) {
        next(error);
    }
}

async function updateCustomer(req, res, next) {
    try {
        await customerService.updateCustomer(req.params.id, req.body);

        // HTMX toast
        res.setHeader("HX-Trigger", JSON.stringify({ toast: "Kunde opdateret" }));

        // Render kundedetaljer
        return res.render("customers/details", await customerGroupService.getCustomerPage(req.params.id, req.session.user));

    } catch (error) {
        if (error.isUserError) {
            res.setHeader("HX-Trigger", JSON.stringify({ toast: error.message }));
            return res.status(error.status).end();
        }

        next(error);
    }
}


async function deleteCustomer(req, res, next) {
    try {
        await customerService.deleteCustomer(req.params.id);

        const filter = req.query.filter || "active";
        const search = req.query.search || "";
        const sort = req.query.sort || "name";
        const page = Number(req.query.page) || 1;
        const pageSize = 20;

        const { customers, total } = await customerService.listCustomers(
            filter,
            search,
            sort,
            page,
            pageSize
        );

        return renderCustomerList(req, res, customers, total);
    } catch (error) {
        next(error);
    }
}


async function reactivateCustomer(req, res, next) {
    try {
        await customerService.reactivateCustomer(req.params.id);

        const filter = req.query.filter || "inactive";
        const search = req.query.search || "";
        const sort = req.query.sort || "name";
        const page = Number(req.query.page) || 1;
        const pageSize = 20;

        const { customers, total } = await customerService.listCustomers(
            filter,
            search,
            sort,
            page,
            pageSize
        );

        return renderCustomerList(req, res, customers, total);
    } catch (error) {
        next(error);
    }
}


// -----------------------------
// VIEW ENDPOINTS (HTMX + EJS)
// -----------------------------

/*async function listCustomers(req, res, next) {
    try {
        const customers = await customerService.listCustomers();
        return res.render("customers/list", {
            customers,
            user: req.session.user
        });
    } catch (error) {
        next(error);
    }
}*/

async function listCustomers(req, res, next) {
    try {
        const filter = req.query.filter || "active";
        const search = req.query.search || "";
        const sort = req.query.sort || "name";
        const page = Number(req.query.page) || 1;
        const pageSize = 20;

        const { customers, total } = await customerService.listCustomers(
            filter,
            search,
            sort,
            page,
            pageSize,
            req.query.buildingFilter
        );

        return renderCustomerList(req, res, customers, total);
    } catch (error) {
        next(error);
    }
}




async function customerDetails(req, res, next) {
    try {
        return res.render("customers/details", await customerGroupService.getCustomerPage(req.params.id, req.session.user));
    } catch (error) {
        next(error);
    }
}

async function updateGroupDiscount(req, res, next) {
    try {
        await customerGroupService.updateGroupDiscount(req.params.id, req.body.groupDiscountPercent);

        res.setHeader("HX-Trigger", JSON.stringify({ toast: "Grupperabat gemt" }));
        return res.render("customers/details", await customerGroupService.getCustomerPage(req.params.id, req.session.user));
    } catch (error) {
        next(error);
    }
}


async function editCustomerForm(req, res, next) {
    try {
        const customer = await customerService.getCustomerById(req.params.id);
        return res.render("customers/edit", { customer });
    } catch (error) {
        next(error);
    }
}

async function customerPlans(req, res, next) {
    try {
        const customerId = req.params.id;

        const locations = await locationService.getLocationsForCustomer(customerId);

        const plans = [];

        for (const loc of locations) {
            const locPlans = await cleaningPlanService.getPlansForLocation(loc._id);

            for (const p of locPlans) {
                const contract = await contractService.findByPlanId(p._id);

                plans.push({
                    ...p.toObject(),
                    location: loc,
                    contract // ← NYT
                });
            }
        }


        return res.render("customers/plans", {
            customerId,
            plans,
            user: req.session.user
        });

    } catch (err) {
        next(err);
    }
}

async function createCustomerView(req, res, next) {
    try {
        const customer = await customerService.createCustomer(req.body);

        // Hvis vi kommer fra newPlanDraft-flowet
        if (req.body.flow === "newPlanDraft") {
            // Gem kunden i draft-session
            if (!req.session.planDraft) {
                const systemSettings = await systemSettingsService.getSettings();
                req.session.planDraft = newPlanDraftService.initDraft(systemSettings);
            }
            req.session.planDraft.customerId = customer._id;

            return res.redirect(`/newPlanDraft/summary`);
        }

        // Hvis vi kommer fra newPlan-flow
        if (req.body.flow === "newPlan") {
            return res.redirect(`/newPlanDraft/customer?customerId=${customer._id}`);
        }

        // Ellers normal flow
        const filter = req.query.filter || "active";
        const search = req.query.search || "";
        const sort = req.query.sort || "name";
        const page = Number(req.query.page) || 1;
        const pageSize = 20;

        const { customers, total } = await customerService.listCustomers(
            filter,
            search,
            sort,
            page,
            pageSize
        );

        return renderCustomerList(req, res, customers, total);

    } catch (error) {
        return res.status(400).send(error.message);
    }
}



module.exports = {
    // API
    createCustomer,
    getCustomer,
    updateCustomer,
    updateGroupDiscount,
    deleteCustomer,
    reactivateCustomer,

    // Views
    listCustomers,
    customerDetails,
    editCustomerForm,
    customerPlans,
    createCustomerView,
};
