/* ===== BEAUTIFY - LOCAL DATA STORE =====
 * Everything lives under Electron's userData directory. Nothing is uploaded
 * anywhere except the single analysis request to the Gemini API (CLAUDE.md §8).
 *
 *   userData/
 *     profile.json
 *     faces/<scanId>/{reference,front,left,right}.jpg
 *     chats/<chatId>.json
 *     wardrobe.json
 *     ai-cache/<hash>.json
 */

const fs = require('fs');
const fsp = fs.promises;
const path = require('path');
const { app } = require('electron');

/* ===== PATHS ===== */
const root = () => app.getPath('userData');
const paths = {
    root,
    profile: () => path.join(root(), 'profile.json'),
    wardrobe: () => path.join(root(), 'wardrobe.json'),
    faces: () => path.join(root(), 'faces'),
    faceDir: (scanId) => path.join(root(), 'faces', scanId),
    chats: () => path.join(root(), 'chats'),
    chat: (chatId) => path.join(root(), 'chats', `${chatId}.json`),
    aiCache: () => path.join(root(), 'ai-cache')
};

async function ensureDirs() {
    for (const dir of [paths.faces(), paths.chats(), paths.aiCache()]) {
        await fsp.mkdir(dir, { recursive: true });
    }
}

/* ===== ID SAFETY =====
 * scanId / chatId reach us from the renderer. They are used to build file
 * paths, so they get whitelisted rather than trusted.
 */
const SAFE_ID = /^[A-Za-z0-9_-]{1,64}$/;

function assertSafeId(id, label) {
    if (typeof id !== 'string' || !SAFE_ID.test(id)) {
        throw new Error(`Invalid ${label}: ${String(id).slice(0, 40)}`);
    }
    return id;
}

/* ===== JSON HELPERS ===== */
async function readJson(file, fallback) {
    try {
        const raw = await fsp.readFile(file, 'utf8');
        return JSON.parse(raw);
    } catch (err) {
        if (err.code !== 'ENOENT') {
            console.error(`[store] could not read ${file}:`, err.message);
        }
        return fallback;
    }
}

async function writeJson(file, value) {
    await fsp.mkdir(path.dirname(file), { recursive: true });
    // Write-then-rename so a crash mid-write cannot leave a truncated profile.
    const tmp = `${file}.tmp`;
    await fsp.writeFile(tmp, JSON.stringify(value, null, 2), 'utf8');
    await fsp.rename(tmp, file);
    return value;
}

/* ===== PROFILE ===== */
function defaultProfile() {
    return {
        name: '',
        age: null,
        gender: '',
        pinHash: null,
        savePreference: 'log_only',
        activeScanId: null,
        scans: [],
        skinType: null,
        sensitive: false,
        preferences: {
            finish: [],
            coverage: null,
            styles: [],
            avoid: [],
            budgetPerItem: 50,
            mirrorPreview: true
        },
        onboarded: false
    };
}

// Merge stored profile over the default so a profile written by an older build
// never arrives at the renderer missing a key.
function normalizeProfile(stored) {
    const base = defaultProfile();
    if (!stored || typeof stored !== 'object') return base;

    return {
        ...base,
        ...stored,
        scans: Array.isArray(stored.scans) ? stored.scans : [],
        preferences: { ...base.preferences, ...(stored.preferences || {}) }
    };
}

async function readProfile() {
    return normalizeProfile(await readJson(paths.profile(), null));
}

async function writeProfile(profile) {
    return writeJson(paths.profile(), normalizeProfile(profile));
}

/* ===== FACE IMAGES ===== */
const ANGLES = ['reference', 'front', 'left', 'right'];

function dataUrlToBuffer(dataUrl) {
    if (typeof dataUrl !== 'string') return null;
    const comma = dataUrl.indexOf(',');
    const payload = comma === -1 ? dataUrl : dataUrl.slice(comma + 1);
    if (!payload) return null;
    return Buffer.from(payload, 'base64');
}

/**
 * Persist scan frames. Only ever called when savePreference is
 * 'log_and_images' — the caller enforces that, and so do we.
 */
