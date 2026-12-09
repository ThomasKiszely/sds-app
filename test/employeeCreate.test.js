import { describe, it, expect, vi } from 'vitest';
const { normalizeEmployeeCreate } = require('../src/middlewares/normalizeEmployeeCreate');
const { validateCreateUser } = require('../src/middlewares/validateCreateUser');

function run(middleware, body) {
    const req = { body };
    const next = vi.fn();
    middleware(req, {}, next);
    return { req, next };
}

const baseBody = () => ({ userName: 'mette', fullName: 'Mette Hansen', role: 'cleaner' });

describe('opret medarbejder - e-mail og mobil', () => {
    it.each([
        ['mangler', undefined],
        ['er tom', ''],
        ['kun er mellemrum', '   '],
        ['ikke er tekst', ['a@b.dk']],
    ])('afviser når e-mail %s', (_, email) => {
        const { next } = run(normalizeEmployeeCreate, { ...baseBody(), email });

        expect(next).toHaveBeenCalledWith(
            expect.objectContaining({ isUserError: true, message: 'E-mail er påkrævet', status: 400 })
        );
    });

    it.each([
        ['mangler', undefined],
        ['ikke er et objekt', 'email=a@b.dk'],
    ])('afviser med 400 når request-body %s', (_, body) => {
        const { next } = run(normalizeEmployeeCreate, body);

        expect(next).toHaveBeenCalledWith(
            expect.objectContaining({ isUserError: true, message: 'E-mail er påkrævet', status: 400 })
        );
    });

    it('lader en gyldig e-mail med tom mobil komme igennem og fjerner den tomme mobil', () => {
        const { req, next } = run(normalizeEmployeeCreate, {
            ...baseBody(), email: '  mette@firma.dk  ', phoneNumber: '  ',
        });

        expect(next).toHaveBeenCalledWith();
        expect(req.body.email).toBe('mette@firma.dk');
        expect(req.body).not.toHaveProperty('phoneNumber');
    });

    it('lader en gyldig e-mail uden mobil komme igennem', () => {
        const { req, next } = run(normalizeEmployeeCreate, { ...baseBody(), email: 'mette@firma.dk' });

        expect(next).toHaveBeenCalledWith();
        expect(req.body).not.toHaveProperty('phoneNumber');
    });

    it('afviser stadig en e-mail med forkert format', () => {
        const { req, next } = run(normalizeEmployeeCreate, { ...baseBody(), email: 'ikke-en-mail' });
        expect(next).toHaveBeenCalledWith();

        const validated = run(validateCreateUser, req.body);
        expect(validated.next).toHaveBeenCalledWith(
            expect.objectContaining({ isUserError: true, message: 'Ugyldig email', status: 400 })
        );
    });
});
