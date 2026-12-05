import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { ESLint } from 'eslint';

// The architecture rules in eslint.config.js: SQL only in src/models and src/db, pure validators.
const eslint = new ESLint();
const problems = async (filePath, code) => {
    const [result] = await eslint.lintText(code, { filePath });
    return result.messages.filter((m) => ['no-restricted-imports', 'no-restricted-syntax'].includes(m.ruleId));
};

describe('architecture lint rules', () => {
    it('refuse SQL in controllers, middleware, services and utilities', async () => {
        for (const dir of ['controllers', 'middleware', 'services', 'utils']) {
            const found = await problems(
                `src/${dir}/probe.js`,
                "import db from '../models/db.js';\nexport const f = (id) => db.query('SELECT 1 WHERE $1', [id]);\n"
            );
            assert.equal(found.length, 2, `${dir}: default import and .query() are both reported`);
        }
        assert.equal((await problems('src/services/probe.js', "import pg from 'pg';\nexport default pg;\n")).length, 1);
    });

    it('let controllers use transactions and error codes, and models run SQL', async () => {
        const controller =
            "import { PG_ERRORS, withTransaction } from '../models/db.js';\nexport const x = [PG_ERRORS, withTransaction];\n";
        assert.deepEqual(await problems('src/controllers/probe.js', controller), []);
        const model = "import db from './db.js';\nexport const f = () => db.query('SELECT 1');\n";
        assert.deepEqual(await problems('src/models/probe.js', model), []);
    });

    it('keep validators free of the database and services', async () => {
        const found = await problems(
            'src/validators/probe.js',
            "import { withTransaction } from '../models/db.js';\nimport { sendInviteEmail } from '../services/email.js';\nexport const v = [withTransaction, sendInviteEmail];\n"
        );
        assert.equal(found.length, 2);
        const pure = "import { assignableRoles } from '../models/weddings.js';\nexport const v = assignableRoles;\n";
        assert.deepEqual(await problems('src/validators/probe.js', pure), []);
    });
});
