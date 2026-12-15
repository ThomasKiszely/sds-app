const userRepo = require('../data/userRepo');
const skillRepo = require('../data/skillRepo');
const scheduledTaskRepo = require('../data/scheduledTaskRepo');
const systemSettingsRepo = require('../data/systemSettingsRepo');
const { minutesByEmployee } = require('../utils/planningBoard');
const { monthRange, hourLimitOf } = require('../utils/monthlyHours');
const bcrypt = require('bcrypt');
const crypto = require('crypto');
const { userRoles } = require('../utils/userRoles');
const { userError } = require('../utils/userError');

// Hvem må oprette/ændre hvem?
// Admin må alt. Planner må alt undtagen admins. Andre må intet.
function canManage(actorRole, targetRole) {
    if (actorRole === userRoles.admin) {
        return Object.values(userRoles).includes(targetRole);
    }
    if (actorRole === userRoles.planner || actorRole === userRoles.sellerPlanner) {
        return [userRoles.planner, userRoles.seller, userRoles.sellerPlanner, userRoles.cleaner].includes(targetRole);
    }
    return false;
}

async function createUser({ userName, fullName, role, position, phoneNumber, email, address, employment }, actorRole) {
    if (!canManage(actorRole, role)) {
        throw userError("Du har ikke rettigheder til at oprette denne rolle", 403);
    }

    userName = userName.trim();
    fullName = fullName.trim();

    // Tjek om brugernavn findes
    const existing = await userRepo.findByName(userName);
    if (existing) {
        throw userError("Brugernavnet findes allerede", 400);
    }

    // Generér midlertidigt password
    const tempPassword = crypto.randomBytes(4).toString('hex');

    // Hash password
    const hashedPassword = await bcrypt.hash(tempPassword, 12);

    // Opret bruger
    const user = await userRepo.createUser({
        userName,
        fullName,
        position,
        phoneNumber,
        email,
        address,
        password: hashedPassword,
        role,
        employment,
        mustChangePassword: true,
        active: true
    });

    return {
        tempPassword,
        user: {
            id: user._id,
            userName: user.userName,
            fullName: user.fullName,
            position: user.position,
            phoneNumber: user.phoneNumber,
            email: user.email,
            address: user.address,
            role: user.role,
            employment: user.employment
        }
    };
}


async function deactivateUser(id) {
    const user = await userRepo.findById(id);
    if (!user) {
        throw userError("Bruger findes ikke", 404);
    }
    if (!user.active){
        throw userError("Bruger er allerede deaktiveret", 400);
    }
    await userRepo.deactivateUser(id);
}

async function reactivateUser(id) {
    const user = await userRepo.findById(id);
    if (!user) {
        throw userError("Bruger findes ikke", 404);
    }
    if (user.active){
        throw userError("Bruger er allerede aktiv", 400);
    }
    return await userRepo.reactivateUser(id);
}

async function getAllUsers() {
    return await userRepo.getAllUsers();
}

