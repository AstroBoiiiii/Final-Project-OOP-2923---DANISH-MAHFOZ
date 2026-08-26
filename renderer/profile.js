/* ===== BEAUTIFY - PROFILE =====
 * The verified-scan badge, log editing that keeps the original alongside the
 * correction, and the privacy controls (CLAUDE.md §2, §8).
 */

const state = {
    profile: null,
    info: null,
    trends: [],
    saveTimer: null
};

const FINISHES = ['matte', 'satin', 'dewy', 'glossy', 'natural'];
const COVERAGES = ['sheer', 'light', 'medium', 'full'];

/* ===== SAVE =====
 * Field edits autosave, debounced, so nothing is lost to a mis-click and the
 * user never hunts for a Save button.
 */
function queueSave(message) {
    clearTimeout(state.saveTimer);
    state.saveTimer = setTimeout(async () => {
        try {
            state.profile = await BFY.store.writeProfile(state.profile);
            if (message) BFY.toast(message, 'success');
        } catch (err) {
            BFY.toast(BFY.errorMessage(err), 'error');
        }
    }, 400);
}

/* ===== SCAN READOUT + LOG EDITING ===== */
function renderScanPanel() {
    const panel = document.getElementById('scan-panel');
    const scan = BFY.activeScan(state.profile);
    const badge = document.getElementById('scan-badge');

    if (!scan) {
        badge.innerHTML = '<span class="unverified-badge">No scan yet</span>';
        panel.innerHTML = `
            <div class="empty-state">
                <div class="empty-icon">📷</div>
                <h3>No face scan on file</h3>
                <p>Without a scan the assistant answers generally — it can describe what to look for,
                   but it can't name your shade. A scan takes about two minutes.</p>
                <a class="btn btn-primary" href="scan.html">Run a face scan</a>
            </div>`;
        return;
    }

    const analysis = scan.analysis;
    badge.innerHTML = '<span class="verified-badge">✓ Verified scan</span>';

    const editedFields = new Set((analysis.userEdits || []).map(e => e.field));
    const flag = (field) => (editedFields.has(field) ? '<span class="edited-flag">edited</span>' : '');

    panel.innerHTML = `
        <h2>Your current scan</h2>
        <p class="panel-sub">
            Scanned ${BFY.escapeHtml(BFY.formatDateTime(scan.timestamp))}.
            ${scan.hasImages ? 'Photos kept locally.' : 'Photos were discarded after analysis — log only.'}
        </p>

        <div class="readout-grid">
            <div class="readout">
                <div class="readout-label">Skin tone ${flag('monkToneLevel')}</div>
                <div class="readout-value">
                    <span class="tone-chip" style="background:${BFY.escapeHtml(analysis.monkToneHex)}"></span>
                    Monk ${analysis.monkToneLevel}
                </div>
                <div class="mst-strip" id="mst-picker">
                    ${window.MST.map(m => `
                        <div class="mst-swatch ${m.level === analysis.monkToneLevel ? 'active' : ''}"
                             style="background:${m.hex};cursor:pointer"
                             data-level="${m.level}" title="Set to Monk ${m.level}"></div>`).join('')}
                </div>
                <div class="readout-note">Click a swatch to correct it.</div>
            </div>

            <div class="readout">
                <div class="readout-label">Undertone ${flag('undertone')}</div>
                <div class="readout-value">${BFY.escapeHtml(analysis.undertone)}</div>
                <div class="chip-row" style="margin-top:10px">
                    ${Object.keys(window.UNDERTONES).map(u => `
                        <button class="chip ${u === analysis.undertone ? 'selected' : ''}"
                                data-undertone="${u}">${u}</button>`).join('')}
                </div>
                <div class="readout-note">
                    <span class="confidence confidence-${analysis.undertoneConfidence}">${analysis.undertoneConfidence} confidence</span>
                    ${analysis.undertoneConfirmedBy
                        ? `<br>Confirmed by: ${BFY.escapeHtml(analysis.undertoneConfirmedBy)}` : ''}
                </div>
            </div>

            <div class="readout">
                <div class="readout-label">Face shape ${flag('faceShape')}</div>
                <div class="readout-value">${BFY.escapeHtml(analysis.faceShape)}</div>
                <div class="chip-row" style="margin-top:10px">
                    ${window.FACE_SHAPES.map(s => `
                        <button class="chip ${s === analysis.faceShape ? 'selected' : ''}"
                                data-face-shape="${s}">${s}</button>`).join('')}
                </div>
            </div>

            <div class="readout">
                <div class="readout-label">Lighting at scan time</div>
                <div class="readout-value">${BFY.escapeHtml(analysis.lightingQuality || 'unknown')}</div>
                <div class="readout-note">
                    ${analysis.lightingIssue
                        ? BFY.escapeHtml(analysis.lightingIssue)
                        : 'No issues flagged.'}
                    ${scan.whiteBalance
                        ? `<br>White-balance gains ${scan.whiteBalance.gains.map(g => g.toFixed(2)).join(' / ')}.`
                        : ''}
                </div>
            </div>
        </div>

        ${analysis.observations?.length ? `
            <div class="divider"></div>
            <h3>Observed in your frames</h3>
            <ul class="observation-list">
                ${analysis.observations.map(o => `<li>${BFY.escapeHtml(o)}</li>`).join('')}
            </ul>` : ''}

        ${renderEditLog(analysis)}

        <div class="divider"></div>
        <div class="btn-row">
            <a class="btn btn-primary" href="scan.html">Run a new scan</a>
            <a class="btn btn-ghost" href="chat.html">Ask the assistant</a>
        </div>`;
}

