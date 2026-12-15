// Kører kald med samme nøgle ét ad gangen, i den rækkefølge de kom. Gælder kun i denne
// proces: kører appen i flere instanser, skal låsen ligge i databasen i stedet.
function createKeyedLock() {
    const tails = new Map();

    return async function withLock(key, run) {
        const previous = tails.get(key) ?? Promise.resolve();
        let release;
        const done = new Promise(resolve => { release = resolve; });
        const tail = previous.then(() => done);
        tails.set(key, tail);

        await previous;
        try {
            return await run();
        } finally {
            release();
            if (tails.get(key) === tail) tails.delete(key);
        }
    };
}

module.exports = { createKeyedLock };
