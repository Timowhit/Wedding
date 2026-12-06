/**
 * PostToolUse hook (Edit|Write|MultiEdit): checks the edited file's formatting with Prettier and
 * adds short reminders for files whose changes ripple into other systems. It never changes files.
 * Reads the hook's JSON on stdin; answers with feedback for Claude, or nothing.
 */
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { editReminders, isPrettierFile, projectPath } from './rules.js';

const projectDir = process.env.CLAUDE_PROJECT_DIR || process.cwd();

/** True when Prettier would reformat the file; false when it is fine, ignored or Prettier is missing. */
const needsFormatting = async (file) => {
    if (!isPrettierFile(file)) return false;
    let prettier;
    try {
        prettier = await import('prettier');
    } catch {
        return false; // dependencies not installed yet
    }
    const full = path.join(projectDir, file);
    const info = await prettier.getFileInfo(full, {
        ignorePath: [path.join(projectDir, '.prettierignore'), path.join(projectDir, '.gitignore')]
    });
    if (info.ignored || !info.inferredParser) return false;
    const options = (await prettier.resolveConfig(full)) ?? {};
    return !(await prettier.check(readFileSync(full, 'utf8'), { ...options, filepath: full }));
};

try {
    const input = JSON.parse(readFileSync(0, 'utf8'));
    const file = projectPath(projectDir, input.tool_input?.file_path);
    if (file) {
        const output = {};
        if (await needsFormatting(file)) {
            output.decision = 'block';
            output.reason = `${file} is not Prettier-formatted (npm run check will fail). Run: npx prettier --write ${file}`;
        }
        const reminders = editReminders(file);
        if (reminders.length > 0) {
            output.hookSpecificOutput = { hookEventName: 'PostToolUse', additionalContext: reminders.join('\n') };
        }
        if (Object.keys(output).length > 0) process.stdout.write(JSON.stringify(output));
    }
} catch {
    // Feedback only: a failure here never affects the edit.
}
