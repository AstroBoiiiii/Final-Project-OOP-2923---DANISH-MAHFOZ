/* ===== BEAUTIFY - IPC SURFACE =====
 * Every channel here is named and narrow. There is deliberately no generic
 * `invoke` passthrough — that would hand the renderer the whole main process
 * and defeat contextIsolation (CLAUDE.md §3).
 */

const { ipcMain, shell, app } = require('electron');

const gemini = require('./gemini');
const prompts = require('./prompts');
const store = require('./store');
const config = require('./config');

/* ===== RESULT ENVELOPE =====
 * Errors thrown inside ipcMain.handle reach the renderer as a mangled string.
 * Wrap everything so the renderer always gets { ok, data } or { ok, error }.
 */
function handle(channel, fn) {
    ipcMain.handle(channel, async (_event, payload) => {
        try {
            return { ok: true, data: await fn(payload || {}) };
        } catch (err) {
            console.error(`[ipc] ${channel} failed:`, err);
            return {
                ok: false,
                error: {
                    code: err.code || 'error',
                    message: err.message || 'Something went wrong.',
                    detail: err.detail || null
                }
            };
        }
    });
}

/* ===== VALIDATION =====
 * The model is well-behaved but not guaranteed. Anything written to
 * profile.json gets clamped to the domain model in CLAUDE.md §1 first.
 */
const UNDERTONES = ['warm', 'cool', 'neutral', 'olive'];
const CONFIDENCE = ['low', 'medium', 'high'];
const FACE_SHAPES = ['oval', 'round', 'square', 'heart', 'oblong', 'diamond'];
const LIGHTING = ['good', 'acceptable', 'poor'];

// Belt and braces on the "no diagnosis" rule in the prompt.
const CLINICAL_TERMS = /\b(acne|rosacea|eczema|melasma|psoriasis|dermatitis|vitiligo|keratosis)\b/i;

function pick(value, allowed, fallback) {
    return allowed.includes(value) ? value : fallback;
}

function normalizeAnalysis(raw) {
    const level = Math.min(10, Math.max(1, Math.round(Number(raw?.monkToneLevel)) || 5));

    const observations = (Array.isArray(raw?.observations) ? raw.observations : [])
        .filter(o => typeof o === 'string' && o.trim())
        .map(o => o.trim().slice(0, 120))
        .filter(o => !CLINICAL_TERMS.test(o))
        .slice(0, 4);

    return {
        monkToneLevel: level,
        monkToneHex: prompts.MST_HEX[level],
        undertone: pick(raw?.undertone, UNDERTONES, 'neutral'),
        undertoneConfidence: pick(raw?.undertoneConfidence, CONFIDENCE, 'low'),
        undertoneConfirmedBy: null,
        faceShape: pick(raw?.faceShape, FACE_SHAPES, 'oval'),
        observations,
        lightingQuality: pick(raw?.lightingQuality, LIGHTING, 'acceptable'),
        lightingIssue: typeof raw?.lightingIssue === 'string' ? raw.lightingIssue.slice(0, 200) : null,
        userEdits: []
    };
}

function normalizeScores(raw) {
    if (!Array.isArray(raw)) return [];
    return raw
        .map(item => ({
            productId: Number(item?.productId),
            score: Math.min(100, Math.max(0, Math.round(Number(item?.score)) || 0)),
            reason: typeof item?.reason === 'string' ? item.reason.trim().slice(0, 120) : ''
        }))
        .filter(item => Number.isFinite(item.productId));
}

