/* ===== BEAUTIFY - FACE SCAN =====
 * The capture sequence, the white-balance correction, the analysis call and
 * the two questionnaires that follow it (CLAUDE.md §4, §1).
 */

/* ===== CAPTURE SEQUENCE (CLAUDE.md §4) ===== */
const ANGLES = [
    {
        key: 'reference',
        label: 'Reference',
        title: '1. White-balance reference',
        help: 'Hold a plain sheet of white paper flat beside your cheek, facing the camera, '
            + 'lit the same way your face is. Beautify measures the colour cast in your room from '
            + 'that sheet and corrects every other frame with it. This is the step that makes the '
            + 'undertone reading trustworthy.',
        guide: null
    },
    {
        key: 'front',
        label: 'Front',
        title: '2. Front',
        help: 'Face the camera straight on with a neutral expression. Fill the oval. This frame '
            + 'gives your skin tone, your undertone and your facial proportions.',
        guide: 'front'
    },
    {
        key: 'left',
        label: 'Left',
        title: '3. Left profile',
        help: 'Turn your head 45° to your right, so the camera sees the left side of your face. '
            + 'Keep your chin level.',
        guide: 'profile-left'
    },
    {
        key: 'right',
        label: 'Right',
        title: '4. Right profile',
        help: 'Now the mirror image — turn 45° the other way. Cheekbone projection and jaw angle '
            + 'are invisible straight on, which is why face shape needs these two frames to be a '
            + 'measurement rather than a guess.',
        guide: 'profile-right'
    }
];

const STEPS = ['consent', 'lighting', 'capture', 'analyzing', 'undertone', 'skintype', 'results'];

/* ===== STATE ===== */
const state = {
    step: 'consent',
    profile: null,
    savePreference: null,
    angleIndex: 0,
    frames: {},            // angle key -> HTMLCanvasElement (raw, unmirrored)
    thumbs: {},            // angle key -> data URL for the review grid
    whiteBalance: null,
    analysis: null,
    pendingImages: null,   // corrected data URLs, kept only under log_and_images
    undertoneAnswers: {},
    skinAnswers: {},
    scanId: null,
    mirrored: true
};

let camera = null;

/* ===== DOM ===== */
const el = {
    steps: {},
    video: document.getElementById('camera-video'),
    stage: document.getElementById('camera-stage'),
    guide: document.getElementById('camera-guide'),
    guideOval: document.getElementById('guide-oval'),
    guideCaption: document.getElementById('guide-caption'),
    captureBtn: document.getElementById('capture-btn'),
    mirrorToggle: document.getElementById('mirror-toggle'),
    stepper: document.getElementById('capture-stepper'),
    angleTitle: document.getElementById('angle-title'),
    angleHelp: document.getElementById('angle-help'),
    frameGrid: document.getElementById('frame-grid'),
    frameHint: document.getElementById('frame-hint'),
    analyzeBtn: document.getElementById('analyze-btn'),
    analyzeError: document.getElementById('analyze-error'),
    undertoneReason: document.getElementById('undertone-reason'),
    undertoneQuestions: document.getElementById('undertone-questions'),
    skintypeQuestions: document.getElementById('skintype-questions'),
    resultsBody: document.getElementById('results-body'),
    resultsMeta: document.getElementById('results-meta')
};

STEPS.forEach(name => { el.steps[name] = document.getElementById(`step-${name}`); });

/* ===== STEP NAVIGATION ===== */
function goto(step) {
    state.step = step;
    STEPS.forEach(name => {
        if (el.steps[name]) el.steps[name].hidden = name !== step;
    });

    // The camera only runs while it is actually needed.
    if (step !== 'capture' && camera?.isRunning()) camera.stop();

    window.scrollTo({ top: 0, behavior: 'smooth' });
}

/* ===== STEP 1: CONSENT ===== */
function initConsent() {
    const row = document.getElementById('save-preference-row');
    const continueBtn = document.getElementById('consent-continue');

    row.addEventListener('click', (event) => {
        const button = event.target.closest('[data-save-pref]');
        if (!button) return;

        state.savePreference = button.dataset.savePref;
        row.querySelectorAll('.answer').forEach(b => b.classList.toggle('selected', b === button));
        continueBtn.disabled = false;
    });

    continueBtn.addEventListener('click', async () => {
        state.profile.savePreference = state.savePreference;
        await BFY.store.writeProfile(state.profile);
        goto('lighting');
    });

    // Pre-select whatever they chose last time.
    const existing = state.profile?.savePreference;
    if (existing) {
        const button = row.querySelector(`[data-save-pref="${existing}"]`);
        if (button) {
            button.classList.add('selected');
            state.savePreference = existing;
            continueBtn.disabled = false;
        }
    }
}

