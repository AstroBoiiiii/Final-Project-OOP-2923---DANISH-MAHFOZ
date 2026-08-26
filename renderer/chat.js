/* ===== BEAUTIFY - AI ASSISTANT =====
 * Grounded in the saved profile, recommends only from the loaded catalogue,
 * and keeps a dated, renameable history (CLAUDE.md §2, §5).
 */

/* ===== STATE ===== */
const state = {
    profile: null,
    products: [],
    productSource: null,
    productIndex: new Map(),
    chats: [],
    chat: null,
    sending: false
};

let makeupCamera = null;

/* ===== DOM ===== */
const el = {
    list: document.getElementById('chat-list'),
    scroll: document.getElementById('chat-scroll'),
    title: document.getElementById('chat-title'),
    subtitle: document.getElementById('chat-subtitle'),
    headActions: document.getElementById('chat-head-actions'),
    suggestions: document.getElementById('chat-suggestions'),
    input: document.getElementById('chat-input'),
    send: document.getElementById('chat-send'),
    productModal: document.getElementById('product-modal'),
    productIframe: document.getElementById('product-iframe'),
    captureModal: document.getElementById('capture-modal'),
    makeupVideo: document.getElementById('makeup-video'),
    makeupStage: document.getElementById('makeup-stage')
};

/* ===== PRODUCT CONTEXT =====
 * The catalogue is ~930 products; sending all of it every turn would blow the
 * context window and buy nothing. Pick a relevant slice per question instead.
 */
const CONTEXT_LIMIT = 60;

const TYPE_HINTS = {
    lipstick: ['lip', 'lipstick', 'lippie', 'matte lip'],
    lip_liner: ['lip liner', 'liner for lips'],
    foundation: ['foundation', 'base', 'bb', 'cc', 'skin tint', 'complexion'],
    concealer: ['concealer', 'under eye'],
    blush: ['blush', 'cheek', 'flush'],
    bronzer: ['bronzer', 'bronze', 'contour', 'tan'],
    eyeshadow: ['eyeshadow', 'shadow', 'palette', 'eye look', 'lid'],
    eyeliner: ['eyeliner', 'liner', 'kohl', 'wing'],
    mascara: ['mascara', 'lash'],
    eyebrow: ['brow', 'eyebrow'],
    nail_polish: ['nail', 'polish', 'manicure']
};

