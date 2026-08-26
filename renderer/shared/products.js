/* ===== PRODUCT CATALOGUE =====
 * Load order is live -> localStorage -> bundled snapshot (CLAUDE.md §7).
 * The bundled snapshot is why the app still has something to show if the
 * Heroku API is asleep while you are recording.
 */

(function () {
    const API_URL = 'https://makeup-api.herokuapp.com/api/v1/products.json';
    const BUNDLED_URL = './data/products-cache.json';
    const LIVE_TIMEOUT_MS = 2000;
    const CACHE_KEY = 'cachedProducts';
    const CACHE_TIME_KEY = 'cacheTime';
    const CACHE_TTL_MS = 6 * 60 * 60 * 1000;

    // Trim to the fields the UI and the prompts actually use — the full payload
    // is heavy enough to threaten the localStorage quota.
    function slim(products) {
        return products.map(p => ({
            id: p.id,
            brand: p.brand,
            name: p.name,
            price: p.price,
            image_link: p.image_link,
            product_link: p.product_link,
            website_link: p.website_link,
            description: p.description,
            rating: p.rating,
            category: p.category,
            product_type: p.product_type,
            tag_list: p.tag_list,
            created_at: p.created_at,
            api_featured_image: p.api_featured_image,
            product_colors: p.product_colors
        }));
    }

    async function fetchJson(url, timeoutMs) {
        const options = {};
        if (timeoutMs) options.signal = AbortSignal.timeout(timeoutMs);
        const response = await fetch(url, options);
        if (!response.ok) throw new Error(`HTTP ${response.status}`);
        return response.json();
    }

    function readLocalCache() {
        try {
            const raw = localStorage.getItem(CACHE_KEY);
            if (!raw) return null;
            const parsed = JSON.parse(raw);
            return Array.isArray(parsed) && parsed.length ? parsed : null;
        } catch {
            return null;
        }
    }

    function writeLocalCache(products) {
        try {
            localStorage.setItem(CACHE_KEY, JSON.stringify(products));
            localStorage.setItem(CACHE_TIME_KEY, String(Date.now()));
        } catch (err) {
            // Quota or private mode — the bundled snapshot still covers us.
            console.warn('[products] could not cache locally:', err.message);
        }
    }

    function cacheIsFresh() {
        const stamp = Number(localStorage.getItem(CACHE_TIME_KEY));
        return Boolean(stamp) && (Date.now() - stamp) < CACHE_TTL_MS;
    }

    let inFlight = null;

    /**
     * @returns {Promise<{products: Array, source: 'live'|'cache'|'bundled', error?: string}>}
     */
    async function load() {
        if (inFlight) return inFlight;

        inFlight = (async () => {
            // A fresh local cache beats a 2-second wait on a cold Heroku dyno.
            const cached = readLocalCache();
            if (cached && cacheIsFresh()) {
                return { products: cached, source: 'cache' };
            }

            // 1. Live API, hard 2s ceiling.
            try {
                const live = await fetchJson(API_URL, LIVE_TIMEOUT_MS);
                if (Array.isArray(live) && live.length) {
                    const trimmed = slim(live);
                    writeLocalCache(trimmed);
                    return { products: trimmed, source: 'live' };
                }
            } catch (err) {
                console.warn('[products] live API unavailable:', err.message);
            }

            // 2. Whatever is in localStorage, stale or not.
            if (cached) return { products: cached, source: 'cache' };

            // 3. The snapshot that ships with the app.
            try {
                const bundled = await fetchJson(BUNDLED_URL);
                return { products: bundled, source: 'bundled' };
            } catch (err) {
                console.error('[products] bundled snapshot unreadable:', err.message);
                return { products: [], source: 'bundled', error: err.message };
            }
        })();

        return inFlight;
    }

    /** Single product lookup, used by the details modal. */
    async function byId(productId) {
        const { products } = await load();
        return products.find(p => String(p.id) === String(productId)) || null;
    }

    /** Refresh from the live API in the background, without blocking a render. */
    async function refreshInBackground() {
        try {
            const live = await fetchJson(API_URL, 20000);
            if (Array.isArray(live) && live.length) {
                writeLocalCache(slim(live));
                return true;
            }
        } catch { /* the user never needs to know this failed */ }
        return false;
    }

    window.BeautifyProducts = { load, byId, refreshInBackground, API_URL };
})();