/* ===== STEP 2: LIGHTING ===== */
function initLighting() {
    document.getElementById('lighting-back').addEventListener('click', () => goto('consent'));
    document.getElementById('lighting-continue').addEventListener('click', async () => {
        goto('capture');
        await startCamera();
    });
}

/* ===== STEP 3: CAPTURE ===== */
async function startCamera() {
    el.stage.querySelectorAll('.camera-message').forEach(node => node.remove());
    el.video.hidden = false;
    el.captureBtn.disabled = true;

    try {
        await camera.start();
        el.captureBtn.disabled = false;
        renderCaptureStep();
    } catch (err) {
        showCameraError(err);
    }
}

function showCameraError(err) {
    const { title, body } = BeautifyCamera.cameraErrorText(err);
    el.video.hidden = true;
    el.guide.hidden = true;
    el.guideCaption.textContent = '';
    el.captureBtn.disabled = true;

    el.stage.querySelectorAll('.camera-message').forEach(node => node.remove());

    const node = document.createElement('div');
    node.className = 'camera-message';
    node.innerHTML = `<strong>${BFY.escapeHtml(title)}</strong>${BFY.escapeHtml(body)}
        <div style="margin-top:18px"><button class="btn btn-primary btn-sm" id="camera-retry">Try again</button></div>`;
    el.stage.appendChild(node);

    document.getElementById('camera-retry').addEventListener('click', startCamera);
}

function currentAngle() {
    return ANGLES[state.angleIndex];
}

function renderCaptureStep() {
    const angle = currentAngle();
    const allDone = ANGLES.every(a => state.frames[a.key]);

    el.stepper.innerHTML = ANGLES.map((a, index) => {
        const done = Boolean(state.frames[a.key]);
        const active = index === state.angleIndex;
        const cls = active ? 'active' : (done ? 'done' : '');
        return `<div class="step-pip ${cls}">${done && !active ? '✓' : index + 1} ${BFY.escapeHtml(a.label)}</div>`;
    }).join('');

    el.angleTitle.textContent = angle.title;
    el.angleHelp.textContent = angle.help;

    el.guide.hidden = !angle.guide;
    if (angle.guide) {
        el.guideOval.className = `guide-oval ${angle.guide === 'front' ? '' : angle.guide}`;
    }
    el.guideCaption.textContent = angle.guide ? '' : 'Hold the white paper beside your cheek';

    el.captureBtn.textContent = state.frames[angle.key] ? '📸 Retake this frame' : '📸 Capture';

    renderFrameGrid();

    el.analyzeBtn.disabled = !allDone;
    el.frameHint.textContent = allDone
        ? 'Happy with all four? Retake any of them above, or run the analysis.'
        : `${ANGLES.filter(a => state.frames[a.key]).length} of 4 captured.`;
}

function renderFrameGrid() {
    el.frameGrid.innerHTML = ANGLES.map(angle => {
        const thumb = state.thumbs[angle.key];
        return `
        <div class="frame-slot ${thumb ? 'filled' : ''}">
            ${thumb
                ? `<img src="${thumb}" alt="${BFY.escapeHtml(angle.label)} frame">`
                : '<div class="frame-empty">＋</div>'}
            <div class="frame-label">${BFY.escapeHtml(angle.label)}</div>
            ${thumb ? `<button data-retake="${angle.key}">Retake</button>` : ''}
        </div>`;
    }).join('');
}

function captureCurrent() {
    let canvas;
    try {
        canvas = camera.capture();
    } catch (err) {
        showCameraError(err);
        return;
    }

    const angle = currentAngle();
    state.frames[angle.key] = canvas;
    state.thumbs[angle.key] = BeautifyCamera.toDataUrl(canvas, 320, 0.7);

    // Move to the first angle still missing; stay put once everything is shot.
    const nextMissing = ANGLES.findIndex(a => !state.frames[a.key]);
    if (nextMissing !== -1) state.angleIndex = nextMissing;

    renderCaptureStep();
    BFY.toast(`${angle.label} frame captured.`, 'success');
}

