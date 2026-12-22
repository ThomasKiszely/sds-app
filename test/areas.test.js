import { describe, it, expect, vi, afterEach } from 'vitest';
const { areas, areaLabels, normalizeArea, areaFromZip, areaFromAddress, areaOfLocation } = require('../src/utils/areas');
const locationService = require('../src/services/locationService');
const customerGroupService = require('../src/services/customerGroupService');
const locationRepo = require('../src/data/locationRepo');
const customerRepo = require('../src/data/customerRepo');
const userService = require('../src/services/userService');
const userRepo = require('../src/data/userRepo');
const { validateEmployment } = require('../src/middlewares/validateEmployment');

describe('område ud fra postnummer', () => {
    it.each([
        ['1050', areas.kobenhavn],
        ['2300', areas.kobenhavn],
        ['2650', areas.kobenhavnsOmegn],
        ['2800', areas.kobenhavnsOmegn],
        ['3400', areas.nordsjaelland],
        ['3700', areas.bornholm],
        ['4000', areas.ostsjaelland],
        ['4300', areas.vestsjaelland],
        ['4200', areas.vestsjaelland],
        ['4600', areas.ostsjaelland],
        ['4650', areas.ostsjaelland],
        ['4700', areas.sydsjaelland],
        ['4800', areas.lollandFalster],
        ['5000', areas.fyn],
        ['6000', areas.sydjylland],
        ['6700', areas.sydjylland],
        ['6950', areas.vestjylland],
        ['7100', areas.sydjylland],
        ['7400', areas.vestjylland],
        ['8000', areas.ostjylland],
        ['9000', areas.nordjylland],
    ])('placerer %s i det rigtige område', (zip, area) => {
        expect(areaFromZip(zip)).toBe(area);
    });

    it('giver hvert dansk postnummer fra 1000 til 9999 et område', () => {
        const danish = (zip) => zip < 3800 || zip > 3999;
        for (let zip = 1000; zip <= 9999; zip++) {
            if (!danish(zip)) continue;
            expect(areaFromZip(String(zip)), `postnummer ${zip}`).not.toBeNull();
        }
    });

    it('har et navn til hvert område', () => {
        expect(Object.keys(areaLabels).sort()).toEqual(Object.values(areas).sort());
    });

    it('skifter område præcis ved grænsen', () => {
        expect(areaFromZip('2599')).toBe(areas.kobenhavn);
        expect(areaFromZip('2600')).toBe(areas.kobenhavnsOmegn);
        expect(areaFromZip('4099')).toBe(areas.ostsjaelland);
        expect(areaFromZip('4100')).toBe(areas.vestsjaelland);
        expect(areaFromZip('4599')).toBe(areas.vestsjaelland);
        expect(areaFromZip('4699')).toBe(areas.ostsjaelland);
        expect(areaFromZip('4700')).toBe(areas.sydsjaelland);
    });

    it('giver intet område for Færøerne og Grønland', () => {
        expect(areaFromZip('3800')).toBeNull();
        expect(areaFromZip('3900')).toBeNull();
    });

    it('giver intet område for noget, der ikke er et 4-cifret dansk postnummer', () => {
        for (const zip of ['0999', '999', '10000', 'abcd', '47 00', '', null, undefined]) {
            expect(areaFromZip(zip), String(zip)).toBeNull();
        }
    });

    it('tåler mellemrum om postnummeret og et tal', () => {
        expect(areaFromZip(' 4000 ')).toBe(areas.ostsjaelland);
        expect(areaFromZip(4700)).toBe(areas.sydsjaelland);
    });
});

describe('område ud fra adresse', () => {
    it('finder området i en adresse med komma', () => {
        expect(areaFromAddress('Algade 1, 4000 Roskilde')).toBe(areas.ostsjaelland);
    });

    it('finder området i en adresse uden komma', () => {
        expect(areaFromAddress('Axeltorv 5 4700 Næstved')).toBe(areas.sydsjaelland);
    });

    it('giver intet område uden postnummer', () => {
        expect(areaFromAddress('Algade 1, Roskilde')).toBeNull();
        expect(areaFromAddress('')).toBeNull();
        expect(areaFromAddress(null)).toBeNull();
    });

    it('bruger lokationens postnummer før adressen', () => {
        expect(areaOfLocation({ postalCode: '5000', address: 'Algade 1, 4000 Roskilde' })).toBe(areas.fyn);
    });

    it('falder tilbage på adressen, når en ældre lokation mangler postnummer', () => {
        expect(areaOfLocation({ address: 'Algade 1, 4000 Roskilde' })).toBe(areas.ostsjaelland);
        expect(areaOfLocation(null)).toBeNull();
    });
});

describe('ældre områdenøgler', () => {
    it.each([
        ['roskilde', areas.ostsjaelland],
        ['koege', areas.ostsjaelland],
        ['naestved', areas.sydsjaelland],
        ['holbaek', areas.vestsjaelland],
        [areas.fyn, areas.fyn],
    ])('oversætter %s til %s', (old, current) => {
        expect(normalizeArea(old)).toBe(current);
    });
});