async function saveFaceImages(scanId, images) {
    assertSafeId(scanId, 'scanId');
    const dir = paths.faceDir(scanId);
    await fsp.mkdir(dir, { recursive: true });

    const saved = [];
    for (const angle of ANGLES) {
        const buf = dataUrlToBuffer(images?.[angle]);
        if (!buf || !buf.length) continue;
        await fsp.writeFile(path.join(dir, `${angle}.jpg`), buf);
        saved.push(angle);
    }
    return { scanId, saved };
}

async function readFaceImages(scanId) {
    assertSafeId(scanId, 'scanId');
    const dir = paths.faceDir(scanId);
    const out = {};
    for (const angle of ANGLES) {
        try {
            const buf = await fsp.readFile(path.join(dir, `${angle}.jpg`));
            out[angle] = `data:image/jpeg;base64,${buf.toString('base64')}`;
        } catch { /* angle not saved — expected under log_only */ }
    }
    return out;
}

async function deleteFaceImages(scanId) {
    assertSafeId(scanId, 'scanId');
    await fsp.rm(paths.faceDir(scanId), { recursive: true, force: true });
    return { ok: true };
}

/* ===== CHATS ===== */
async function listChats() {
    await ensureDirs();
    let files;
    try {
        files = await fsp.readdir(paths.chats());
    } catch {
        return [];
    }

    const chats = [];
    for (const file of files) {
        if (!file.endsWith('.json')) continue;
        const chat = await readJson(path.join(paths.chats(), file), null);
        if (!chat || !chat.chatId) continue;
        // Sidebar only needs the headline fields — don't ship every message.
        chats.push({
            chatId: chat.chatId,
            mode: chat.mode || 'general',
            title: chat.title || 'Untitled chat',
            titleLocked: Boolean(chat.titleLocked),
            createdAt: chat.createdAt || null,
            updatedAt: chat.updatedAt || chat.createdAt || null,
            linkedScanId: chat.linkedScanId || null,
            messageCount: Array.isArray(chat.messages) ? chat.messages.length : 0,
            preview: firstUserLine(chat)
        });
    }

    // Newest first (CLAUDE.md §2).
    chats.sort((a, b) => String(b.createdAt || '').localeCompare(String(a.createdAt || '')));
    return chats;
}

function firstUserLine(chat) {
    const msg = (chat.messages || []).find(m => m.role === 'user');
    if (!msg || typeof msg.content !== 'string') return '';
    return msg.content.slice(0, 90);
}

async function readChat(chatId) {
    assertSafeId(chatId, 'chatId');
    return readJson(paths.chat(chatId), null);
}

async function writeChat(chat) {
    assertSafeId(chat?.chatId, 'chatId');
    chat.updatedAt = new Date().toISOString();
    return writeJson(paths.chat(chat.chatId), chat);
}

async function deleteChat(chatId) {
    assertSafeId(chatId, 'chatId');
    await fsp.rm(paths.chat(chatId), { force: true });
    return { ok: true };
}

/* ===== WARDROBE ===== */
async function readWardrobe() {
    const stored = await readJson(paths.wardrobe(), null);
    return { items: Array.isArray(stored?.items) ? stored.items : [] };
}

async function writeWardrobe(wardrobe) {
    return writeJson(paths.wardrobe(), {
        items: Array.isArray(wardrobe?.items) ? wardrobe.items : []
    });
}

/* ===== DELETE ALL (CLAUDE.md §8) ===== */
async function deleteAllData() {
    await fsp.rm(paths.faces(), { recursive: true, force: true });
    await fsp.rm(paths.chats(), { recursive: true, force: true });
    await fsp.rm(paths.aiCache(), { recursive: true, force: true });
    await fsp.rm(paths.wardrobe(), { force: true });
    await fsp.rm(paths.profile(), { force: true });
    await ensureDirs();
    return { ok: true, location: root() };
}

module.exports = {
    paths,
    ensureDirs,
    defaultProfile,
    readProfile,
    writeProfile,
    saveFaceImages,
    readFaceImages,
    deleteFaceImages,
    listChats,
    readChat,
    writeChat,
    deleteChat,
    readWardrobe,
    writeWardrobe,
    deleteAllData,
    readJson,
    writeJson
};
