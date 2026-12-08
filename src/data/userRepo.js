const User = require('../models/User');
const { userRoles } = require('../utils/userRoles');

async function findByName(userName) {
    return User.findOne({ userName });
}

async function findById(id) {
    return User.findById(id, { password: 0 });
}

async function createUser(data) {
    const newUser = new User(data);
    return await newUser.save();
}

async function deactivateUser(id) {
    return User.findByIdAndUpdate(
        id,
        { active: false },
        { returnDocument: 'after', runValidators: true }
    );
}

async function reactivateUser(id) {
    return User.findByIdAndUpdate(
        id,
        { active: true },
        { returnDocument: 'after', runValidators: true}
    );
}

async function getAllUsers() {
    return User.find({}, { password: 0, mustChangePassword: 0})
        .populate({ path: 'skills', select: 'number name', options: { sort: { number: 1 } } })
        .sort({ createdAt: -1 });
}

async function updatePassword(id, hashedPassword, mustChange = false) {
    return User.findByIdAndUpdate(
        id,
        { password: hashedPassword, mustChangePassword: mustChange },
        { returnDocument: 'after', runValidators: true }
    );
}

async function updateUser(id, changes) {
    return User.findByIdAndUpdate(
        id,
        changes,
        { returnDocument: 'after', runValidators: true }
    );
}

async function updateEmployment(id, update) {
    return User.findByIdAndUpdate(
        id,
        update,
        { returnDocument: 'after', runValidators: true }
    );
}

// Medarbejdere på planlægningstavlen: aktive rengøringsfolk og alle andre
// aktive brugere med registrerede arbejdstider
async function findPlannableEmployees() {
    return User.find(
        { active: true, $or: [{ role: userRoles.cleaner }, { 'employment.workHours.0': { $exists: true } }] },
        { fullName: 1, employment: 1 }
    ).sort({ fullName: 1 }).lean();
}

async function setSkills(id, skillIds) {
    return User.findByIdAndUpdate(
        id,
        { skills: skillIds },
        { returnDocument: 'after', runValidators: true }
    );
}

// Hvor mange medarbejdere har kompetencen (vises, før den slettes)
async function countWithSkill(skillId) {
    return User.countDocuments({ skills: skillId });
}

// Når en kompetence slettes, fjernes den fra alle medarbejdere
async function removeSkillFromAll(skillId) {
    return User.updateMany({ skills: skillId }, { $pull: { skills: skillId } });
}

async function deleteUser(id) {
    return User.findByIdAndDelete(id);
}


module.exports = {
    findById,
    findByName,
    createUser,
    deactivateUser,
    reactivateUser,
    getAllUsers,
    updatePassword,
    updateUser,
    updateEmployment,
    deleteUser,
    findPlannableEmployees,
    setSkills,
    countWithSkill,
    removeSkillFromAll
};
