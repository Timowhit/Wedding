import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { probeConnection, skipWithoutDb } from '../helpers/app.js';

const DEFAULT_PG_PORT = 5432;
// Node has no public list of open sockets; _getActiveHandles is the long-standing way to see them.
const socketsTo = (url) =>
    process._getActiveHandles().filter((handle) => handle.remotePort === Number(url.port || DEFAULT_PG_PORT)).length;
const SETTLE_MS = 5000;

/** Resolves to the probe's error (or null), failing the test if it takes longer than SETTLE_MS. */
const settle = (promise) =>
    Promise.race([
        promise.then(
            () => null,
            (error) => error
        ),
        new Promise((_, reject) => setTimeout(() => reject(new Error('the probe did not settle')), SETTLE_MS).unref())
    ]);

// A database the tests cannot use fails the file at once with the reason, and leaves no socket
// behind that would keep the run alive for a minute (CLD-055).
describe('the test database connection check', { skip: skipWithoutDb }, () => {
    it('a closed port fails at once with the reason', async () => {
        const url = new URL(process.env.TEST_DB_URL);
        url.port = '1';
        const error = await settle(probeConnection(url.href, false));
        assert.match(error?.message ?? '', /^Cannot connect to TEST_DB_URL: .*ECONNREFUSED/);
    });

    it('without the password, it fails (or connects, on a server that trusts the user) and closes its socket', async () => {
        const url = new URL(process.env.TEST_DB_URL);
        url.password = '';
        const error = await settle(probeConnection(url.href, false));
        if (error) assert.match(error.message, /^Cannot connect to TEST_DB_URL: /);
        await new Promise((resolve) => setTimeout(resolve, 100));
        assert.equal(socketsTo(url), 0, 'no socket left open to the database');
    });
});