function tokenize(text) {
    return String(text || '').toLowerCase().match(/[a-z']{3,}/g) || [];
}

function selectRelevantProducts(query) {
    const lower = String(query || '').toLowerCase();
    const words = tokenize(query);
    const budget = Number(state.profile?.preferences?.budgetPerItem) || null;

    // Which categories is the question actually about?
    const wantedTypes = Object.entries(TYPE_HINTS)
        .filter(([, hints]) => hints.some(h => lower.includes(h)))
        .map(([type]) => type);

    const scored = state.products.map(product => {
        let score = 0;

        if (wantedTypes.length && wantedTypes.includes(product.product_type)) score += 40;

        const haystack = `${product.name} ${product.brand} ${product.product_type} `
            + `${(product.tag_list || []).join(' ')} ${product.description || ''}`.toLowerCase();

        for (const word of words) {
            if (haystack.includes(word)) score += 3;
        }
        if (product.brand && lower.includes(product.brand.toLowerCase())) score += 25;

        // Nudge toward things they could actually buy.
        const price = parseFloat(product.price);
        if (budget && Number.isFinite(price) && price > 0 && price <= budget) score += 6;
        if (Number.isFinite(price) && price > 0) score += 2;
        if (product.description) score += 1;

        return { product, score };
    });

    scored.sort((a, b) => b.score - a.score);

    // If the question was generic, spread the context across categories rather
    // than handing over sixty lipsticks.
    if (!wantedTypes.length && !words.length) return spreadAcrossTypes(CONTEXT_LIMIT);

    const picked = scored.slice(0, CONTEXT_LIMIT).map(s => s.product);
    return picked.length >= 12 ? picked : spreadAcrossTypes(CONTEXT_LIMIT);
}

function spreadAcrossTypes(limit) {
    const byType = new Map();
    for (const product of state.products) {
        const type = product.product_type || 'other';
        if (!byType.has(type)) byType.set(type, []);
        byType.get(type).push(product);
    }

    const out = [];
    const perType = Math.max(3, Math.ceil(limit / Math.max(1, byType.size)));

    for (const [, items] of byType) {
        items.sort((a, b) => (parseFloat(a.price) || 999) - (parseFloat(b.price) || 999));
        out.push(...items.slice(0, perType));
    }

    return out.slice(0, limit);
}

/* ===== MESSAGE RENDERING ===== */
// Escape first, then re-introduce the small set of formatting we allow.
function formatMessage(text) {
    let html = BFY.escapeHtml(text);

    html = html.replace(/\*\*(.+?)\*\*/g, '<strong>$1</strong>');

    // [[product:1047]] -> a clickable chip, only for products we actually hold.
    html = html.replace(/\[\[product:(\d+)\]\]/g, (match, id) => {
        const product = state.productIndex.get(String(id));
        if (!product) return '';
        return `<button class="product-ref" data-product-id="${BFY.escapeHtml(id)}">`
            + `<img src="${BFY.escapeHtml(BFY.productImage(product, 60))}" alt="">`
            + `${BFY.escapeHtml(product.name.slice(0, 40))}</button>`;
    });

    return html.split(/\n{2,}/).map(block => `<p>${block.replace(/\n/g, '<br>')}</p>`).join('');
}

function messageNode(message) {
    const isUser = message.role === 'user';

    const node = document.createElement('div');
    node.className = `msg ${isUser ? 'user' : 'model'}`;

    const image = message.image
        ? `<img class="msg-image" src="${BFY.escapeHtml(message.image)}" alt="Attached look">`
        : '';

    node.innerHTML = `
        <div class="msg-avatar">${isUser ? '🙂' : '✨'}</div>
        <div>
            <div class="msg-bubble">${image}${formatMessage(message.content)}</div>
            <div class="msg-time">${BFY.escapeHtml(BFY.formatDateTime(message.ts))}${
                message.cached ? '<span class="msg-cached">cached</span>' : ''}</div>
        </div>`;

    return node;
}

function renderMessages() {
    el.scroll.innerHTML = '';

    if (!state.chat) {
        el.scroll.innerHTML = emptyStateHtml();
        wireEmptyState();
        return;
    }

    if (!state.chat.messages.length) {
        el.scroll.innerHTML = emptyStateHtml();
        wireEmptyState();
        renderSuggestions();
        return;
    }

    state.chat.messages.forEach(message => el.scroll.appendChild(messageNode(message)));

    // The no-scan nudge sits after the last reply, once, as an offer — never a
    // wall the user has to get past (CLAUDE.md §5).
    if (!BFY.hasScan(state.profile) && state.chat.messages.some(m => m.role === 'model')) {
        const offer = document.createElement('div');
        offer.className = 'scan-offer';
        offer.innerHTML = `
            <p>I'm answering from general knowledge here. Two minutes of face scan gives me your
               Monk tone, undertone and face shape — after that I can name actual shades instead
               of describing them.</p>
            <a class="btn btn-primary btn-sm" href="scan.html">Start a face scan</a>`;
        el.scroll.appendChild(offer);
    }

    el.scroll.scrollTop = el.scroll.scrollHeight;
}

function emptyStateHtml() {
    const scanned = BFY.hasScan(state.profile);
    const analysis = BFY.activeAnalysis(state.profile);

    return `
        <div class="chat-empty">
            <div style="font-size:38px">✨</div>
            <h3>${state.chat?.mode === 'how_is_my_makeup' ? "Let's look at that face" : 'Ask me anything about your makeup'}</h3>
            <p>${scanned
                ? `I'm working from your saved scan — Monk ${analysis.monkToneLevel}, `
                  + `${BFY.escapeHtml(analysis.undertone)} undertone, `
                  + `${BFY.escapeHtml(state.profile.skinType || 'skin type not set')}. `
                  + 'Recommendations come from the products actually in the catalogue.'
                : 'You haven\'t run a face scan yet, so I\'ll answer generally. Ask away — '
                  + 'a scan just makes the shade advice specific.'}</p>
        </div>`;
}

function wireEmptyState() { /* nothing to wire yet — kept for symmetry with future states */ }

const SUGGESTIONS = [
    'What foundation shade should I look for?',
    'Build me a clean girl look under $60',
    'Which blush suits my undertone?',
    'What lipstick works for everyday wear?'
];

function renderSuggestions() {
    if (!state.chat || state.chat.messages.length || state.chat.mode === 'how_is_my_makeup') {
        el.suggestions.innerHTML = '';
        return;
    }

    el.suggestions.innerHTML = SUGGESTIONS
        .map(s => `<button class="chip" data-suggestion="${BFY.escapeHtml(s)}">${BFY.escapeHtml(s)}</button>`)
        .join('');
}

/* ===== SIDEBAR ===== */
async function refreshChatList() {
    state.chats = await BFY.store.listChats();
    renderChatList();
}

function renderChatList() {
    if (!state.chats.length) {
        el.list.innerHTML = '<div class="empty-state" style="padding:32px 16px">'
            + '<p style="font-size:13px">No chats yet. Start one above.</p></div>';
        return;
    }

    let html = '';
    let lastGroup = null;

    for (const chat of state.chats) {
        const group = BFY.dateGroup(chat.createdAt);
        if (group !== lastGroup) {
            html += `<div class="chat-group-label">${BFY.escapeHtml(group)}</div>`;
            lastGroup = group;
        }

        const active = state.chat?.chatId === chat.chatId;
        html += `
            <div class="chat-item${active ? ' active' : ''}" data-chat-id="${BFY.escapeHtml(chat.chatId)}">
                <div class="chat-item-title">
                    ${chat.mode === 'how_is_my_makeup' ? '💄 ' : ''}${BFY.escapeHtml(chat.title)}
                </div>
                <div class="chat-item-meta">${BFY.escapeHtml(BFY.formatDateTime(chat.createdAt))} · ${chat.messageCount} msg</div>
                <div class="chat-item-actions">
                    ${chat.titleLocked ? '' : `<button data-rename="${BFY.escapeHtml(chat.chatId)}" title="Rename">✎</button>`}
                    <button data-delete="${BFY.escapeHtml(chat.chatId)}" title="Delete">🗑</button>
                </div>
            </div>`;
    }

    el.list.innerHTML = html;
}

/* ===== CHAT LIFECYCLE ===== */
function newChatObject(mode) {
    const now = new Date();
    const isMakeup = mode === 'how_is_my_makeup';

    return {
        chatId: BFY.newChatId(),
        mode: mode || 'general',
        // Makeup reviews always carry a timestamp title and cannot be renamed.
        title: isMakeup ? `How's My Makeup — ${BFY.formatDateTime(now.toISOString())}` : 'New chat',
        titleLocked: isMakeup,
        createdAt: now.toISOString(),
        linkedScanId: state.profile?.activeScanId || null,
        attachedImage: null,
        messages: []
    };
}