function renderEditLog(analysis) {
    const edits = analysis.userEdits || [];
    if (!edits.length) return '';

    return `
        <div class="divider"></div>
        <h3>What you corrected</h3>
        <p class="field-hint" style="margin-bottom:10px">
            The original reading is kept alongside your correction. The assistant uses your value.
        </p>
        <ul class="observation-list">
            ${edits.map(e => `
                <li><strong>${BFY.escapeHtml(e.field)}</strong>:
                    ${BFY.escapeHtml(String(e.originalValue))} → ${BFY.escapeHtml(String(e.newValue))}
                    <span style="color:#aaa">· ${BFY.escapeHtml(BFY.formatDateTime(e.editedAt))}
                    ${e.source ? `· ${BFY.escapeHtml(e.source)}` : ''}</span>
                </li>`).join('')}
        </ul>`;
}

/**
 * Record an edit without losing the original. If the same field is corrected
 * twice, the first original is the one worth keeping.
 */
function recordEdit(analysis, field, newValue, source = 'manual') {
    const current = analysis[field];
    if (current === newValue) return false;

    const existing = (analysis.userEdits || []).find(e => e.field === field);

    if (existing) {
        existing.newValue = newValue;
        existing.editedAt = new Date().toISOString();
        existing.source = source;
    } else {
        analysis.userEdits = analysis.userEdits || [];
        analysis.userEdits.push({
            field,
            originalValue: current,
            newValue,
            source,
            editedAt: new Date().toISOString()
        });
    }

    analysis[field] = newValue;
    return true;
}

