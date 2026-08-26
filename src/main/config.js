/* ===== BEAUTIFY - MAIN PROCESS CONFIG =====
 * Loads the Gemini key from the environment or a gitignored .env file.
 * This module is main-process only. Nothing here may ever be sent to a renderer.
 */

const fs = require('fs');
const path = require('path');

/* ===== .env LOADING ===== */
// Deliberately dependency-free: one less thing that can fail on a fresh clone
// four days before recording.
function loadDotEnv(dir) {
    const file = path.join(dir, '.env');
    if (!fs.existsSync(file)) return;

    const lines = fs.readFileSync(file, 'utf8').split(/\r?\n/);
    for (const line of lines) {
        const trimmed = line.trim();
        if (!trimmed || trimmed.startsWith('#')) continue;

        const eq = trimmed.indexOf('=');
        if (eq === -1) continue;

        const key = trimmed.slice(0, eq).trim();
        let value = trimmed.slice(eq + 1).trim();

        // Strip matching surrounding quotes if present
        if (value.length >= 2 &&
            ((value[0] === '"' && value.endsWith('"')) ||
             (value[0] === "'" && value.endsWith("'")))) {
            value = value.slice(1, -1);
        }

        if (key && !process.env[key]) process.env[key] = value;
    }
}

// Project root: src/main/config.js -> ../../
const PROJECT_ROOT = path.resolve(__dirname, '..', '..');
loadDotEnv(PROJECT_ROOT);

/* ===== MODELS ===== */
// gemini-2.5-flash is vision-capable and fast enough to keep a live demo moving.
// Overridable from .env if a model name changes under you.
const VISION_MODEL = process.env.GEMINI_VISION_MODEL || 'gemini-2.5-flash';
const TEXT_MODEL = process.env.GEMINI_TEXT_MODEL || 'gemini-2.5-flash';

module.exports = {
    PROJECT_ROOT,
    VISION_MODEL,
    TEXT_MODEL,
    getApiKey: () => (process.env.GEMINI_API_KEY || '').trim(),
    hasApiKey: () => Boolean((process.env.GEMINI_API_KEY || '').trim())
};