function openChat(chat) {
    state.chat = chat;
    renderHeader();
    renderMessages();
    renderSuggestions();
    renderChatList();
    el.input.focus();
}

async function loadChat(chatId) {
    const chat = await BFY.store.readChat(chatId);
    if (!chat) {
        BFY.toast('That chat could not be opened.', 'error');
        return;
    }
    chat.messages = chat.messages || [];
    openChat(chat);
}

function renderHeader() {
    const chat = state.chat;

    if (!chat) {
        el.title.textContent = 'Beautify Assistant';
        el.subtitle.textContent = '';
        el.headActions.innerHTML = '';
        return;
    }

    el.title.textContent = chat.title;

    const bits = [];
    if (chat.mode === 'how_is_my_makeup') bits.push('Makeup review');
    bits.push(chat.linkedScanId ? 'Grounded in your saved scan' : 'No scan linked — general advice');
    el.subtitle.textContent = bits.join(' · ');

    el.headActions.innerHTML = chat.titleLocked
        ? ''
        : '<button class="btn btn-ghost btn-sm" id="rename-current">Rename</button>';

    const rename = document.getElementById('rename-current');
    if (rename) rename.addEventListener('click', () => renameChat(chat.chatId));
}

async function renameChat(chatId) {
    const chat = chatId === state.chat?.chatId ? state.chat : await BFY.store.readChat(chatId);
    if (!chat || chat.titleLocked) return;

    const next = window.prompt('Rename this chat', chat.title);
    if (next === null) return;

    chat.title = next.trim().slice(0, 60) || chat.title;
    await BFY.store.writeChat(chat);

    if (state.chat?.chatId === chatId) renderHeader();
    await refreshChatList();
}

