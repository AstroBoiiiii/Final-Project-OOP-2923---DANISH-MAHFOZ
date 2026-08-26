/* ===== BEAUTIFY - WARDROBE =====
 * Products the user already owns, with a favourite flag and a free-text note
 * (CLAUDE.md §2).
 */

const state = {
    items: [],
    products: new Map(),
    filter: 'all',
    query: '',
    noteTimers: new Map()
};

const el = {
    body: document.getElementById('wardrobe-body'),
    count: document.getElementById('wardrobe-count'),
    search: document.getElementById('wardrobe-search'),
    modal: document.getElementById('product-modal'),
    iframe: document.getElementById('product-iframe')
};

/* ===== RENDER ===== */
function visibleItems() {
    return state.items.filter(item => {
        if (state.filter === 'favourite' && !item.favourite) return false;
        if (!state.query) return true;

        const product = state.products.get(String(item.productId));
        const haystack = `${product?.name || ''} ${product?.brand || ''} `
            + `${product?.product_type || ''} ${item.note || ''}`.toLowerCase();
        return haystack.includes(state.query);
    });
}

function render() {
    const items = visibleItems();

    el.count.textContent = state.items.length
        ? `${state.items.length} item${state.items.length === 1 ? '' : 's'} owned`
        + (items.length !== state.items.length ? ` · ${items.length} shown` : '')
        : 'Nothing in your wardrobe yet';

    if (!state.items.length) {
        el.body.innerHTML = `
            <div class="panel">
                <div class="empty-state">
                    <div class="empty-icon">👝</div>
                    <h3>Your wardrobe is empty</h3>
                    <p>Open any product and press <strong>Add to wardrobe</strong>. Once things are in
                       here, your notes become part of how the assistant talks to you about them.</p>
                    <a class="btn btn-primary" href="index.html">Browse products</a>
                </div>
            </div>`;
        return;
    }

    if (!items.length) {
        el.body.innerHTML = `
            <div class="panel">
                <div class="empty-state">
                    <div class="empty-icon">🔍</div>
                    <h3>Nothing matches</h3>
                    <p>Try a different search, or switch back to All.</p>
                </div>
            </div>`;
        return;
    }

    el.body.innerHTML = `<div class="wardrobe-grid">${items.map(card).join('')}</div>`;
}

function card(item) {
    const product = state.products.get(String(item.productId));

    // A product can vanish from the catalogue between sessions — keep the note.
    if (!product) {
        return `
        <div class="wardrobe-card" data-product-id="${BFY.escapeHtml(item.productId)}">
            <div class="wardrobe-card-top">
                <img src="${BFY.placeholderImage(150)}" alt="">
                <div class="wardrobe-card-info">
                    <h3>Product #${BFY.escapeHtml(item.productId)}</h3>
                    <p class="brand">No longer in the catalogue</p>
                </div>
            </div>
            <textarea class="wardrobe-note" data-note="${BFY.escapeHtml(item.productId)}"
                      placeholder="Your note…">${BFY.escapeHtml(item.note || '')}</textarea>
            <div class="wardrobe-actions">
                <button data-remove="${BFY.escapeHtml(item.productId)}">Remove</button>
            </div>
        </div>`;
    }

    return `
    <div class="wardrobe-card" data-product-id="${BFY.escapeHtml(item.productId)}">
        <div class="wardrobe-card-top">
            <img src="${BFY.escapeHtml(BFY.productImage(product, 150))}"
                 alt="${BFY.escapeHtml(product.name)}"
                 data-fallback="${BFY.escapeHtml(BFY.placeholderImage(150))}">
            <div class="wardrobe-card-info">
                <h3>${BFY.escapeHtml(product.name)}</h3>
                <p class="brand">${BFY.escapeHtml(product.brand || 'Unknown brand')} ·
                    ${BFY.escapeHtml(BFY.prettyType(product.product_type))}</p>
                <p class="price">${BFY.escapeHtml(BFY.priceLabel(product.price))}</p>
                <p class="field-hint" style="margin-top:4px">Added ${BFY.escapeHtml(BFY.formatDate(item.addedAt))}</p>
            </div>
        </div>

        <textarea class="wardrobe-note" data-note="${BFY.escapeHtml(item.productId)}"
                  placeholder="How did it actually wear? Shade, texture, longevity…">${BFY.escapeHtml(item.note || '')}</textarea>

        <div class="wardrobe-actions">
            <button data-fav="${BFY.escapeHtml(item.productId)}" class="${item.favourite ? 'fav-on' : ''}">
                ${item.favourite ? '★ Favourite' : '☆ Favourite'}
            </button>
            <button data-open="${BFY.escapeHtml(item.productId)}">Details</button>
            <button data-remove="${BFY.escapeHtml(item.productId)}">Remove</button>
        </div>
    </div>`;
}

