const cleaningTaskTemplateRepo = require('../data/cleaningTaskTemplateRepo');
const skillRepo = require('../data/skillRepo');
const { userError } = require('../utils/userError');
const { ensureTemplateExists } = require('../utils/templateValidationUtil');
const { categoryTypes } = require('../utils/categoryEnum');
const { units } = require('../utils/unitEnum');

// Alle valgte kompetencer skal findes, ellers gemmes intet
async function ensureSkillsExist(skillIds) {
    const unique = [...new Set(skillIds.map(String))];
    if (unique.length === 0) return unique;
    if (await skillRepo.countByIds(unique) !== unique.length) {
        throw userError('En eller flere kompetencer findes ikke længere. Genindlæs siden og prøv igen.');
    }
    return unique;
}

async function createTemplate(data) {
    const skills = await ensureSkillsExist(data.skills ?? []);
    const isConsumable = data.category === categoryTypes.consumables;

    return cleaningTaskTemplateRepo.createTemplate({
        name: data.name.trim(),
        description: data.description?.trim() ?? "",
        category: data.category,
        roomTypes: data.roomTypes ?? [],
        skills,
        // Kun almindelige opgaver
        durationPerUnit: isConsumable ? 0 : Number(data.durationPerUnit ?? 0),
        frequency: isConsumable ? null : data.frequency,
        unit: isConsumable ? units.stk : data.unit,

        // Forbrugsvarer
        isConsumable,
        customPrice: isConsumable ? Number(data.pricePerUnit) : null,

        isActive: true
    });
}




async function listTemplates(search = "", roomType = null, filter = "all") {
    return cleaningTaskTemplateRepo.listTemplates(search, roomType, filter);
}

async function findTemplateById(id) {
    const template = await cleaningTaskTemplateRepo.findTemplateById(id);
    ensureTemplateExists(template);
    return template;
}

async function updateTemplate(id, data) {
    const template = await cleaningTaskTemplateRepo.findTemplateById(id);
    ensureTemplateExists(template);
    const skills = data.skills ? await ensureSkillsExist(data.skills) : template.skills;

    const isConsumable = data.category === categoryTypes.consumables;

    return cleaningTaskTemplateRepo.updateTemplate(id, {
        name: data.name?.trim() ?? template.name,
        description: data.description?.trim() ?? template.description,
        category: data.category ?? template.category,
        roomTypes: data.roomTypes ?? template.roomTypes,
        skills,
        // Kun almindelige opgaver
        durationPerUnit: isConsumable
            ? 0
            : (data.durationPerUnit !== undefined
                ? Number(data.durationPerUnit)
                : template.durationPerUnit),

        frequency: isConsumable
            ? null
            : (data.frequency ?? template.frequency),

        unit: isConsumable
            ? units.stk
            : (data.unit ?? template.unit),

        // Forbrugsvarer
        isConsumable,
        customPrice: isConsumable
            ? Number(data.pricePerUnit)
            : null,

        isActive: true
    });
}


async function deleteTemplate(id) {
    const template = await cleaningTaskTemplateRepo.findTemplateById(id);
    ensureTemplateExists(template);

    return cleaningTaskTemplateRepo.softDeleteTemplate(id);
}

async function reactivateTemplate(id) {
    const template = await cleaningTaskTemplateRepo.findTemplateById(id);
    ensureTemplateExists(template);

    return cleaningTaskTemplateRepo.reactivateTemplate(id);
}

async function getDeletedTemplates(filter = "all") {
    return cleaningTaskTemplateRepo.listDeletedTemplates(filter);
}

async function getTemplatesByCategory(category) {
    return cleaningTaskTemplateRepo.findByCategory(category);
}

async function getByIds(ids){
    return cleaningTaskTemplateRepo.findTemplatesByIds(ids);
}

module.exports = {
    createTemplate,
    listTemplates,
    findTemplateById,
    updateTemplate,
    deleteTemplate,
    reactivateTemplate,
    getDeletedTemplates,
    getTemplatesByCategory,
    getByIds
};