async function deleteChat(chatId) {
    if (!window.confirm('Delete this chat? This cannot be undone.')) return;

    await BFY.store.deleteChat(chatId);
    if (state.chat?.chatId === chatId) {
        state.chat = null;
        renderHeader();
        renderMessages();
    }
    await refreshChatList();
    BFY.toast('Chat deleted.');
}

/* ===== SENDING ===== */
function setSending(sending) {
    state.sending = sending;
    el.send.disabled = sending;
    el.input.disabled = sending;
    el.send.innerHTML = sending ? '<span class="bfy-spinner" style="border-top-color:#fff"></span>' : '➤';
}

function appendMessage(message) {
    state.chat.messages.push(message);
    el.scroll.querySelector('.chat-empty')?.remove();
    el.scroll.querySelector('.scan-offer')?.remove();
    el.scroll.appendChild(messageNode(message));
    el.scroll.scrollTop = el.scroll.scrollHeight;
}

function appendThinking() {
    const node = document.createElement('div');
    node.className = 'msg model';
    node.id = 'thinking';
    node.innerHTML = `<div class="msg-avatar">✨</div>
        <div class="msg-bubble"><span class="bfy-spinner"></span></div>`;
    el.scroll.appendChild(node);
    el.scroll.scrollTop = el.scroll.scrollHeight;
}

async function send(text) {
    const content = String(text ?? el.input.value).trim();
    if (!content || state.sending) return;

    if (!state.chat) openChat(newChatObject('general'));

    el.input.value = '';
    el.input.style.height = 'auto';
    el.suggestions.innerHTML = '';

    appendMessage({ role: 'user', content, ts: new Date().toISOString() });
    setSending(true);
    appendThinking();

    try {
        let reply;
        let cached = false;

        if (state.chat.mode === 'how_is_my_makeup' && state.chat.attachedImage) {
            // Keep the photo in context for every follow-up, not just the first.
            const result = await BFY.ai.reviewMakeup({
                imageB64: state.chat.attachedImage,
                profile: state.profile,
                question: content
            });
            reply = result.review;
            cached = result.cached;
        } else {
            const result = await BFY.ai.chat({
                messages: state.chat.messages.map(m => ({ role: m.role, content: m.content })),
                profile: state.profile,
                products: selectRelevantProducts(content)
            });
            reply = result.reply;
            cached = result.cached;
        }

        document.getElementById('thinking')?.remove();

        appendMessage({
            role: 'model',
            content: reply,
            productIds: extractProductIds(reply),
            cached,
            ts: new Date().toISOString()
        });

        await maybeAutoTitle();
        await persist();

        if (!BFY.hasScan(state.profile)) renderMessages();

    } catch (err) {
        document.getElementById('thinking')?.remove();

        const panel = document.createElement('div');
        panel.className = 'msg model';
        panel.innerHTML = `<div class="msg-avatar">⚠️</div><div>${BFY.errorPanel(err, 'Try again')}</div>`;
        el.scroll.appendChild(panel);

        panel.querySelector('[data-bfy-retry]')?.addEventListener('click', () => {
            panel.remove();
            const last = state.chat.messages.pop();
            send(last?.content || '');
        });

        el.scroll.scrollTop = el.scroll.scrollHeight;
    } finally {
        setSending(false);
        el.input.focus();
    }
}

