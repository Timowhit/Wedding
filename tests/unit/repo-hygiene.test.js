import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';

// Files that hold secrets or personal data must never be committed (CLAUDE.md "Engineering
// standards"). .gitignore keeps them out of `git add .`; this catches a forced add.
const FORBIDDEN = [
    { pattern: /(^|\/)\.env(\.(?!example$)[^/]+)?$/, why: 'environment file (secrets)' },
    { pattern: /\.(pem|key|p12|pfx)$/i, why: 'private key or certificate bundle' },
    { pattern: /(^|\/)id_(rsa|ed25519|ecdsa)$/, why: 'SSH private key' },
    { pattern: /\.(sql\.gz|dump|backup|bak)$/i, why: 'database dump or backup (customer data)' },
    { pattern: /(^|\/)\.claude\/settings\.local\.json$/, why: 'personal Claude Code settings' }
];

/** Forbidden files among `paths`, with the reason each is refused. */
const forbiddenFiles = (paths) =>
    paths.flatMap((file) => FORBIDDEN.filter((rule) => rule.pattern.test(file)).map((rule) => `${file}: ${rule.why}`));

const trackedFiles = () => {
    try {
        return execFileSync('git', ['ls-files', '-z'], { encoding: 'utf8' }).split('\0').filter(Boolean);
    } catch {
        return null; // not a git checkout (e.g. a downloaded archive)
    }
};

describe('repository hygiene', () => {
    it('no secrets, keys, dumps or personal settings are committed', (t) => {
        const files = trackedFiles();
        if (!files) return t.skip('not a git checkout');
        assert.deepEqual(forbiddenFiles(files), []);
    });

    it('the rules catch what they should and allow the example file', () => {
        assert.deepEqual(forbiddenFiles(['.env.example', 'src/app.js', 'docs/keys.md']), []);
        assert.equal(forbiddenFiles(['.env', '.env.production', 'certs/server.pem', 'backup.dump']).length, 4);
        assert.equal(forbiddenFiles(['.claude/settings.local.json', '.claude/settings.json']).length, 1);
    });
});
