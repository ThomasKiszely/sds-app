const Skill = require('../models/Skill');
const { escapeRegExp } = require('../utils/escapeRegExp');

async function findAll() {
    return Skill.find().sort({ number: 1 }).lean();
}

async function findById(id) {
    return Skill.findById(id);
}

async function findByNumber(number) {
    return Skill.findOne({ number });
}

//i betyder ignore case
async function findByName(name) {
    return Skill.findOne({ name: new RegExp(`^${escapeRegExp(name)}$`, 'i') });
}

// Til at tjekke, at alle de valgte kompetencer findes
async function countByIds(ids) {
    return Skill.countDocuments({ _id: { $in: ids } });
}

async function create(skillData) {
    return Skill.create(skillData);
}

async function update(id, skillData) {
    return Skill.findByIdAndUpdate(id, skillData, {
        returnDocument: 'after', runValidators: true
    });
}

async function remove(id) {
    return Skill.findByIdAndDelete(id);
}

module.exports = {
    findAll,
    findById,
    findByNumber,
    findByName,
    countByIds,
    create,
    update,
    remove
}