function extractProductIds(text) {
    const ids = [];
    const pattern = /\[\[product:(\d+)\]\]/g;
    let match;
    while ((match = pattern.exec(text)) !== null) ids.push(Number(match[1]));
    return ids;
}

/** General chats get a title from the first exchange (CLAUDE.md §2). */
async function maybeAutoTitle() {
    const chat = state.chat;
    if (chat.titleLocked || chat.title !== 'New chat') return;

    const firstUser = chat.messages.find(m => m.role === 'user');
    if (!firstUser) return;

    try {
        const { title } = await BFY.ai.titleChat({ firstMessage: firstUser.content });
        chat.title = title;
    } catch {
        // Titling is cosmetic — fall back to the message itself rather than failing.
        chat.title = firstUser.content.slice(0, 40) + (firstUser.content.length > 40 ? '…' : '');
    }

    renderHeader();
}

async function persist() {
    try {
        await BFY.store.writeChat(state.chat);
        await refreshChatList();
    } catch (err) {
        BFY.toast(BFY.errorMessage(err), 'error');
    }
}

/* ===== HOW'S MY MAKEUP CAPTURE ===== */
async function openMakeupCapture() {
    el.captureModal.classList.add('active');

    // Clear whatever a previous failed attempt left behind.
    el.makeupStage.querySelectorAll('.camera-message').forEach(node => node.remove());
    el.makeupVideo.hidden = false;

    if (!makeupCamera) makeupCamera = BeautifyCamera.createCamera(el.makeupVideo);

    const mirror = document.getElementById('makeup-mirror');
    el.makeupVideo.classList.toggle('mirrored', mirror.checked);

    try {
        await makeupCamera.start();
    } catch (err) {
        const { title, body } = BeautifyCamera.cameraErrorText(err);
        el.makeupVideo.hidden = true;
        el.makeupStage.insertAdjacentHTML('beforeend',
            `<div class="camera-message"><strong>${BFY.escapeHtml(title)}</strong>${BFY.escapeHtml(body)}</div>`);
    }
}

function closeMakeupCapture() {
    el.captureModal.classList.remove('active');
    makeupCamera?.stop();
}

async function captureMakeup() {
    let canvas;
    try {
        canvas = makeupCamera.capture();
    } catch (err) {
        BFY.toast(BeautifyCamera.cameraErrorText(err).body, 'error');
        return;
    }

    const image = BeautifyCamera.toDataUrl(canvas, 1100, 0.88);
    closeMakeupCapture();

    const chat = newChatObject('how_is_my_makeup');
    chat.attachedImage = image;
    openChat(chat);

    // Kick it off with the photo and an open-ended read.
    const opener = 'Here\'s my look — what do you think?';
    appendMessage({ role: 'user', content: opener, image, ts: new Date().toISOString() });

    setSending(true);
    appendThinking();

    try {
        const { review, cached } = await BFY.ai.reviewMakeup({
            imageB64: image,
            profile: state.profile,
            question: opener
        });

        document.getElementById('thinking')?.remove();
        appendMessage({ role: 'model', content: review, cached, ts: new Date().toISOString() });
        await persist();
    } catch (err) {
        document.getElementById('thinking')?.remove();
        const panel = document.createElement('div');
        panel.className = 'msg model';
        panel.innerHTML = `<div class="msg-avatar">⚠️</div><div>${BFY.errorPanel(err)}</div>`;
        el.scroll.appendChild(panel);
    } finally {
        setSending(false);
    }
}

