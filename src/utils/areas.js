const { parseAddress } = require("./addressUtil");

// Områder en medarbejder kan arbejde i, og som en bygning ligger i
const areas = {
    kobenhavn: "kobenhavn",
    kobenhavnsOmegn: "kobenhavnsOmegn",
    nordsjaelland: "nordsjaelland",
    ostsjaelland: "ostsjaelland",
    vestsjaelland: "vestsjaelland",
    sydsjaelland: "sydsjaelland",
    lollandFalster: "lollandFalster",
    bornholm: "bornholm",
    fyn: "fyn",
    sydjylland: "sydjylland",
    ostjylland: "ostjylland",
    vestjylland: "vestjylland",
    nordjylland: "nordjylland",
};

const areaLabels = {
    kobenhavn: "København",
    kobenhavnsOmegn: "Københavns omegn",
    nordsjaelland: "Nordsjælland",
    ostsjaelland: "Østsjælland",
    vestsjaelland: "Vestsjælland",
    sydsjaelland: "Sydsjælland",
    lollandFalster: "Lolland-Falster",
    bornholm: "Bornholm",
    fyn: "Fyn",
    sydjylland: "Sydjylland",
    ostjylland: "Østjylland",
    vestjylland: "Vestjylland",
    nordjylland: "Nordjylland",
};

// Postnumre i hele Danmark. 3800–3999 er Færøerne og Grønland og hører ikke til et område.
const zipRanges = [
    { from: 1000, to: 2599, area: areas.kobenhavn },
    { from: 2600, to: 2999, area: areas.kobenhavnsOmegn },
    { from: 3000, to: 3699, area: areas.nordsjaelland },
    { from: 3700, to: 3799, area: areas.bornholm },
    { from: 4000, to: 4099, area: areas.ostsjaelland },
    { from: 4100, to: 4599, area: areas.vestsjaelland },
    { from: 4600, to: 4699, area: areas.ostsjaelland },
    { from: 4700, to: 4799, area: areas.sydsjaelland },
    { from: 4800, to: 4999, area: areas.lollandFalster },
    { from: 5000, to: 5999, area: areas.fyn },
    { from: 6000, to: 6899, area: areas.sydjylland },
    { from: 6900, to: 6999, area: areas.vestjylland },
    { from: 7000, to: 7399, area: areas.sydjylland },
    { from: 7400, to: 7999, area: areas.vestjylland },
    { from: 8000, to: 8999, area: areas.ostjylland },
    { from: 9000, to: 9999, area: areas.nordjylland },
];

// Områdenøgler fra før hele landet var dækket. Medarbejdere i databasen kan stadig have dem.
const legacyAreas = {
    roskilde: areas.ostsjaelland,
    koege: areas.ostsjaelland,
    holbaek: areas.vestsjaelland,
    naestved: areas.sydsjaelland,
};

function normalizeArea(area) {
    return legacyAreas[area] ?? area;
}

function areaFromZip(zip) {
    if (!/^\d{4}$/.test(String(zip ?? "").trim())) return null;
    const number = Number(zip);
    return zipRanges.find(range => number >= range.from && number <= range.to)?.area ?? null;
}

function areaFromAddress(address) {
    return areaFromZip(parseAddress(address).zip);
}

// Lokationer oprettet før postalCode fandtes, har kun adressen
function areaOfLocation(location) {
    return areaFromZip(location?.postalCode) ?? areaFromAddress(location?.address);
}

module.exports = { areas, areaLabels, normalizeArea, areaFromZip, areaFromAddress, areaOfLocation };
