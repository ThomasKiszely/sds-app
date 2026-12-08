import { describe, it, expect, vi, beforeEach } from 'vitest';
const skillService = require('../src/services/skillService');
const skillRepo = require('../src/data/skillRepo');
const validateSkill = require('../src/middlewares/validateSkill');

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

    it('gemmer kompetencerne én gang hver', async () => {
        vi.spyOn(skillRepo, 'countByIds').mockResolvedValue(2);
        const setSpy = vi.spyOn(userRepo, 'setSkills').mockResolvedValue({});

        await userService.setSkills('user-1', ['skill-1', 'skill-2', 'skill-1'], 'planner');

        expect(setSpy).toHaveBeenCalledWith('user-1', ['skill-1', 'skill-2']);
    });

    it('gemmer intet, hvis en af kompetencerne ikke findes', async () => {
        vi.spyOn(skillRepo, 'countByIds').mockResolvedValue(1);
        const setSpy = vi.spyOn(userRepo, 'setSkills');

        await expect(userService.setSkills('user-1', ['skill-1', 'slettet'], 'planner'))
            .rejects.toMatchObject({ isUserError: true });
        expect(setSpy).not.toHaveBeenCalled();
    });

    it('kan fjerne alle kompetencer fra en medarbejder', async () => {
        vi.spyOn(skillRepo, 'countByIds').mockResolvedValue(0);
        const setSpy = vi.spyOn(userRepo, 'setSkills').mockResolvedValue({});

        await userService.setSkills('user-1', [], 'planner');

        expect(setSpy).toHaveBeenCalledWith('user-1', []);
    });

    it('fjerner kompetencen fra medarbejderne, når den slettes', async () => {
        vi.spyOn(skillRepo, 'findById').mockResolvedValue(mainCleaning);
        const pullSpy = vi.spyOn(userRepo, 'removeSkillFromAll').mockResolvedValue({});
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
});