const skillService = require('../services/skillService');

// Listen tegnes forfra efter hver ændring, med en besked om hvad der skete
async function renderList(res, toast = null) {
    const skills = await skillService.listSkills();
    return res.render('admin/skills', { skills, toast });
}

async function listSkills(req, res, next) {
    try {
        return await renderList(res);
    } catch (error) {
        next(error);
    }
}

async function createSkill(req, res, next) {
    try {
        await skillService.createSkill(req.body);
        return await renderList(res, 'Kompetence oprettet.');
    } catch (error) {
        next(error);
    }
}

async function updateSkill(req, res, next) {
    try {
        await skillService.updateSkill(req.params.id, req.body);
        return await renderList(res, 'Kompetence gemt.');
    } catch (error) {
        next(error);
    }
}

async function deleteSkill(req, res, next) {
    try {
        await skillService.deleteSkill(req.params.id);
        return await renderList(res, 'Kompetence slettet.');
    } catch (error) {
        next(error);
    }
}

module.exports = {
    listSkills,
    createSkill,
    updateSkill,
    deleteSkill
};