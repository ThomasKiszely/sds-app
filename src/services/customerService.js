const customerRepo = require("../data/customerRepo");
const planRepo = require("../data/cleaningPlanRepo");
const { validateCVR } = require("../utils/validateCVR");
const { validateCustomerNumber } = require("../utils/validateCustomerNumber");
const { userError, ensureExists } = require("../utils/userError");
const { isCustomerGroup } = require("../utils/customerGroup");

const locationRepo = require("../data/locationRepo");
const { normalizeAddress, hasZipAndCity, ADDRESS_FORMAT_MESSAGE } = require("../utils/addressUtil");

async function createCustomer(data) {
    delete data.groupDiscountPercent;

    // Trim
    data.customerNumber = data.customerNumber?.trim();
    data.customerName = data.customerName.trim();
    data.customerEmail = data.customerEmail.trim();
    data.phoneNumber = data.phoneNumber.trim();
    data.billingAddress = data.billingAddress.trim();
    data.customerAddress = data.customerAddress.trim();
    data.contactPerson.name = data.contactPerson.name.trim();
    data.contactPerson.email = data.contactPerson.email.trim();
    data.contactPerson.phone = data.contactPerson.phone.trim();

    // Adresser (kundeadressen bruges i tilbud, kontrakt og PDF)
    data.customerAddress = normalizeAddress(data.customerAddress);
    data.billingAddress = normalizeAddress(data.billingAddress);
    if (!hasZipAndCity(data.customerAddress)) {
        throw userError(ADDRESS_FORMAT_MESSAGE, 400);
    }

    // Kundenummer
    if (!validateCustomerNumber(data.customerNumber)) {
        throw userError("Kundenummer skal være 8 cifre", 400);
    }

    // CVR
    if (data.cvr && !validateCVR(data.cvr)) {
        throw userError("CVR er ugyldig", 400);
    }

    // 1) Opret kunden
    const customer = await customerRepo.createCustomer(data);

    // 2) Opret default lokation
    await locationRepo.createLocation({
        customerId: customer._id,
        name: customer.customerName,          // fx "Zenvo"
        address: customer.customerAddress,    // kundens adresse
        contactPerson: customer.contactPerson // samme kontaktperson
    });

    return customer;
}


async function getCustomerById(id) {
    const customer = await customerRepo.getCustomerById(id);
    ensureExists(customer, "Kunde findes ikke", 404);
    return customer.toObject();
}

async function getGroupDiscountPercent(customerId) {
    if (!customerId) return 0;

    const locations = await locationRepo.getLocationsForCustomer(customerId);
    return isCustomerGroup(locations.length) ? customerRepo.getGroupDiscountPercent(customerId) : 0;
}

async function updateCustomer(id, data) {
    delete data.groupDiscountPercent;

    const customer = await customerRepo.getCustomerById(id);
    ensureExists(customer, "Kunde findes ikke", 404);

    // Trim
    if (data.customerName) data.customerName = data.customerName.trim();
    if (data.customerEmail) data.customerEmail = data.customerEmail.trim();
    if (data.phoneNumber) data.phoneNumber = data.phoneNumber.trim();

    if (data.customerAddress !== undefined) {
        data.customerAddress = normalizeAddress(data.customerAddress);
        if (!hasZipAndCity(data.customerAddress)) {
            throw userError(ADDRESS_FORMAT_MESSAGE, 400);
        }
    }
    if (data.billingAddress) data.billingAddress = normalizeAddress(data.billingAddress);

    const updated = await customerRepo.updateCustomer(id, data);
    return updated.toObject();
}

async function deleteCustomer(id) {
    const customer = await customerRepo.getCustomerById(id);
    ensureExists(customer, "Kunde findes ikke", 404);

    await customerRepo.softDeleteCustomer(id);
}

async function listCustomers(filter, search, sort, page, pageSize, buildingFilter = "all") {
    const buildingCounts = await locationRepo.countBuildingsPerCustomer();
    const buildingCountOf = (customerId) => buildingCounts.get(String(customerId)) || 0;
    const groupCustomerIds = [...buildingCounts.keys()].filter(id => isCustomerGroup(buildingCountOf(id)));

    const { customers, total } = await customerRepo.listCustomers({
        filter,
        search,
        sort,
        page,
        pageSize,
        buildingFilter,
        groupCustomerIds
    });

    return {
        customers: customers.map(customer => ({
            ...customer.toObject(),
            buildingCount: buildingCountOf(customer._id),
            isGroup: isCustomerGroup(buildingCountOf(customer._id))
        })),
        total
    };
}




async function getPlansForCustomer(customerId) {
    return planRepo.findByCustomerId(customerId);
}

async function reactivateCustomer(id) {
    const customer = await customerRepo.getCustomerById(id);
    ensureExists(customer, "Kunde findes ikke", 404);

    return customerRepo.updateCustomer(id, { isDeleted: false });
}

async function getActiveCustomers() {
    return await customerRepo.getActiveCustomers();
}

async function searchCustomers(search) {
    const { customers } = await listCustomers("active", search, "name", 1, 20);
    return customers;
}


module.exports = {
    createCustomer,
    getCustomerById,
    getGroupDiscountPercent,
    updateCustomer,
    deleteCustomer,
    listCustomers,
    getPlansForCustomer,
    reactivateCustomer,
    getActiveCustomers,
    searchCustomers
};