function initCapture() {
    camera = BeautifyCamera.createCamera(el.video);

    el.captureBtn.addEventListener('click', captureCurrent);

    el.mirrorToggle.addEventListener('change', async () => {
        state.mirrored = el.mirrorToggle.checked;
        el.video.classList.toggle('mirrored', state.mirrored);

        state.profile.preferences.mirrorPreview = state.mirrored;
        try { await BFY.store.writeProfile(state.profile); } catch { /* cosmetic only */ }
    });

    el.frameGrid.addEventListener('click', (event) => {
        const button = event.target.closest('[data-retake]');
        if (!button) return;
        state.angleIndex = ANGLES.findIndex(a => a.key === button.dataset.retake);
        renderCaptureStep();
    });

    document.getElementById('capture-back').addEventListener('click', () => goto('lighting'));
    el.analyzeBtn.addEventListener('click', runAnalysis);
}

/* ===== STEP 4: ANALYSIS ===== */
async function runAnalysis() {
    goto('analyzing');
    el.analyzeError.innerHTML = '';

    try {
        // 1. Measure the room's colour cast from the white paper.
        const wb = BeautifyCamera.computeWhiteBalance(state.frames.reference);
        state.whiteBalance = wb;

        // 2. Correct the three face frames with it, then encode.
        const corrected = {};
        for (const key of ['front', 'left', 'right']) {
            const canvas = wb.ok
                ? BeautifyCamera.applyWhiteBalance(state.frames[key], wb.gains)
                : state.frames[key];
            corrected[key] = BeautifyCamera.toDataUrl(canvas, 1280, 0.9);
        }
        corrected.reference = BeautifyCamera.toDataUrl(state.frames.reference, 900, 0.85);

        // 3. One request out. Nothing else leaves this machine (CLAUDE.md §8).
        const { analysis } = await BFY.ai.analyzeFace({
            frontB64: corrected.front,
            leftB64: corrected.left,
            rightB64: corrected.right,
            refB64: corrected.reference
        });

        state.analysis = analysis;
        state.scanId = BFY.newScanId();

        // 4. Honour the privacy choice immediately, not at save time.
        if (state.savePreference === 'log_and_images') {
            state.pendingImages = corrected;
        } else {
            state.pendingImages = null;
            state.frames = {};
            state.thumbs = {};
        }

        // The white-paper frame told us the room was badly cast — say so.
        if (wb.ok && wb.cast > 1.25 && analysis.undertoneConfidence === 'high') {
            analysis.undertoneConfidence = 'medium';
            analysis.lightingIssue = analysis.lightingIssue
                || 'Your reference frame showed a strong colour cast, so undertone was double-checked.';
        }

        // Low or medium confidence means the confirmation questions run before
        // undertone is written to the profile (CLAUDE.md §5).
        if (analysis.undertoneConfidence === 'high') {
            goto('skintype');
        } else {
            renderUndertoneStep();
            goto('undertone');
        }

    } catch (err) {
        el.analyzeError.innerHTML = BFY.errorPanel(err, 'Back to my frames');
        const retry = el.analyzeError.querySelector('[data-bfy-retry]');
        if (retry) {
            retry.addEventListener('click', async () => {
                goto('capture');
                if (!camera.isRunning()) await startCamera();
                else renderCaptureStep();
            });
        }
    }
}

/* ===== STEP 5: UNDERTONE CONFIRMATION ===== */
function renderUndertoneStep() {
    const analysis = state.analysis;
    const confidence = analysis.undertoneConfidence;

    el.undertoneReason.innerHTML =
        `The scan read your undertone as <strong>${BFY.escapeHtml(analysis.undertone)}</strong> with `
        + `<span class="confidence confidence-${confidence}">${confidence} confidence</span>. `
        + (analysis.lightingIssue
            ? `${BFY.escapeHtml(analysis.lightingIssue)} `
            : '')
        + 'These are the questions a makeup artist would ask. They cost nothing and they settle it.';

    el.undertoneQuestions.innerHTML = window.UNDERTONE_QUESTIONS.map(q => `
        <div class="question" data-question="${q.id}">
            <div class="question-text">${BFY.escapeHtml(q.question)}</div>
            <div class="answer-row">
                ${q.options.map((opt, i) => `
                    <button class="answer" data-question="${q.id}" data-index="${i}">
                        ${BFY.escapeHtml(opt.label)}
                    </button>`).join('')}
            </div>
        </div>`).join('');
}