/* ===== ACTIONS ===== */
async function toggleFavourite(productId) {
    const item = state.items.find(i => String(i.productId) === String(productId));
    if (!item) return;

    item.favourite = !item.favourite;
    render();

    try {
        await BFY.wardrobe.update(productId, { favourite: item.favourite });
    } catch (err) {
        BFY.toast(BFY.errorMessage(err), 'error');
    }
}

async function removeItem(productId) {
    if (!window.confirm('Remove this from your wardrobe? Your note goes with it.')) return;

    state.items = state.items.filter(i => String(i.productId) !== String(productId));
    render();

    try {
        await BFY.wardrobe.remove(productId);
        BFY.toast('Removed from your wardrobe.');
    } catch (err) {
        BFY.toast(BFY.errorMessage(err), 'error');
    }
}

// Notes save as you type, debounced per product.
function queueNote(productId, note) {
    const item = state.items.find(i => String(i.productId) === String(productId));
    if (item) item.note = note;

    clearTimeout(state.noteTimers.get(productId));
    state.noteTimers.set(productId, setTimeout(async () => {
        try {
            await BFY.wardrobe.update(productId, { note });
        } catch (err) {
            BFY.toast(BFY.errorMessage(err), 'error');
        }
    }, 700));
}

function openProductModal(productId) {
    el.iframe.src = `details.html?id=${encodeURIComponent(productId)}`;
    el.modal.classList.add('active');
}

function closeProductModal() {
    el.modal.classList.remove('active');
    setTimeout(() => { el.iframe.src = 'about:blank'; }, 300);
}

/* ===== EVENTS ===== */
function wireEvents() {
    el.body.addEventListener('click', (event) => {
        const fav = event.target.closest('[data-fav]');
        if (fav) return toggleFavourite(fav.dataset.fav);

        const remove = event.target.closest('[data-remove]');
        if (remove) return removeItem(remove.dataset.remove);

        const open = event.target.closest('[data-open]');
        if (open) return openProductModal(open.dataset.open);
    });

    el.body.addEventListener('input', (event) => {
        const note = event.target.closest('[data-note]');
        if (note) queueNote(note.dataset.note, note.value);
    });

    document.querySelector('.btn-row').addEventListener('click', (event) => {
        const chip = event.target.closest('[data-filter]');
        if (!chip) return;

        state.filter = chip.dataset.filter;
        document.querySelectorAll('[data-filter]').forEach(c => c.classList.toggle('selected', c === chip));
        render();
    });

    el.search.addEventListener('input', () => {
        state.query = el.search.value.trim().toLowerCase();
        render();
    });

    document.getElementById('close-modal').addEventListener('click', closeProductModal);
    el.modal.addEventListener('click', (e) => { if (e.target === el.modal) closeProductModal(); });
    document.addEventListener('keydown', (e) => {
        if (e.key === 'Escape' && el.modal.classList.contains('active')) closeProductModal();
    });
}

/* ===== BOOT ===== */
(async function init() {
    await BFY.boot();
    wireEvents();

    document.querySelector('[data-filter="all"]').classList.add('selected');

    try {
        const [{ products }, items] = await Promise.all([
            BeautifyProducts.load(),
            BFY.wardrobe.list()
        ]);

        state.products = new Map(products.map(p => [String(p.id), p]));
        state.items = items;
        render();
    } catch (err) {
        el.body.innerHTML = BFY.errorPanel(err);
    }
})();
