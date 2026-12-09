import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { readFileSync, writeFileSync, unlinkSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { editRefusal, editReminders, isPrettierFile, projectPath } from '../../.claude/hooks/rules.js';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const runHook = (name, filePath) =>
    execFileSync('node', [path.join(root, '.claude/hooks', name)], {
        input: JSON.stringify({ tool_name: 'Edit', tool_input: { file_path: filePath } }),
        env: { ...process.env, CLAUDE_PROJECT_DIR: root },
        encoding: 'utf8'
    });

describe('Claude Code hooks', () => {
    it('settings.json is valid and points at the hook scripts', () => {
        const settings = JSON.parse(readFileSync(path.join(root, '.claude/settings.json'), 'utf8'));
        for (const event of ['PreToolUse', 'PostToolUse']) {
            const [entry] = settings.hooks[event];
            assert.equal(entry.matcher, 'Edit|Write|MultiEdit');
            assert.ok(entry.hooks[0].timeout <= 15, 'hooks stay fast');
        }
    });

    it('projectPath keeps only files inside the project, with forward slashes', () => {
        assert.equal(projectPath('/repo', '/repo/src/app.js'), 'src/app.js');
        assert.equal(projectPath('/repo', 'src/app.js'), 'src/app.js');
        assert.equal(projectPath('/repo', '/elsewhere/x.js'), null);
        assert.equal(projectPath('/repo', undefined), null);
    });

    it('refuses edits to shipped migrations and generated files only', () => {
        const shipped = { isShipped: () => true };
        const fresh = { isShipped: () => false };
        assert.match(editRefusal('src/db/migrations/001_initial.sql', shipped), /shipped migration/);
        assert.equal(editRefusal('src/db/migrations/099_new.sql', fresh), null);
        assert.match(editRefusal('public/css/themes.css', fresh), /build:themes/);
        assert.match(editRefusal('package-lock.json', fresh), /npm install/);
        assert.equal(editRefusal('src/app.js', shipped), null);
    });

    it('reminds about the systems a file ripples into', () => {
        assert.match(editReminders('src/i18n/fr.js').join(), /en, es, fr and pt/);
        assert.match(editReminders('public/sw.js').join(), /VERSION/);
        assert.match(editReminders('src/models/payments.js').join(), /Money/);
        assert.deepEqual(editReminders('src/controllers/guests.js'), []);
        assert.ok(isPrettierFile('docs/x.md') && !isPrettierFile('src/views/a.ejs'));
    });

    it('reports post-edit formatting issues as advisory context, not a blocking decision', () => {
        const file = path.join(root, 'tests', `claude-hook-format-${process.pid}.js`);
        writeFileSync(file, 'const value={answer:42}\\n');
        try {
            const result = JSON.parse(runHook('post-edit.js', file));
            assert.equal(result.decision, undefined, 'PostToolUse cannot block an edit that already happened');
            assert.match(result.hookSpecificOutput.additionalContext, /not Prettier-formatted/);
        } finally {
            unlinkSync(file);
        }
    });

    it('the scripts answer in the hook JSON format', () => {
        const denied = JSON.parse(runHook('pre-edit.js', path.join(root, 'public/css/themes.css')));
        assert.equal(denied.hookSpecificOutput.permissionDecision, 'deny');
        assert.equal(runHook('pre-edit.js', path.join(root, 'src/app.js')), '');
        const reminded = JSON.parse(runHook('post-edit.js', path.join(root, 'src/routes/index.js')));
        assert.equal(reminded.decision, undefined, 'a formatted file is not flagged');
        assert.match(reminded.hookSpecificOutput.additionalContext, /access chain/);
        assert.equal(runHook('post-edit.js', path.join(root, 'src/controllers/guests.js')), '');
    });
});