/* ===== PRODUCT MODAL ===== */
function openProductModal(productId) {
    el.productIframe.src = `details.html?id=${encodeURIComponent(productId)}`;
    el.productModal.classList.add('active');
}

function closeProductModal() {
    el.productModal.classList.remove('active');
    setTimeout(() => { el.productIframe.src = 'about:blank'; }, 300);
}

/* ===== EVENTS ===== */
function wireEvents() {
    document.getElementById('new-chat-btn').addEventListener('click', () => openChat(newChatObject('general')));
    document.getElementById('new-makeup-btn').addEventListener('click', openMakeupCapture);

    el.list.addEventListener('click', (event) => {
        const renameBtn = event.target.closest('[data-rename]');
        if (renameBtn) { event.stopPropagation(); renameChat(renameBtn.dataset.rename); return; }

        const deleteBtn = event.target.closest('[data-delete]');
        if (deleteBtn) { event.stopPropagation(); deleteChat(deleteBtn.dataset.delete); return; }

        const item = event.target.closest('[data-chat-id]');
        if (item) loadChat(item.dataset.chatId);
    });

    el.send.addEventListener('click', () => send());

    el.input.addEventListener('keydown', (event) => {
        if (event.key === 'Enter' && !event.shiftKey) {
            event.preventDefault();
            send();
        }
    });

    // Grow the composer with the text, up to the CSS max-height.
    el.input.addEventListener('input', () => {
        el.input.style.height = 'auto';
        el.input.style.height = `${Math.min(el.input.scrollHeight, 150)}px`;
    });

    el.suggestions.addEventListener('click', (event) => {
        const chip = event.target.closest('[data-suggestion]');
        if (chip) send(chip.dataset.suggestion);
    });

    el.scroll.addEventListener('click', (event) => {
        const ref = event.target.closest('.product-ref');
        if (ref) openProductModal(ref.dataset.productId);
    });

    document.getElementById('close-modal').addEventListener('click', closeProductModal);
    el.productModal.addEventListener('click', (e) => { if (e.target === el.productModal) closeProductModal(); });

    document.getElementById('close-capture').addEventListener('click', closeMakeupCapture);
    document.getElementById('makeup-capture-btn').addEventListener('click', captureMakeup);
    document.getElementById('makeup-mirror').addEventListener('change', (e) => {
        el.makeupVideo.classList.toggle('mirrored', e.target.checked);
    });

    document.addEventListener('keydown', (event) => {
        if (event.key !== 'Escape') return;
        if (el.productModal.classList.contains('active')) closeProductModal();
        if (el.captureModal.classList.contains('active')) closeMakeupCapture();
    });
}

/* ===== BOOT ===== */
(async function init() {
    await BFY.boot();
    wireEvents();

    try {
        state.profile = await BFY.store.readProfile();
    } catch (err) {
        el.scroll.innerHTML = BFY.errorPanel(err);
        return;
    }

    const { products, source } = await BeautifyProducts.load();
    state.products = products;
    state.productSource = source;
    state.productIndex = new Map(products.map(p => [String(p.id), p]));

    await refreshChatList();

    // Deep link from elsewhere in the app: chat.html?mode=makeup or ?chat=<id>
    const params = new URLSearchParams(window.location.search);
    if (params.get('mode') === 'makeup') {
        openMakeupCapture();
    } else if (params.get('chat')) {
        await loadChat(params.get('chat'));
    } else if (state.chats.length) {
        await loadChat(state.chats[0].chatId);
    } else {
        openChat(newChatObject('general'));
    }
})();

window.addEventListener('beforeunload', () => makeupCamera?.stop());