function initUndertone() {
    el.undertoneQuestions.addEventListener('click', (event) => {
        const button = event.target.closest('.answer');
        if (!button) return;

        const questionId = button.dataset.question;
        const question = window.UNDERTONE_QUESTIONS.find(q => q.id === questionId);
        const option = question.options[Number(button.dataset.index)];

        state.undertoneAnswers[questionId] = option.value;

        button.closest('.answer-row').querySelectorAll('.answer')
            .forEach(b => b.classList.toggle('selected', b === button));
    });

    document.getElementById('undertone-continue').addEventListener('click', () => {
        applyUndertoneAnswers();
        goto('skintype');
    });

    document.getElementById('undertone-skip').addEventListener('click', () => goto('skintype'));
}

function applyUndertoneAnswers() {
    const answered = Object.values(state.undertoneAnswers).filter(v => v !== null && v !== undefined);
    if (!answered.length) return;

    const { undertone } = window.scoreUndertone(state.undertoneAnswers);
    if (!undertone) return;

    const analysis = state.analysis;

    if (undertone !== analysis.undertone) {
        // Keep the original alongside the correction — the profile shows both
        // what the scan guessed and what the questions settled (CLAUDE.md §2).
        analysis.userEdits.push({
            field: 'undertone',
            originalValue: analysis.undertone,
            newValue: undertone,
            source: 'confirmation_questions',
            editedAt: new Date().toISOString()
        });
        analysis.undertone = undertone;
    }

    analysis.undertoneConfidence = 'high';
    analysis.undertoneConfirmedBy = Object.keys(state.undertoneAnswers).join(', ');
}

/* ===== STEP 6: SKIN TYPE ===== */
function renderSkinTypeStep() {
    el.skintypeQuestions.innerHTML = window.SKIN_TYPE_QUESTIONS.map(q => `
        <div class="question" data-question="${q.id}">
            <div class="question-text">${BFY.escapeHtml(q.question)}</div>
            <div class="answer-row">
                ${q.options.map((opt, i) => `
                    <button class="answer" data-question="${q.id}" data-index="${i}">
                        ${BFY.escapeHtml(opt.label)}
                    </button>`).join('')}
            </div>
        </div>`).join('');
}

function initSkinType() {
    el.skintypeQuestions.addEventListener('click', (event) => {
        const button = event.target.closest('.answer');
        if (!button) return;

        const questionId = button.dataset.question;
        const question = window.SKIN_TYPE_QUESTIONS.find(q => q.id === questionId);
        state.skinAnswers[questionId] = question.options[Number(button.dataset.index)].value;

        button.closest('.answer-row').querySelectorAll('.answer')
            .forEach(b => b.classList.toggle('selected', b === button));
    });

    const continueBtn = document.getElementById('skintype-continue');
    const skipBtn = document.getElementById('skintype-skip');

    continueBtn.addEventListener('click', () => saveEverything(true, continueBtn));
    skipBtn.addEventListener('click', () => saveEverything(false, skipBtn));
}

/* ===== SAVE ===== */
async function saveEverything(useAnswers, button) {
    const originalLabel = button.textContent;
    button.disabled = true;
    button.innerHTML = '<span class="bfy-spinner"></span> Saving…';

    try {
        if (useAnswers) {
            const { skinType, sensitive } = window.scoreSkinType(state.skinAnswers);
            if (skinType) {
                state.profile.skinType = skinType;
                state.profile.sensitive = sensitive;
            }
        }

        const scan = {
            scanId: state.scanId,
            timestamp: new Date().toISOString(),
            hasImages: state.savePreference === 'log_and_images',
            whiteBalance: state.whiteBalance?.ok
                ? { gains: state.whiteBalance.gains.map(g => Number(g.toFixed(3))), cast: state.whiteBalance.cast }
                : null,
            analysis: state.analysis
        };

        // Write the questionnaire answers first so saveScan (which re-reads the
        // profile in main) sees them.
        await BFY.store.writeProfile(state.profile);

        const { profile } = await BFY.store.saveScan({
            scan,
            images: state.pendingImages,
            makeActive: true
        });

        state.profile = profile;
        state.pendingImages = null;

        renderResults();
        goto('results');

    } catch (err) {
        BFY.toast(BFY.errorMessage(err), 'error');
        button.disabled = false;
        button.textContent = originalLabel;
    }
}

