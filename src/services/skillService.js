const skillRepo = require('../data/skillRepo');
const userRepo = require('../data/userRepo');
const cleaningTaskTemplateRepo = require('../data/cleaningTaskTemplateRepo');
const { userError, ensureExists } = require('../utils/userError');

// ownId: kompetencen, der rettes, må gerne beholde sit eget tal og navn
async function ensureNumberIsFree(number, ownId = null) {
    const existing = await skillRepo.findByNumber(number);
    if (existing && String(existing._id) !== String(ownId)) {
        throw userError(`Tallet ${number} bruges allerede af "${existing.name}".`);
    }
}

async function ensureNameIsFree(name, ownId = null) {
    const existing = await skillRepo.findByName(name);
    if (existing && String(existing._id) !== String(ownId)) {
        throw userError(`Kompetencen "${name}" findes allerede.`);
    }
}

// Med antal medarbejdere, der har hver kompetence
async function listSkills() {
    const skills = await skillRepo.findAll();
    return Promise.all(skills.map(async s => ({
        ...s,
        userCount: await userRepo.countWithSkill(s._id)
    })));
}

async function getAllSkills() {
    return skillRepo.findAll();
}

async function createSkill({ number, name }) {
    await ensureNumberIsFree(number);
    await ensureNameIsFree(name);
    return skillRepo.create({ number, name });
}

async function updateSkill(id, { number, name }) {
    ensureExists(await skillRepo.findById(id), 'Kompetencen findes ikke.');
    await ensureNumberIsFree(number, id);
    await ensureNameIsFree(name, id);
    return skillRepo.update(id, { number, name });
}

async function deleteSkill(id) {
    ensureExists(await skillRepo.findById(id), 'Kompetencen findes ikke.');
    // Fjern den fra medarbejdere og opgaver først, så ingen peger på en slettet kompetence
    await userRepo.removeSkillFromAll(id);
    await cleaningTaskTemplateRepo.removeSkillFromAll(id);
    return skillRepo.remove(id);
}

module.exports = {
    listSkills,
    getAllSkills,
    createSkill,
    updateSkill,
    deleteSkill
};