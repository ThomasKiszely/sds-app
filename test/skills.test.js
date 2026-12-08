import { describe, it, expect, vi, beforeEach } from 'vitest';
const skillService = require('../src/services/skillService');
const skillRepo = require('../src/data/skillRepo');
const validateSkill = require('../src/middlewares/validateSkill');
const cleaningTaskTemplateRepo = require('../src/data/cleaningTaskTemplateRepo');

// Kompetencen "1 · Hovedrengøring", der allerede findes
const mainCleaning = { _id: 'skill-1', number: 1, name: 'Hovedrengøring' };

describe('kompetencer - opret og ret', () => {
    beforeEach(() => {
        vi.restoreAllMocks();
        // Som udgangspunkt er tal og navn ledige
        vi.spyOn(skillRepo, 'findByNumber').mockResolvedValue(null);
        vi.spyOn(skillRepo, 'findByName').mockResolvedValue(null);
    });

    it('opretter en kompetence med tal og navn', async () => {
        const createSpy = vi.spyOn(skillRepo, 'create').mockResolvedValue({});

        await skillService.createSkill({ number: 2, name: 'Skurvogne' });

        expect(createSpy).toHaveBeenCalledWith({ number: 2, name: 'Skurvogne' });
    });

    it('afviser et tal, der allerede er brugt', async () => {
        skillRepo.findByNumber.mockResolvedValue(mainCleaning);
        const createSpy = vi.spyOn(skillRepo, 'create');

        await expect(skillService.createSkill({ number: 1, name: 'Skurvogne' }))
            .rejects.toMatchObject({ message: 'Tallet 1 bruges allerede af "Hovedrengøring".' });
        expect(createSpy).not.toHaveBeenCalled();
    });

    it('afviser et navn, der allerede er brugt', async () => {
        skillRepo.findByName.mockResolvedValue(mainCleaning);

        await expect(skillService.createSkill({ number: 2, name: 'hovedrengøring' }))
            .rejects.toMatchObject({ isUserError: true });
    });

    it('lader en kompetence beholde sit eget tal og navn, når den rettes', async () => {
        vi.spyOn(skillRepo, 'findById').mockResolvedValue(mainCleaning);
        skillRepo.findByNumber.mockResolvedValue(mainCleaning);
        skillRepo.findByName.mockResolvedValue(mainCleaning);
        const updateSpy = vi.spyOn(skillRepo, 'update').mockResolvedValue({});

        await skillService.updateSkill('skill-1', { number: 1, name: 'Hovedrengøring' });

        expect(updateSpy).toHaveBeenCalledWith('skill-1', { number: 1, name: 'Hovedrengøring' });
    });
});

describe('kompetencer - validering af formularen', () => {
    // Kører middlewaren og giver det, den sendte videre til next
    function run(body) {
        const req = { body };
        let passed;
        validateSkill(req, {}, (err) => { passed = err; });
        return { req, error: passed };
    }

    it('gør tallet fra formularen til et rigtigt tal og fjerner mellemrum i navnet', () => {
        const { req, error } = run({ number: '3', name: '  Vinduer ' });

        expect(error).toBeUndefined();
        expect(req.body).toEqual({ number: 3, name: 'Vinduer' });
    });

    it('afviser et tal, der ikke er et helt tal fra 1 og op', () => {
        expect(run({ number: '0', name: 'Vinduer' }).error.isUserError).toBe(true);
        expect(run({ number: '1.5', name: 'Vinduer' }).error.isUserError).toBe(true);
        expect(run({ number: 'abc', name: 'Vinduer' }).error.isUserError).toBe(true);
    });

    it('afviser et tomt navn', () => {
        expect(run({ number: '3', name: '   ' }).error.message).toBe('Kompetencen skal have et navn.');
    });
});