// Delegated once at boot: renderScanPanel replaces the panel's contents on every
// edit, so binding inside the render would stack listeners.
function wireScanEditing() {
    const panel = document.getElementById('scan-panel');

    panel.addEventListener('click', (event) => {
        const analysis = BFY.activeScan(state.profile)?.analysis;
        if (!analysis) return;

        const swatch = event.target.closest('[data-level]');
        if (swatch) {
            const level = Number(swatch.dataset.level);
            recordEdit(analysis, 'monkToneLevel', level);
            analysis.monkToneHex = window.MST_HEX(level);
            queueSave('Skin tone updated.');
            renderScanPanel();
            return;
        }

        const undertone = event.target.closest('[data-undertone]');
        if (undertone) {
            recordEdit(analysis, 'undertone', undertone.dataset.undertone);
            analysis.undertoneConfirmedBy = 'manual';
            analysis.undertoneConfidence = 'high';
            queueSave('Undertone updated.');
            renderScanPanel();
            return;
        }

        const shape = event.target.closest('[data-face-shape]');
        if (shape) {
            recordEdit(analysis, 'faceShape', shape.dataset.faceShape);
            queueSave('Face shape updated.');
            renderScanPanel();
        }
    });
}

/* ===== ABOUT YOU ===== */
function renderAbout() {
    const name = document.getElementById('profile-name');
    const age = document.getElementById('profile-age');
    const gender = document.getElementById('profile-gender');

    name.value = state.profile.name || '';
    age.value = state.profile.age ?? '';
    gender.value = state.profile.gender || '';

    name.addEventListener('input', () => { state.profile.name = name.value.trim(); queueSave(); });
    age.addEventListener('input', () => {
        const parsed = parseInt(age.value, 10);
        state.profile.age = Number.isFinite(parsed) ? parsed : null;
        queueSave();
    });
    gender.addEventListener('input', () => { state.profile.gender = gender.value.trim(); queueSave(); });
}

/* ===== SKIN TYPE ===== */
function renderSkinType() {
    const host = document.getElementById('skin-type-chips');

    host.innerHTML = Object.entries(window.SKIN_TYPES).map(([type, desc]) => `
        <button class="chip ${state.profile.skinType === type ? 'selected' : ''}"
                data-skin-type="${type}" title="${BFY.escapeHtml(desc)}">${type}</button>`).join('')
        + `<a class="chip" href="scan.html" style="text-decoration:none">Retake the questionnaire</a>`;

    host.onclick = (event) => {
        const chip = event.target.closest('[data-skin-type]');
        if (!chip) return;
        state.profile.skinType = chip.dataset.skinType;
        queueSave('Skin type updated.');
        renderSkinType();
    };

    const sensitive = document.getElementById('sensitive-toggle');
    sensitive.checked = Boolean(state.profile.sensitive);
    sensitive.onchange = () => {
        state.profile.sensitive = sensitive.checked;
        queueSave('Saved.');
    };
}

/* ===== PREFERENCES ===== */
function renderPreferences() {
    const prefs = state.profile.preferences;

    renderMultiChips('finish-chips', FINISHES, prefs.finish, (values) => {
        prefs.finish = values;
        queueSave('Preferences saved.');
    });

    renderSingleChips('coverage-chips', COVERAGES, prefs.coverage, (value) => {
        prefs.coverage = value;
        queueSave('Preferences saved.');
    });

    const styleTerms = state.trends.map(t => t.term);
    renderMultiChips('style-chips', styleTerms, prefs.styles, (values) => {
        prefs.styles = values;
        queueSave('Preferences saved.');
    }, (term) => (state.trends.find(t => t.term === term) || {}).desc);

    const avoid = document.getElementById('avoid-input');
    avoid.value = (prefs.avoid || []).join(', ');
    avoid.addEventListener('input', () => {
        prefs.avoid = avoid.value.split(',').map(s => s.trim()).filter(Boolean);
        queueSave();
    });

    const budget = document.getElementById('budget-input');
    budget.value = prefs.budgetPerItem ?? 50;
    budget.addEventListener('input', () => {
        const parsed = parseFloat(budget.value);
        prefs.budgetPerItem = Number.isFinite(parsed) ? parsed : 50;
        queueSave();
    });
}

