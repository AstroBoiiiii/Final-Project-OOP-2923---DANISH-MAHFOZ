/* ===== BEAUTIFY - GEMINI CLIENT (MAIN PROCESS ONLY) =====
 * The API key never leaves this process. Renderers reach these calls through
 * the four named IPC channels in ipc.js and nothing else (CLAUDE.md §3).
 *
 * Every response is cached on disk by a hash of its request, so a demo path
 * run once is warm forever after — that is the CLAUDE.md §9 quota mitigation.
 */

const crypto = require('crypto');
const fsp = require('fs').promises;
const path = require('path');

const { getApiKey, hasApiKey, VISION_MODEL, TEXT_MODEL } = require('./config');
const store = require('./store');

const ENDPOINT = 'https://generativelanguage.googleapis.com/v1beta/models';
const REQUEST_TIMEOUT_MS = 90000;

/* ===== TYPED ERRORS =====
 * The renderer shows different UI for "no key configured" than for "quota
 * exhausted" than for "you are offline". Give it something to switch on.
 */
class GeminiError extends Error {
    constructor(code, message, detail) {
        super(message);
        this.name = 'GeminiError';
        this.code = code;      // no_key | quota | network | http | blocked | empty | bad_json
        this.detail = detail || null;
    }
}

/* ===== RESPONSE CACHE ===== */
function hashRequest(payload) {
    return crypto.createHash('sha256').update(JSON.stringify(payload)).digest('hex');
}

async function cacheGet(key) {
    try {
        const raw = await fsp.readFile(path.join(store.paths.aiCache(), `${key}.json`), 'utf8');
        return JSON.parse(raw);
    } catch {
        return null;
    }
}

async function cacheSet(key, value) {
    try {
        await fsp.mkdir(store.paths.aiCache(), { recursive: true });
        await fsp.writeFile(
            path.join(store.paths.aiCache(), `${key}.json`),
            JSON.stringify({ cachedAt: new Date().toISOString(), value }),
            'utf8'
        );
    } catch (err) {
        // A cache miss is survivable; never fail the user's request over it.
        console.error('[gemini] cache write failed:', err.message);
    }
}

/* ===== JSON REPAIR (CLAUDE.md §9) =====
 * Models put fences on JSON no matter how firmly you ask them not to.
 */
function extractJson(text) {
    if (typeof text !== 'string') return null;

    let cleaned = text.trim();

    // Strip ```json ... ``` fences
    const fence = cleaned.match(/^```(?:json)?\s*([\s\S]*?)\s*```$/i);
    if (fence) cleaned = fence[1].trim();

    try {
        return JSON.parse(cleaned);
    } catch { /* fall through to brace scanning */ }

    // Last resort: pull the outermost {...} or [...] out of surrounding prose.
    const start = cleaned.search(/[{[]/);
    if (start === -1) return null;

    const open = cleaned[start];
    const close = open === '{' ? '}' : ']';
    let depth = 0;
    let inString = false;
    let escaped = false;

    for (let i = start; i < cleaned.length; i++) {
        const ch = cleaned[i];

        if (inString) {
            if (escaped) escaped = false;
            else if (ch === '\\') escaped = true;
            else if (ch === '"') inString = false;
            continue;
        }

        if (ch === '"') inString = true;
        else if (ch === open) depth++;
        else if (ch === close) {
            depth--;
            if (depth === 0) {
                try {
                    return JSON.parse(cleaned.slice(start, i + 1));
                } catch {
                    return null;
                }
            }
        }
    }

    return null;
}

/* ===== IMAGE PARTS ===== */
function imagePart(dataUrl) {
    if (typeof dataUrl !== 'string' || !dataUrl) return null;

    const match = dataUrl.match(/^data:(image\/[a-zA-Z+]+);base64,(.*)$/);
    const mimeType = match ? match[1] : 'image/jpeg';
    const data = match ? match[2] : dataUrl.replace(/^data:[^,]*,/, '');

    if (!data) return null;
    return { inlineData: { mimeType, data } };
}

/* ===== CORE CALL ===== */
async function generate({ model, contents, systemInstruction, generationConfig, cacheable = true }) {
    if (!hasApiKey()) {
        throw new GeminiError(
            'no_key',
            'No Gemini API key configured. Copy .env.example to .env and add GEMINI_API_KEY, then restart the app.'
        );
    }

    const body = { contents };
    if (systemInstruction) body.systemInstruction = { parts: [{ text: systemInstruction }] };
    if (generationConfig) body.generationConfig = generationConfig;

    const cacheKey = hashRequest({ model, body });

    if (cacheable) {
        const hit = await cacheGet(cacheKey);
        if (hit) return { text: hit.value, cached: true, cachedAt: hit.cachedAt };
    }

    let response;
    try {
        response = await fetch(`${ENDPOINT}/${model}:generateContent`, {
            method: 'POST',
            headers: {
                'Content-Type': 'application/json',
                'x-goog-api-key': getApiKey()
            },
            body: JSON.stringify(body),
            signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS)
        });
    } catch (err) {
        const timedOut = err.name === 'TimeoutError' || err.name === 'AbortError';
        throw new GeminiError(
            'network',
            timedOut
                ? 'Gemini did not respond in time. Check your connection and try again.'
                : 'Could not reach Gemini. Check your internet connection and try again.',
            err.message
        );
    }

    const raw = await response.text();

    if (!response.ok) {
        let apiMessage = raw.slice(0, 400);
        try { apiMessage = JSON.parse(raw)?.error?.message || apiMessage; } catch { /* keep raw */ }

        if (response.status === 429) {
            throw new GeminiError('quota', 'Gemini quota reached. Wait a minute and try again.', apiMessage);
        }
        if (response.status === 400 && /API key/i.test(apiMessage)) {
            throw new GeminiError('no_key', 'Gemini rejected the API key. Check GEMINI_API_KEY in .env.', apiMessage);
        }
        throw new GeminiError('http', `Gemini returned ${response.status}.`, apiMessage);
    }

    let parsed;
    try {
        parsed = JSON.parse(raw);
    } catch {
        throw new GeminiError('bad_json', 'Gemini sent a response this app could not read.', raw.slice(0, 400));
    }

    const candidate = parsed?.candidates?.[0];

    if (parsed?.promptFeedback?.blockReason) {
        throw new GeminiError('blocked', 'Gemini declined to answer that request.', parsed.promptFeedback.blockReason);
    }
    if (candidate?.finishReason === 'SAFETY') {
        throw new GeminiError('blocked', 'Gemini declined to answer that request.', 'SAFETY');
    }

    const text = (candidate?.content?.parts || [])
        .map(p => p.text)
        .filter(Boolean)
        .join('')
        .trim();

    if (!text) {
        throw new GeminiError('empty', 'Gemini returned an empty response. Try again.', candidate?.finishReason || null);
    }

    if (cacheable) await cacheSet(cacheKey, text);
    return { text, cached: false };
}

module.exports = {
    GeminiError,
    generate,
    extractJson,
    imagePart,
    VISION_MODEL,
    TEXT_MODEL,
    hasApiKey
};