describe('postnummer på lokationen', () => {
    afterEach(() => vi.restoreAllMocks());

    it('udleder postnummeret af adressen, når en lokation oprettes', async () => {
        vi.spyOn(customerRepo, 'getCustomerById').mockResolvedValue({ _id: 'c1' });
        vi.spyOn(customerGroupService, 'updateDraftsWithGroupDiscount').mockResolvedValue();
        const create = vi.spyOn(locationRepo, 'createLocation').mockResolvedValue({});

        await locationService.createLocation('c1', { name: 'Hovedkontor', address: ' Algade 1, 4000 Roskilde ' });

        expect(create).toHaveBeenCalledWith(expect.objectContaining({ address: 'Algade 1, 4000 Roskilde', postalCode: '4000' }));
    });

    it('udleder et nyt postnummer, når adressen rettes', async () => {
        vi.spyOn(locationRepo, 'getLocationById').mockResolvedValue({ _id: 'l1' });
        const update = vi.spyOn(locationRepo, 'updateLocation').mockResolvedValue({ toObject: () => ({}) });

        await locationService.updateLocation('l1', { address: 'Torvet 2, 5000 Odense C' });

        expect(update).toHaveBeenCalledWith('l1', expect.objectContaining({ postalCode: '5000' }));
    });

    it('rører ikke postnummeret, når kun navnet rettes', async () => {
        vi.spyOn(locationRepo, 'getLocationById').mockResolvedValue({ _id: 'l1' });
        const update = vi.spyOn(locationRepo, 'updateLocation').mockResolvedValue({ toObject: () => ({}) });

        await locationService.updateLocation('l1', { name: 'Lager' });

        expect(update.mock.calls[0][1]).not.toHaveProperty('postalCode');
    });

    it('ignorerer et postnummer sendt uden adressen', async () => {
        vi.spyOn(locationRepo, 'getLocationById').mockResolvedValue({ _id: 'l1' });
        const update = vi.spyOn(locationRepo, 'updateLocation').mockResolvedValue({ toObject: () => ({}) });

        await locationService.updateLocation('l1', { name: 'Lager', postalCode: '9000' });

        expect(update.mock.calls[0][1]).not.toHaveProperty('postalCode');
    });

    it('bruger adressens postnummer frem for et sendt postnummer', async () => {
        vi.spyOn(customerRepo, 'getCustomerById').mockResolvedValue({ _id: 'c1' });
        vi.spyOn(customerGroupService, 'updateDraftsWithGroupDiscount').mockResolvedValue();
        const create = vi.spyOn(locationRepo, 'createLocation').mockResolvedValue({});

        await locationService.createLocation('c1', { name: 'Hovedkontor', address: 'Algade 1, 4000 Roskilde', postalCode: '9000' });

        expect(create).toHaveBeenCalledWith(expect.objectContaining({ postalCode: '4000' }));
    });

    it('rydder postnummeret, når den nye adresse ikke har et', async () => {
        vi.spyOn(locationRepo, 'getLocationById').mockResolvedValue({ _id: 'l1' });
        const update = vi.spyOn(locationRepo, 'updateLocation').mockResolvedValue({ toObject: () => ({}) });

        await locationService.updateLocation('l1', { address: 'Algade 1' });

        expect(update.mock.calls[0][1].postalCode).toBeNull();
    });
});

describe('medarbejderens områder', () => {
    afterEach(() => vi.restoreAllMocks());

    function run(body) {
        const req = { body };
        let passed;
        validateEmployment(req, {}, (err) => { passed = err; });
        return { employment: req.body.employment, error: passed };
    }

    it('tager imod flere områder fra formularen', () => {
        expect(run({ areas: [areas.kobenhavn, areas.kobenhavnsOmegn] }).employment.areas)
            .toEqual([areas.kobenhavn, areas.kobenhavnsOmegn]);
    });

    it('afviser et ukendt område', () => {
        expect(run({ areas: ['atlantis'] }).error.isUserError).toBe(true);
    });

    it('gemmer de valgte områder på en eksisterende medarbejder', async () => {
        vi.spyOn(userRepo, 'findById').mockResolvedValue({ _id: 'u1', role: 'cleaner' });
        const update = vi.spyOn(userRepo, 'updateEmployment').mockResolvedValue({});

        await userService.updateEmployment('u1', { areas: [areas.fyn] }, 'planner');

        expect(update.mock.calls[0][1].$set.employment).toEqual({ areas: [areas.fyn] });
    });

    it('rydder områderne, når alle flueben er fjernet', async () => {
        vi.spyOn(userRepo, 'findById').mockResolvedValue({ _id: 'u1', role: 'cleaner' });
        const update = vi.spyOn(userRepo, 'updateEmployment').mockResolvedValue({});

        await userService.updateEmployment('u1', run({}).employment ?? {}, 'planner');

        expect(update.mock.calls[0][1].$unset.employment).toBe(1);
    });
});
