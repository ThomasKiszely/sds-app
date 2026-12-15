import { describe, it, expect, vi } from 'vitest';

const { changePassword } = require('../src/controllers/userController');

// Falsk res: hver metode husker sine kald. status() returnerer res, så status(400).render(...) virker
function fakeRes() {
    const res = {};
    res.status = vi.fn(() => res);
    res.render = vi.fn();
    res.redirect = vi.fn();
    return res;
}

// Falsk req med et kodeord, der mangler et specialtegn. Ingen referer, ligesom med Helmet
function fakeReq(mustChangePassword) {
    return {
        session: { user: { id: 'x', mustChangePassword } },
        body: { password: 'Hemmelig123', repeated: 'Hemmelig123' },
        headers: {},
    };
}

describe('changePassword - afvist kodeord', () => {
    it('viser fejlen på den tvungne side', async () => {
        const req = fakeReq(true);
        const res = fakeRes();

        await changePassword(req, res, vi.fn());

        // Tjek at status blev 400,
        // og at render blev kaldt med 'changePassword' og den rigtige fejlbesked
        expect(res.status).toHaveBeenCalledWith(400);
        expect(res.render).toHaveBeenCalledWith('changePassword', {
            user: req.session.user,
            error: 'Kodeord skal indeholde mindst ét specialtegn',
        });
    });

    it('sender fejlen videre til Min profil', async () => {
        const req = fakeReq(false);
        const res = fakeRes();

        await changePassword(req, res, vi.fn());
        // Tjek at redirect blev kaldt med '/',
        // og at req.session.formError indeholder fejlbeskeden
        expect(res.redirect).toHaveBeenCalledWith('/');
        expect(req.session.formError).toBe('Kodeord skal indeholde mindst ét specialtegn');
    });
});