describe('kompetencer - på medarbejdere', () => {
    const userService = require('../src/services/userService');
    const userRepo = require('../src/data/userRepo');

    // En rengøringsmedarbejder, som en planner må redigere
    const cleaner = { _id: 'user-1', role: 'cleaner' };

    beforeEach(() => {
        vi.restoreAllMocks();
        vi.spyOn(userRepo, 'findById').mockResolvedValue(cleaner);
    });

    it('gemmer kompetencerne én gang hver sammen med arbejdstiden', async () => {
        vi.spyOn(skillRepo, 'countByIds').mockResolvedValue(2);
        const update = vi.spyOn(userRepo, 'updateEmployment').mockResolvedValue({});

        await userService.updateEmployment('user-1', { hoursPerWeek: 30 }, 'planner', ['skill-1', 'skill-2', 'skill-1']);

        expect(update.mock.calls[0][1].$set).toMatchObject({
            employment: { hoursPerWeek: 30 },
            skills: ['skill-1', 'skill-2'],
        });
    });

    it('skriver hele employment-objektet, også når medarbejderen har employment: null', async () => {
        userRepo.findById.mockResolvedValue({ _id: 'user-1', role: 'cleaner', employment: null });
        const update = vi.spyOn(userRepo, 'updateEmployment').mockResolvedValue({});

        await userService.updateEmployment('user-1', { hoursPerWeek: 20, workHours: 'mandag 8-12', areas: ['fyn'] }, 'planner');

        expect(update.mock.calls[0][1].$set.employment).toEqual({
            hoursPerWeek: 20,
            workHours: 'mandag 8-12',
            areas: ['fyn'],
        });
        expect(update.mock.calls[0][1].$unset).toBeUndefined();
    });

    it('bevarer startDate, når employment gemmes', async () => {
        const startDate = new Date('2024-03-01T00:00:00Z');
        userRepo.findById.mockResolvedValue({ _id: 'user-1', role: 'cleaner', employment: { startDate, hoursPerWeek: 10 } });
        const update = vi.spyOn(userRepo, 'updateEmployment').mockResolvedValue({});

        await userService.updateEmployment('user-1', { hoursPerWeek: 30 }, 'planner');

        expect(update.mock.calls[0][1].$set.employment).toEqual({ startDate, hoursPerWeek: 30 });
    });

    it('fjerner employment, når der ikke sendes nogen værdier og ingen startDate findes', async () => {
        userRepo.findById.mockResolvedValue({ _id: 'user-1', role: 'cleaner', employment: null });
        const update = vi.spyOn(userRepo, 'updateEmployment').mockResolvedValue({});

        await userService.updateEmployment('user-1', {}, 'planner');

        expect(update.mock.calls[0][1].$unset).toEqual({ employment: 1 });
        expect(update.mock.calls[0][1].$set?.employment).toBeUndefined();
    });

    it('gemmer intet, hvis en af kompetencerne ikke findes', async () => {
        vi.spyOn(skillRepo, 'countByIds').mockResolvedValue(1);
        const update = vi.spyOn(userRepo, 'updateEmployment');

        await expect(userService.updateEmployment('user-1', {}, 'planner', ['skill-1', 'slettet']))
            .rejects.toMatchObject({ isUserError: true });
        expect(update).not.toHaveBeenCalled();
    });

    it('kan fjerne alle kompetencer fra en medarbejder', async () => {
        vi.spyOn(skillRepo, 'countByIds').mockResolvedValue(0);
        const update = vi.spyOn(userRepo, 'updateEmployment').mockResolvedValue({});

        await userService.updateEmployment('user-1', {}, 'planner', []);

        expect(update.mock.calls[0][1].$set.skills).toEqual([]);
    });

    it('beholder kompetencerne, når formularen ikke sender dem', async () => {
        const update = vi.spyOn(userRepo, 'updateEmployment').mockResolvedValue({});

        await userService.updateEmployment('user-1', {}, 'planner');

        expect(update.mock.calls[0][1].$set?.skills).toBeUndefined();
    });

    it('giver ikke kompetencer til andre end rengøringsmedarbejdere', async () => {
        userRepo.findById.mockResolvedValue({ _id: 'user-2', role: 'seller' });
        const count = vi.spyOn(skillRepo, 'countByIds');
        const update = vi.spyOn(userRepo, 'updateEmployment').mockResolvedValue({});

        await userService.updateEmployment('user-2', {}, 'planner', ['skill-1']);

        expect(count).not.toHaveBeenCalled();
        expect(update.mock.calls[0][1].$set?.skills).toBeUndefined();
    });

    it('viser kompetencerne i Rediger-panelet for en rengøringsmedarbejder', async () => {
        vi.spyOn(skillRepo, 'findAll').mockResolvedValue([mainCleaning]);

        const { skills } = await userService.getEditForm('user-1', 'planner');

        expect(skills).toEqual([mainCleaning]);
    });

    it('slår ikke kompetencer op for andre roller i Rediger-panelet', async () => {
        userRepo.findById.mockResolvedValue({ _id: 'user-2', role: 'seller' });
        const findAll = vi.spyOn(skillRepo, 'findAll');

        const { skills } = await userService.getEditForm('user-2', 'planner');

        expect(skills).toEqual([]);
        expect(findAll).not.toHaveBeenCalled();
    });

    it('fjerner kompetencen fra medarbejderne, når den slettes', async () => {
        vi.spyOn(skillRepo, 'findById').mockResolvedValue(mainCleaning);
        const pullSpy = vi.spyOn(userRepo, 'removeSkillFromAll').mockResolvedValue({});
        vi.spyOn(cleaningTaskTemplateRepo, 'removeSkillFromAll').mockResolvedValue({});
        const removeSpy = vi.spyOn(skillRepo, 'remove').mockResolvedValue({});

        await skillService.deleteSkill('skill-1');

        expect(pullSpy).toHaveBeenCalledWith('skill-1');
        expect(removeSpy).toHaveBeenCalledWith('skill-1');
    });

    it('viser, hvor mange medarbejdere der har hver kompetence', async () => {
        vi.spyOn(skillRepo, 'findAll').mockResolvedValue([mainCleaning]);
        vi.spyOn(userRepo, 'countWithSkill').mockResolvedValue(3);

        const skills = await skillService.listSkills();

        expect(skills[0]).toMatchObject({ number: 1, userCount: 3 });
    });
});