/* ===== REGISTRATION ===== */
function registerIpc() {

    /* ----- The four Gemini channels (CLAUDE.md §3) ----- */

    handle('gemini:analyzeFace', async ({ frontB64, leftB64, rightB64, refB64 }) => {
        if (!frontB64) throw Object.assign(new Error('A front-facing photo is required.'), { code: 'missing_front' });

        // Label each image so the model knows which is which — the ordering
        // alone is not a contract.
        const parts = [];
        const add = (label, b64) => {
            const part = gemini.imagePart(b64);
            if (!part) return;
            parts.push({ text: label });
            parts.push(part);
        };

        add('White-balance reference frame (plain white paper beside the cheek):', refB64);
        add('Front view:', frontB64);
        add('Left profile:', leftB64);
        add('Right profile:', rightB64);

        const { text, cached } = await gemini.generate({
            model: gemini.VISION_MODEL,
            systemInstruction: prompts.FACE_ANALYSIS,
            contents: [{ role: 'user', parts }],
            generationConfig: { temperature: 0.2, responseMimeType: 'application/json' }
        });

        const parsed = gemini.extractJson(text);
        if (!parsed) {
            throw Object.assign(
                new Error('The analysis came back in a format this app could not read. Try the scan again.'),
                { code: 'bad_json', detail: text.slice(0, 300) }
            );
        }

        return { analysis: normalizeAnalysis(parsed), cached };
    });

    handle('gemini:chat', async ({ messages, profile, products }) => {
        const history = (Array.isArray(messages) ? messages : [])
            .filter(m => m && typeof m.content === 'string' && m.content.trim())
            .slice(-20)  // keep the context tight; the profile carries the memory
            .map(m => ({
                role: m.role === 'model' || m.role === 'assistant' ? 'model' : 'user',
                parts: [{ text: m.content }]
            }));

        if (!history.length) throw Object.assign(new Error('Nothing to send.'), { code: 'empty_input' });

        const { text, cached } = await gemini.generate({
            model: gemini.TEXT_MODEL,
            systemInstruction: prompts.chatSystemInstruction({
                profile,
                products,
                hasScan: Boolean(profile?.activeScanId)
            }),
            contents: history,
            generationConfig: { temperature: 0.7 }
        });

        return { reply: text, cached };
    });

    handle('gemini:scoreProducts', async ({ profile, products }) => {
        const list = Array.isArray(products) ? products.slice(0, 12) : [];
        if (!list.length) return { scores: [] };

        const { text, cached } = await gemini.generate({
            model: gemini.TEXT_MODEL,
            contents: [{ role: 'user', parts: [{ text: prompts.scoringPrompt({ profile, products: list }) }] }],
            generationConfig: { temperature: 0.3, responseMimeType: 'application/json' }
        });

        const parsed = gemini.extractJson(text);
        if (!parsed) {
            throw Object.assign(
                new Error('Scores came back unreadable. Try again.'),
                { code: 'bad_json', detail: text.slice(0, 300) }
            );
        }

        return { scores: normalizeScores(parsed), cached };
    });

    handle('gemini:reviewMakeup', async ({ imageB64, profile, question }) => {
        const image = gemini.imagePart(imageB64);
        if (!image) throw Object.assign(new Error('A photo is required.'), { code: 'missing_image' });

        const { text, cached } = await gemini.generate({
            model: gemini.VISION_MODEL,
            contents: [{
                role: 'user',
                parts: [{ text: prompts.makeupReviewPrompt({ profile, question }) }, image]
            }],
            generationConfig: { temperature: 0.6 }
        });

        return { review: text, cached };
    });

    /* ----- Chat titling (CLAUDE.md §2) ----- */

    handle('gemini:titleChat', async ({ firstMessage }) => {
        const { text } = await gemini.generate({
            model: gemini.TEXT_MODEL,
            contents: [{ role: 'user', parts: [{ text: prompts.titlePrompt(firstMessage) }] }],
            generationConfig: { temperature: 0.4, maxOutputTokens: 500 }
        });

        const title = text.replace(/^["'\s]+|["'.\s]+$/g, '').slice(0, 60);
        return { title: title || 'New chat' };
    });

    /* ----- Local store ----- */

    handle('store:readProfile', () => store.readProfile());
    handle('store:writeProfile', ({ profile }) => store.writeProfile(profile));

    handle('store:saveScan', async ({ scan, images, makeActive = true }) => {
        const profile = await store.readProfile();

        // Respect the privacy choice: frames only hit disk under log_and_images.
        const keepImages = profile.savePreference === 'log_and_images';
        if (keepImages && images) await store.saveFaceImages(scan.scanId, images);

        const record = { ...scan, hasImages: keepImages };
        const existing = profile.scans.findIndex(s => s.scanId === scan.scanId);
        if (existing === -1) profile.scans.unshift(record);
        else profile.scans[existing] = record;

        if (makeActive) profile.activeScanId = scan.scanId;

        await store.writeProfile(profile);
        return { profile, savedImages: keepImages };
    });

    handle('store:readFaces', ({ scanId }) => store.readFaceImages(scanId));
    handle('store:deleteFaces', ({ scanId }) => store.deleteFaceImages(scanId));

    handle('store:listChats', () => store.listChats());
    handle('store:readChat', ({ chatId }) => store.readChat(chatId));
    handle('store:writeChat', ({ chat }) => store.writeChat(chat));
    handle('store:deleteChat', ({ chatId }) => store.deleteChat(chatId));

    handle('store:readWardrobe', () => store.readWardrobe());
    handle('store:writeWardrobe', ({ wardrobe }) => store.writeWardrobe(wardrobe));

    handle('store:deleteAllData', () => store.deleteAllData());

    /* ----- App info ----- */

    handle('app:info', () => ({
        hasApiKey: config.hasApiKey(),
        visionModel: config.VISION_MODEL,
        textModel: config.TEXT_MODEL,
        userDataPath: store.paths.root(),
        version: app.getVersion()
    }));

    handle('app:openDataFolder', async () => {
        await shell.openPath(store.paths.root());
        return { ok: true };
    });

    handle('app:openExternal', async ({ url }) => {
        // Only ever hand the OS an http(s) URL, never a file:// or custom scheme.
        if (typeof url !== 'string' || !/^https?:\/\//i.test(url)) {
            throw Object.assign(new Error('Only http(s) links can be opened.'), { code: 'bad_url' });
        }
        await shell.openExternal(url);
        return { ok: true };
    });
}

module.exports = { registerIpc, normalizeAnalysis, normalizeScores };
