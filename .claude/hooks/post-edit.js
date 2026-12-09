/**
 * PostToolUse hook (Edit|Write|MultiEdit): checks formatting with Prettier and adds concise
 * cross-system reminders. PostToolUse runs after the edit, so it cannot block or undo it.
 * Reads the hook's JSON on stdin and returns additional context only.
 */
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { editReminders, isPrettierFile, projectPath } from './rules.js';

const projectDir = process.env.CLAUDE_PROJECT_DIR || process.cwd();

/** True when Prettier would reformat the file; false when ignored or Prettier is unavailable. */
const needsFormatting = async (file) => {
    if (!isPrettierFile(file)) return false;
    let prettier;
    try {
        prettier = await import('prettier');
    } catch {
        return false;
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
        const context = [];
        if (await needsFormatting(file)) {
            context.push(`${file} is not Prettier-formatted; run: npx prettier --write ${file}`);
        }
        context.push(...editReminders(file));
        if (context.length > 0) {
            process.stdout.write(
                JSON.stringify({
                    hookSpecificOutput: {
                        hookEventName: 'PostToolUse',
                        additionalContext: context.join('\\n')
                    }
                })
            );
        }
    }
} catch {
    // Feedback only: a failure here never affects the edit.
}
