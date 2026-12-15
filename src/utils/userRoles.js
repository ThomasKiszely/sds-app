const userRoles = {
    admin: "admin",
    planner: "planner",
    cleaner: "cleaner",
    seller: "seller",
    sellerPlanner: "sellerPlanner",
};

// Rollegrupper til adgangskontrol på ruter (bruges med requireRole(...gruppe))
const roleGroups = {
    // Tilbud, beregning, planer og kontrakter – indeholder priser
    sales: [userRoles.admin, userRoles.seller, userRoles.sellerPlanner],
    // Kunder og lokationer – planner må se adresser
    customers: [userRoles.admin, userRoles.seller, userRoles.planner, userRoles.sellerPlanner],
    // Medarbejdere, planlægning, opgaver og lokaler (læse)
    planning: [userRoles.admin, userRoles.planner, userRoles.sellerPlanner],
};

module.exports = { userRoles, roleGroups };