function renderMultiChips(hostId, options, selected, onChange, titleFor) {
    const host = document.getElementById(hostId);
    const current = new Set(selected || []);

    host.innerHTML = options.map(option => `
        <button class="chip ${current.has(option) ? 'selected' : ''}" data-value="${BFY.escapeHtml(option)}"
                ${titleFor ? `title="${BFY.escapeHtml(titleFor(option) || '')}"` : ''}>
            ${BFY.escapeHtml(option)}
        </button>`).join('');

    host.onclick = (event) => {
        const chip = event.target.closest('[data-value]');
        if (!chip) return;

        const value = chip.dataset.value;
        if (current.has(value)) current.delete(value); else current.add(value);

        chip.classList.toggle('selected');
        onChange([...current]);
    };
}

function renderSingleChips(hostId, options, selected, onChange) {
    const host = document.getElementById(hostId);

    host.innerHTML = options.map(option => `
        <button class="chip ${option === selected ? 'selected' : ''}"
                data-value="${BFY.escapeHtml(option)}">${BFY.escapeHtml(option)}</button>`).join('');

    host.onclick = (event) => {
        const chip = event.target.closest('[data-value]');
        if (!chip) return;
        host.querySelectorAll('.chip').forEach(c => c.classList.toggle('selected', c === chip));
        onChange(chip.dataset.value);
    };
}

/* ===== SCAN HISTORY ===== */
function renderScanHistory() {
    const host = document.getElementById('scan-history');
    const scans = state.profile.scans || [];

    if (!scans.length) {
        host.innerHTML = '<p class="field-hint">No scans yet.</p>';
        return;
    }

    host.innerHTML = scans.map(scan => {
        const active = scan.scanId === state.profile.activeScanId;
        const a = scan.analysis || {};

        return `
        <div class="readout" style="margin-bottom:12px;${active ? '' : 'border-color:#f0f0f0'}">
            <div style="display:flex;justify-content:space-between;gap:14px;flex-wrap:wrap;align-items:center">
                <div>
                    <div class="readout-value" style="font-size:15px">
                        <span class="tone-chip" style="width:20px;height:20px;background:${BFY.escapeHtml(a.monkToneHex || '#ddd')}"></span>
                        Monk ${a.monkToneLevel ?? '—'} · ${BFY.escapeHtml(a.undertone || '—')} · ${BFY.escapeHtml(a.faceShape || '—')}
                    </div>
                    <div class="readout-note">
                        ${BFY.escapeHtml(BFY.formatDateTime(scan.timestamp))}
                        ${scan.hasImages ? '· photos kept' : '· log only'}
                        ${active ? '· <strong style="color:#28a745">in use</strong>' : ''}
                    </div>
                </div>
                <div class="btn-row">
                    ${active ? '' : `<button class="btn btn-ghost btn-sm" data-activate="${BFY.escapeHtml(scan.scanId)}">Use this scan</button>`}
                    ${scan.hasImages ? `<button class="btn btn-sm" data-drop-images="${BFY.escapeHtml(scan.scanId)}">Delete photos</button>` : ''}
                    <button class="btn btn-sm" data-delete-scan="${BFY.escapeHtml(scan.scanId)}">Delete scan</button>
                </div>
            </div>
        </div>`;
    }).join('');

    host.onclick = async (event) => {
        const activate = event.target.closest('[data-activate]');
        if (activate) {
            state.profile.activeScanId = activate.dataset.activate;
            await BFY.store.writeProfile(state.profile);
            BFY.toast('Active scan switched.', 'success');
            renderAll();
            return;
        }

        const dropImages = event.target.closest('[data-drop-images]');
        if (dropImages) {
            const scanId = dropImages.dataset.dropImages;
            if (!window.confirm('Delete the photos for this scan? The results stay.')) return;

            await BFY.store.deleteFaces(scanId);
            const scan = state.profile.scans.find(s => s.scanId === scanId);
            if (scan) scan.hasImages = false;
            await BFY.store.writeProfile(state.profile);
            BFY.toast('Photos deleted.', 'success');
            renderAll();
            return;
        }

        const deleteScan = event.target.closest('[data-delete-scan]');
        if (deleteScan) {
            const scanId = deleteScan.dataset.deleteScan;
            if (!window.confirm('Delete this scan entirely?')) return;

            await BFY.store.deleteFaces(scanId).catch(() => { /* may have none */ });
            state.profile.scans = state.profile.scans.filter(s => s.scanId !== scanId);
            if (state.profile.activeScanId === scanId) {
                state.profile.activeScanId = state.profile.scans[0]?.scanId || null;
            }
            await BFY.store.writeProfile(state.profile);
            BFY.toast('Scan deleted.', 'success');
            renderAll();
        }
    };
}