async function updatePassword(id, password, repeated) {

    // Trim whitespace
    password = (password || "").trim();
    repeated = (repeated || "").trim();

    if (password !== repeated) {
        throw userError("Kodeordene matcher ikke", 400);
    }

    if (!password || typeof password !== "string") {
        throw userError("Ugyldigt kodeord", 400);
    }

    if (password.length < 8) {
        throw userError("Kodeord skal være mindst 8 tegn", 400);
    }

    if (!/[A-Z]/.test(password)) {
        throw userError("Kodeord skal indeholde mindst ét stort bogstav", 400);
    }

    if (!/[a-z]/.test(password)) {
        throw userError("Kodeord skal indeholde mindst ét lille bogstav", 400);
    }

    if (!/[0-9]/.test(password)) {
        throw userError("Kodeord skal indeholde mindst ét tal", 400);
    }

    if (!/[!@#$%^&*(),.?":{}|<>]/.test(password)) {
        throw userError("Kodeord skal indeholde mindst ét specialtegn", 400);
    }

    const user = await userRepo.findById(id);
    if (!user) {
        throw userError("Bruger findes ikke", 404);
    }

    if (!user.active) {
        throw userError("Bruger er deaktiveret", 400);
    }

    const hashed = await bcrypt.hash(password, 12);

    const updated = await userRepo.updatePassword(id, hashed, false);

    return {
        id: updated._id,
        userName: updated.userName,
        fullName: updated.fullName,
        role: updated.role,
        active: updated.active
    };
}


async function resetPassword(id){
    const user = await userRepo.findById(id);
    if (!user) {
        throw userError("Bruger findes ikke", 404);
    }

    const tempPassword = crypto.randomBytes(4).toString('hex');

    const hashed = await bcrypt.hash(tempPassword, 12);

    const updated = await userRepo.updatePassword(id, hashed, true);

    return {
        tempPassword,
        user: {
            id: updated._id,
            userName: updated.userName,
            fullName: updated.fullName,
            role: updated.role,
            active: updated.active,
        }
    };
}

async function getUserById(id) {
    const user = await userRepo.findById(id);
    if (!user) {
        throw userError("Bruger findes ikke", 404);
    }
    return {
        id: user._id,
        userName: user.userName,
        fullName: user.fullName,
        position: user.position,
        phoneNumber: user.phoneNumber,
        email: user.email,
        address: user.address,
        role: user.role,
        active: user.active,
        createdAt: user.createdAt
    };
}

async function updateUser(id, { fullName, role, position, phoneNumber, email, address }, adminId) {

    const user = await userRepo.findById(id);
    if (!user) {
        throw userError("Bruger findes ikke", 404);
    }

    if (!user.active) {
        throw userError("Bruger er deaktiveret", 400);
    }

    // --- Business-regler for rolle ---
    if (role) {

        // Regel 1: Admin må ikke nedgradere sig selv
        if (id === adminId && role !== userRoles.admin) {
            throw userError("Du kan ikke nedgradere dig selv fra admin", 400);
        }

        // Regel 2: Kun admins må gøre andre til admin
        // (dette er ekstra sikkerhed)
        if (role === userRoles.admin && user.role !== userRoles.admin) {
            // admin ændrer en user til admin → OK
        }
    }

    const updated = await userRepo.updateUser(id, { fullName, role, position, phoneNumber, email, address });

    return {
        id: updated._id,
        userName: updated.userName,
        fullName: updated.fullName,
        position: updated.position,
        phoneNumber: updated.phoneNumber,
        email: updated.email,
        address: updated.address,
        role: updated.role,
        active: updated.active,
        createdAt: updated.createdAt
    };
}

async function getEmployeeOverview(month) {
    const { from, to } = monthRange(month);
    const [employees, tasks, settings] = await Promise.all([
        userRepo.getAllUsers(),
        scheduledTaskRepo.findForHours(from, to),
        systemSettingsRepo.getSettings(),
    ]);
    const minutes = minutesByEmployee(tasks.map(t => ({ ...t, employeeIds: t.employeeIds.map(String) })));
    return { employees, monthMinutes: Object.fromEntries(minutes), hourLimit: hourLimitOf(settings) };
}

async function getEmployeeForEdit(id, actorRole) {
    const user = await userRepo.findById(id);
    if (!user) {
        throw userError("Bruger findes ikke", 404);
    }
    if (!canManage(actorRole, user.role)) {
        throw userError("Du har ikke rettigheder til at redigere denne medarbejder", 403);
    }
    return user;
}
// Medarbejderen til Rediger-panelet. Kun rengøringsmedarbejdere kan have kompetencer.
async function getEditForm(id, actorRole) {
    const employee = await getEmployeeForEdit(id, actorRole);
    const skills = employee.role === userRoles.cleaner ? await skillRepo.findAll() : [];
    return { employee, skills };
}

// Hver kompetence én gang. Alle skal findes, ellers gemmes intet.
async function ensureSkillsExist(skillIds) {
    const unique = [...new Set(skillIds.map(String))];
    const found = await skillRepo.countByIds(unique);
    if (found !== unique.length) {
        throw userError('En eller flere kompetencer findes ikke længere. Luk panelet og prøv igen.');
    }
    return unique;
}

// Startdatoen bevares. Kompetencer gemmes kun på rengøringsmedarbejdere og kun når formularen sender dem.
async function updateEmployment(id, { areas }, actorRole, skillIds) {
    const employee = await getEmployeeForEdit(id, actorRole);

    // Hele employment-objektet skrives på én gang. Dotted paths fejler i MongoDB
    // når employment er null, så vi bygger objektet fra bunden.
    const nextEmployment = {};
    if (employee.employment?.startDate) nextEmployment.startDate = employee.employment.startDate;
    if (areas !== undefined) nextEmployment.areas = areas;

    const set = {};
    const unset = {};

    if (Object.keys(nextEmployment).length > 0) set.employment = nextEmployment;
    else unset.employment = 1;

    if (skillIds !== undefined && employee.role === userRoles.cleaner) {
        set.skills = await ensureSkillsExist(skillIds);
    }

    const update = {};
    if (Object.keys(set).length > 0) update['$set'] = set;
    if (Object.keys(unset).length > 0) update['$unset'] = unset;

    return userRepo.updateEmployment(id, update);
}


async function login(userName, password) {
    // 1. Find bruger
    const user = await userRepo.findByName(userName);
    if (!user) {
        throw userError("Forkert brugernavn eller kodeord", 400);
    }

    // 2. Tjek om bruger er aktiv
    if (!user.active) {
        throw userError("Bruger er deaktiveret", 400);
    }

    // 3. Tjek password
    const match = await bcrypt.compare(password, user.password);
    if (!match) {
        throw new Error("Forkert brugernavn eller kodeord");
    }

    // 4. Returnér user + mustChangePassword
    return {
        user: {
            id: user._id,
            userName: user.userName,
            fullName: user.fullName,
            position: user.position,
            phoneNumber: user.phoneNumber,
            email: user.email,
            address: user.address,
            role: user.role,
            active: user.active,
            mustChangePassword: user.mustChangePassword
        }
    };
}

async function deleteUser(id) {
    const user = await userRepo.findById(id);
    if (!user) {
        throw userError("Bruger findes ikke", 404);
    }

    return await userRepo.deleteUser(id);
}


module.exports = {
    canManage,
    createUser,
    deactivateUser,
    reactivateUser,
    getAllUsers,
    updatePassword,
    resetPassword,
    getUserById,
    updateUser,
    login,
    getEmployeeForEdit,
    getEmployeeOverview,
    getEditForm,
    updateEmployment,
    deleteUser
};