describe('kompetencer - formularen på medarbejderen', () => {
    const { validateSkillIds } = require('../src/middlewares/validateSkillIds');
    const id1 = 'a'.repeat(24);
    const id2 = 'b'.repeat(24);

    function run(body) {
        const req = { body };
        let passed;
        validateSkillIds(req, {}, (err) => { passed = err; });
        return { req, error: passed };
    }

    it('laver ét flueben om til en liste', () => {
        expect(run({ skills: ['', id1] }).req.body.skills).toEqual([id1]);
    });

    it('beholder flere flueben', () => {
        expect(run({ skills: ['', id1, id2] }).req.body.skills).toEqual([id1, id2]);
    });

    it('giver en tom liste, når alle flueben er fjernet', () => {
        expect(run({ skills: '' }).req.body.skills).toEqual([]);
    });

    it('afviser noget, der ikke er et id', () => {
        expect(run({ skills: ['', 'hej'] }).error.isUserError).toBe(true);
    });

    it('lader kompetencerne være, når formularen ikke sender dem', () => {
        const { req, error } = run({});
        expect(error).toBeUndefined();
        expect(req.body.skills).toBeUndefined();
    });
});
describe('kompetencer - på opgaveskabeloner', () => {
    const cleaningTaskTemplateService = require('../src/services/cleaningTaskTemplateService');
    const validateCleaningTaskTemplate = require('../src/middlewares/validateCleaningTaskTemplate');
    const id1 = 'a'.repeat(24);
    const id2 = 'b'.repeat(24);
    const userRepo = require('../src/data/userRepo');
    const windows = { name: 'Vinduer', category: 'windows', frequency: 'weekly', unit: 'm2' };

    beforeEach(() => vi.restoreAllMocks());

    it('gemmer de kompetencer, opgaven kræver, når den oprettes', async () => {
        vi.spyOn(skillRepo, 'countByIds').mockResolvedValue(2);
        const create = vi.spyOn(cleaningTaskTemplateRepo, 'createTemplate').mockResolvedValue({});

        await cleaningTaskTemplateService.createTemplate({ ...windows, skills: [id1, id2, id1] });

        expect(create.mock.calls[0][0].skills).toEqual([id1, id2]);
    });

    it('opretter en opgave uden kompetencer uden at slå op', async () => {
        const count = vi.spyOn(skillRepo, 'countByIds');
        const create = vi.spyOn(cleaningTaskTemplateRepo, 'createTemplate').mockResolvedValue({});

        await cleaningTaskTemplateService.createTemplate(windows);

        expect(count).not.toHaveBeenCalled();
        expect(create.mock.calls[0][0].skills).toEqual([]);
    });

    it('gemmer intet, hvis en af kompetencerne ikke findes', async () => {
        vi.spyOn(skillRepo, 'countByIds').mockResolvedValue(1);
        const create = vi.spyOn(cleaningTaskTemplateRepo, 'createTemplate');

        await expect(cleaningTaskTemplateService.createTemplate({ ...windows, skills: [id1, id2] }))
            .rejects.toMatchObject({ isUserError: true });
        expect(create).not.toHaveBeenCalled();
    });

    it('erstatter kompetencerne, når opgaven rettes', async () => {
        vi.spyOn(cleaningTaskTemplateRepo, 'findTemplateById').mockResolvedValue({ ...windows, skills: [id1] });
        vi.spyOn(skillRepo, 'countByIds').mockResolvedValue(1);
        const update = vi.spyOn(cleaningTaskTemplateRepo, 'updateTemplate').mockResolvedValue({});

        await cleaningTaskTemplateService.updateTemplate('t1', { ...windows, skills: [id2] });

        expect(update.mock.calls[0][1].skills).toEqual([id2]);
    });

    it('kan fjerne alle kompetencer fra en opgave', async () => {
        vi.spyOn(cleaningTaskTemplateRepo, 'findTemplateById').mockResolvedValue({ ...windows, skills: [id1] });
        const update = vi.spyOn(cleaningTaskTemplateRepo, 'updateTemplate').mockResolvedValue({});

        await cleaningTaskTemplateService.updateTemplate('t1', { ...windows, skills: [] });

        expect(update.mock.calls[0][1].skills).toEqual([]);
    });

    it('beholder kompetencerne, når formularen ikke sender dem', async () => {
        vi.spyOn(cleaningTaskTemplateRepo, 'findTemplateById').mockResolvedValue({ ...windows, skills: [id1] });
        const update = vi.spyOn(cleaningTaskTemplateRepo, 'updateTemplate').mockResolvedValue({});

        await cleaningTaskTemplateService.updateTemplate('t1', windows);

        expect(update.mock.calls[0][1].skills).toEqual([id1]);
    });

    it('fjerner kompetencen fra opgaverne, når den slettes', async () => {
        vi.spyOn(skillRepo, 'findById').mockResolvedValue(mainCleaning);
        vi.spyOn(userRepo, 'removeSkillFromAll').mockResolvedValue({});
        const pullSpy = vi.spyOn(cleaningTaskTemplateRepo, 'removeSkillFromAll').mockResolvedValue({});
        vi.spyOn(skillRepo, 'remove').mockResolvedValue({});

        await skillService.deleteSkill('skill-1');

        expect(pullSpy).toHaveBeenCalledWith('skill-1');
    });

    it('fjerner den tomme værdi fra formularen og beholder fluebenene', () => {
        const req = { body: { ...windows, skills: ['', id1] } };
        validateCleaningTaskTemplate(req, {}, () => {});
        expect(req.body.skills).toEqual([id1]);
    });

    it('afviser en kompetence, der ikke er et id', () => {
        const req = { body: { ...windows, skills: ['', 'hej'] } };
        expect(() => validateCleaningTaskTemplate(req, {}, () => {})).toThrow('Ugyldig kompetence');
    });
});