/* ===== PRIVACY ===== */
function renderPrivacy() {
    const host = document.getElementById('save-pref-chips');
    const options = [
        { value: 'log_only', label: 'Log only' },
        { value: 'log_and_images', label: 'Log and photos' }
    ];

    host.innerHTML = options.map(o => `
        <button class="chip ${state.profile.savePreference === o.value ? 'selected' : ''}"
                data-value="${o.value}">${o.label}</button>`).join('');

    host.onclick = (event) => {
        const chip = event.target.closest('[data-value]');
        if (!chip) return;
        state.profile.savePreference = chip.dataset.value;
        host.querySelectorAll('.chip').forEach(c => c.classList.toggle('selected', c === chip));
        queueSave('Saved. This applies to your next scan.');
    };

    const mirror = document.getElementById('mirror-pref');
    mirror.checked = state.profile.preferences.mirrorPreview !== false;
    mirror.onchange = () => {
        state.profile.preferences.mirrorPreview = mirror.checked;
        queueSave();
    };

    document.getElementById('data-path').textContent = state.info?.userDataPath || 'unknown';
    document.getElementById('open-folder').onclick = () =>
        BFY.app.openDataFolder().catch(err => BFY.toast(BFY.errorMessage(err), 'error'));
}

function wireDangerZone() {
    document.getElementById('delete-all').addEventListener('click', async () => {
        if (!window.confirm('Delete every scan, photo, chat, wardrobe item and your profile? This cannot be undone.')) return;
        if (!window.confirm('Last check — this is permanent. Delete everything?')) return;

        try {
            await BFY.store.deleteAllData();
            localStorage.removeItem('cart');
            BFY.toast('Everything deleted.', 'success');
            setTimeout(() => window.location.reload(), 900);
        } catch (err) {
            BFY.toast(BFY.errorMessage(err), 'error');
        }
    });
}

/* ===== SETUP WARNING ===== */
function renderSetupWarning() {
    const host = document.getElementById('setup-warning');
    if (state.info?.hasApiKey) { host.innerHTML = ''; return; }

    host.innerHTML = `
        <div class="bfy-error" style="margin-bottom:20px">
            <div class="bfy-error-title">🔑 Gemini key not configured</div>
            <p>Browsing, your cart and your wardrobe all work, but the scan, the assistant and
               suitability scoring need a key. Copy <code>.env.example</code> to <code>.env</code>,
               paste your Generative Language API key into <code>GEMINI_API_KEY</code>, and restart
               the app.</p>
        </div>`;
}

/* ===== RENDER ALL ===== */
function renderAll() {
    renderSetupWarning();
    renderScanPanel();
    renderSkinType();
    renderScanHistory();
    renderPrivacy();
}

/* ===== BOOT ===== */
(async function init() {
    await BFY.boot();

    try {
        state.profile = await BFY.store.readProfile();
        state.info = await BFY.app.info();
    } catch (err) {
        document.querySelector('.page').innerHTML = BFY.errorPanel(err);
        return;
    }

    try {
        const response = await fetch('./data/trends.json');
        state.trends = (await response.json()).styles || [];
    } catch {
        state.trends = [];
    }

    wireScanEditing();
    renderAll();
    renderAbout();
    renderPreferences();
    wireDangerZone();
})();
