/**
 * PreToolUse hook (Edit|Write|MultiEdit): refuses edits to shipped migrations and generated files.
 * Reads the hook's JSON on stdin; answers with a deny decision, or nothing to let the edit through.
 * Never blocks on its own failure.
 */
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { editRefusal, projectPath } from './rules.js';

const projectDir = process.env.CLAUDE_PROJECT_DIR || process.cwd();

/** True when the file exists on origin/main (unknown counts as not shipped). */
const isShipped = (file) => {
    try {
        execFileSync('git', ['cat-file', '-e', `origin/main:${file}`], { cwd: projectDir, stdio: 'ignore' });
        return true;
    } catch {
        return false;
    }
};

try {
    const input = JSON.parse(readFileSync(0, 'utf8'));
    const file = projectPath(projectDir, input.tool_input?.file_path);
    const reason = file && editRefusal(file, { isShipped });
    if (reason) {
        process.stdout.write(
            JSON.stringify({
                hookSpecificOutput: {
                    hookEventName: 'PreToolUse',
                    permissionDecision: 'deny',
                    permissionDecisionReason: reason
                }
            })
        );
    }
} catch {
    // A broken hook must not stop work: the edit goes ahead and CI still checks.
}