/* ===== STEP 7: RESULTS ===== */
function renderResults() {
    const analysis = state.analysis;
    const scan = (state.profile.scans || []).find(s => s.scanId === state.scanId);

    el.resultsMeta.innerHTML =
        `Scanned ${BFY.escapeHtml(BFY.formatDateTime(scan?.timestamp))}. `
        + (scan?.hasImages
            ? 'Your photos are stored in Beautify\'s local data folder.'
            : 'Your photos were discarded the moment the analysis returned — only the log was kept.');

    const editedUndertone = analysis.userEdits.some(e => e.field === 'undertone');

    el.resultsBody.innerHTML = `
        <div class="panel">
            <h2>What the scan read</h2>
            <p class="panel-sub">Every value here is editable later from your profile — the app keeps
                what it guessed alongside anything you correct.</p>

            <div class="readout-grid">
                <div class="readout">
                    <div class="readout-label">Skin tone</div>
                    <div class="readout-value">
                        <span class="tone-chip" style="background:${BFY.escapeHtml(analysis.monkToneHex)}"></span>
                        Monk ${analysis.monkToneLevel}
                    </div>
                    <div class="mst-strip">
                        ${window.MST.map(m => `<div class="mst-swatch ${m.level === analysis.monkToneLevel ? 'active' : ''}"
                             style="background:${m.hex}" title="Monk ${m.level}"></div>`).join('')}
                    </div>
                    <div class="readout-note">Monk Skin Tone Scale, 1 lightest to 10 deepest.</div>
                </div>

                <div class="readout">
                    <div class="readout-label">Undertone</div>
                    <div class="readout-value">
                        ${BFY.escapeHtml(analysis.undertone)}
                        ${editedUndertone ? '<span class="edited-flag">confirmed</span>' : ''}
                    </div>
                    <div class="readout-note">
                        <span class="confidence confidence-${analysis.undertoneConfidence}">${analysis.undertoneConfidence} confidence</span><br>
                        ${BFY.escapeHtml(window.UNDERTONES[analysis.undertone] || '')}
                    </div>
                </div>

                <div class="readout">
                    <div class="readout-label">Face shape</div>
                    <div class="readout-value">${BFY.escapeHtml(analysis.faceShape)}</div>
                    <div class="readout-note">Read from the two profile frames — cheekbone projection
                        and jaw angle are invisible straight on.</div>
                </div>

                <div class="readout">
                    <div class="readout-label">Skin type</div>
                    <div class="readout-value">
                        ${BFY.escapeHtml(state.profile.skinType || 'not set')}
                        ${state.profile.sensitive ? '<span class="edited-flag">sensitive</span>' : ''}
                    </div>
                    <div class="readout-note">From your questionnaire — a camera cannot read this.</div>
                </div>
            </div>

            ${analysis.observations.length ? `
                <div class="divider"></div>
                <h3>Also visible in your frames</h3>
                <ul class="observation-list">
                    ${analysis.observations.map(o => `<li>${BFY.escapeHtml(o)}</li>`).join('')}
                </ul>` : ''}

            ${state.whiteBalance?.ok ? `
                <div class="divider"></div>
                <h3>White balance</h3>
                <p class="field-hint">
                    Measured from your reference frame and applied to all three face frames before
                    analysis. Correction gains R/G/B:
                    ${state.whiteBalance.gains.map(g => g.toFixed(2)).join(' / ')}
                    ${state.whiteBalance.cast > 1.15
                        ? ' — your room had a noticeable colour cast, which is exactly what this step exists to remove.'
                        : ' — your lighting was close to neutral already.'}
                </p>` : ''}
        </div>`;
}

/* ===== BOOT ===== */
(async function init() {
    await BFY.boot();

    try {
        state.profile = await BFY.store.readProfile();
    } catch (err) {
        document.querySelector('.page').innerHTML = BFY.errorPanel(err);
        return;
    }

    state.mirrored = state.profile.preferences.mirrorPreview !== false;
    el.mirrorToggle.checked = state.mirrored;
    el.video.classList.toggle('mirrored', state.mirrored);

    initConsent();
    initLighting();
    initCapture();
    initUndertone();
    initSkinType();
    renderSkinTypeStep();

    goto('consent');
})();

window.addEventListener('beforeunload', () => camera?.stop());
