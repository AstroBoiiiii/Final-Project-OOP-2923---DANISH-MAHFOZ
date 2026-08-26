/* ===== BEAUTIFY - MAIN APPLICATION ===== */

/* ===== STATE MANAGEMENT ===== */
let allProducts = [];
let filteredProducts = [];
let cart = JSON.parse(localStorage.getItem('cart')) || [];
let currentMode = 'now'; // 'now' or 'budget'

/* Profile-aware additions (B-VIC upgrade) */
let userProfile = null;
let wardrobeIds = new Set();
let productSource = null;
// Suitability scores, cached by `${productId}:${scanId}` (CLAUDE.md §5).
const scoreCache = new Map();
let visibleScores = new Map();

/* ===== DOM ELEMENTS ===== */
// Header elements
const searchInput = document.getElementById('search-input');
const searchBtn = document.getElementById('search-btn');
const cartBtn = document.getElementById('cart-btn');
const cartCount = document.getElementById('cart-count');

// Results elements
const resultsDiv = document.getElementById('results');
const resultsCount = document.getElementById('results-count');
const suggestionsDiv = document.getElementById('suggestions');

// Recommendation elements
const recommendBtn = document.getElementById('recommend-btn');
const productTypeSelect = document.getElementById('product-type-main');
const subOptionsDiv = document.getElementById('sub-options');
const priceRange = document.getElementById('price-range');
const selectedPrice = document.getElementById('selected-price');
const ratingFilter = document.getElementById('rating-filter'); // Deprecated
const recommendBrandFilter = document.getElementById('recommend-brand-filter');

// Multi-filter elements
const brandFilter = document.getElementById('brand-filter');
const typeFilter = document.getElementById('type-filter');
const colorFilter = document.getElementById('color-filter');
const customColorInput = document.getElementById('custom-color-input');
const customColorCircle = document.getElementById('custom-color-circle');
const sortFilter = document.getElementById('sort-filter');
const applyBtn = document.getElementById('apply-filters');
const clearBtn = document.getElementById('clear-filters');

// Mode toggle elements
const modeNowBtn = document.getElementById('mode-now');
const modeBudgetBtn = document.getElementById('mode-budget');

// Modal elements
const modalOverlay = document.getElementById('product-modal');
const modalIframe = document.getElementById('product-iframe');
const closeModalBtn = document.getElementById('close-modal');

/* ===== CONSTANTS ===== */
const API_URL = 'http://makeup-api.herokuapp.com/api/v1/products.json';

const POPULAR_BRANDS = [
    'maybelline', 'l\'oreal', 'covergirl', 'revlon', 'nyx', 'colourpop',
    'mac', 'elf', 'clinique', 'estee lauder', 'dior', 'chanel'
];

const PRODUCT_TYPES = [
    { value: 'lipstick', label: '💄 Lipstick' },
    { value: 'eyeshadow', label: '👁️ Eyeshadow' },
    { value: 'foundation', label: '🧴 Foundation' },
    { value: 'blush', label: '🌸 Blush' },
    { value: 'mascara', label: '💫 Mascara' },
    { value: 'eyeliner', label: '✏️ Eyeliner' },
    { value: 'bronzer', label: '☀️ Bronzer' },
    { value: 'lip_liner', label: '✍️ Lip Liner' }
];

const subOptionsMap = {
    'foundation': ['Liquid', 'Powder', 'Cream', 'Stick', 'BB Cream'],
    'lipstick': ['Matte', 'Glossy', 'Satin', 'Sheer', 'Long-lasting'],
    'eyeshadow': ['Matte', 'Shimmer', 'Glitter', 'Cream', 'Liquid'],
    'blush': ['Powder', 'Cream', 'Liquid', 'Stick'],
    'mascara': ['Volumizing', 'Lengthening', 'Curling', 'Waterproof'],
    'eyeliner': ['Liquid', 'Pencil', 'Gel', 'Pen'],
    'lip_gloss': ['Clear', 'Tinted', 'Sparkle', 'Plumping'],
    'bronzer': ['Powder', 'Cream', 'Liquid']
};

const PREDEFINED_COLORS = [
    { name: 'Red', hex: '#FF0000' },
    { name: 'Pink', hex: '#FFC0CB' },
    { name: 'Nude', hex: '#F2D2BD' },
    { name: 'Brown', hex: '#964B00' },
    { name: 'Purple', hex: '#800080' },
    { name: 'Orange', hex: '#FFA500' },
    { name: 'Coral', hex: '#FF7F50' },
    { name: 'Berry', hex: '#8A2BE2' },
    { name: 'Mauve', hex: '#E0B0FF' }
];

/* ===== CART FUNCTIONS ===== */
function updateCartCount() {
    cartCount.textContent = cart.length;
    localStorage.setItem('cart', JSON.stringify(cart));
}

/* ===== MODAL FUNCTIONS ===== */
function openProductModal(productId) {
    if (modalIframe) {
        modalIframe.src = `details.html?id=${productId}`;
    }
    modalOverlay.classList.add('active');
    document.body.style.overflow = 'hidden';
}

function closeProductModal() {
    modalOverlay.classList.remove('active');
    document.body.style.overflow = '';
    setTimeout(() => {
        if (modalIframe) {
            modalIframe.src = 'about:blank';
        }
    }, 300);
}

/* ===== PRODUCT DISPLAY ===== */
// What is currently painted into #results — the scoring call only ever looks at
// these (CLAUDE.md §5: visible products only, max ~12).
let onScreenProducts = [];

function displayProducts(products) {
    onScreenProducts = products || [];

    if (!products || products.length === 0) {
        resultsDiv.innerHTML = '<p class="placeholder-text">No products found</p>';
        updateScoreBar();
        return;
    }

    resultsDiv.innerHTML = products.map(product => BFY.productCard(product, {
        score: visibleScores.get(String(product.id)),
        inWardrobe: wardrobeIds.has(String(product.id))
    })).join('');

    setupProductCardListeners();
    updateScoreBar();
}

function setupProductCardListeners() {
    // Results section
    document.querySelectorAll('#results .product-card').forEach(card => {
        card.addEventListener('click', handleProductClick);
    });

    // Suggestions section
    document.querySelectorAll('#suggestions .product-card').forEach(card => {
        card.addEventListener('click', handleProductClick);
    });
}

function handleProductClick(e) {
    const card = e.currentTarget;
    const productId = card.dataset.productId;
    
    if (e.target.classList.contains('add-to-cart')) {
        e.stopPropagation();
        const product = allProducts.find(p => p.id == productId);
        if (product) {
            cart.push(product);
            updateCartCount();
            const btn = e.target;
            btn.textContent = '✓ Added!';
            btn.style.background = '#28a745';
            setTimeout(() => {
                btn.textContent = 'Add to Cart';
                btn.style.background = '#e83e8c';
            }, 1500);
        }
    } else {
        if (window.openProductModal) {
            window.openProductModal(productId);
        }
    }
}

/* ===== DATA FETCHING =====
 * Live API -> localStorage -> bundled snapshot, all inside the shared loader
 * (CLAUDE.md §7). The snapshot is what keeps the demo alive if Heroku is asleep.
 */
async function fetchProducts() {
    resultsDiv.innerHTML = '<div class="loading">Loading amazing products for you...</div>';

    try {
        const { products, source, error } = await BeautifyProducts.load();

        allProducts = products;
        productSource = source;

        if (!allProducts.length) throw new Error(error || 'No products available.');

        filteredProducts = [...allProducts];
        paintResultsCount();
        displayProducts(filteredProducts.slice(0, 30));
        populateBrandDropdowns();

        // Handle search parameter from URL
        const urlParams = new URLSearchParams(window.location.search);
        const searchParam = urlParams.get('search');

        if (searchParam) {
            searchInput.value = decodeURIComponent(searchParam);
            performSearch();
        }

        // Bundled means the live API and the local cache both missed. Try to
        // top the cache back up quietly for next launch.
        if (source === 'bundled') BeautifyProducts.refreshInBackground();

    } catch (error) {
        console.error('Error:', error);
        resultsDiv.innerHTML = `<p class="placeholder-text">Could not load any products.
            Check your connection and reopen the app.</p>`;
    }

    // Set initial max price display
    const maxPriceSpan = document.getElementById('max-price-value');
    if (maxPriceSpan) {
        maxPriceSpan.textContent = currentMode === 'now' ? '$100+' : '$500+';
    }
}

const SOURCE_LABEL = {
    live: { text: 'Live', title: 'Fetched from the Makeup API just now' },
    cache: { text: 'Cached', title: 'From this machine\'s recent copy of the catalogue' },
    bundled: { text: 'Bundled', title: 'The API was unreachable — showing the snapshot that ships with the app' }
};

function paintResultsCount() {
    const label = SOURCE_LABEL[productSource];
    resultsCount.innerHTML = `Showing ${filteredProducts.length} products`
        + (label ? ` <span class="source-tag source-${productSource}" title="${label.title}">${label.text}</span>` : '');
}

/* ===== SUITABILITY SCORING (CLAUDE.md §5) ===== */
function scoreKey(productId) {
    return `${productId}:${userProfile?.activeScanId || 'none'}`;
}

function updateScoreBar() {
    const bar = document.getElementById('score-bar');
    const text = document.getElementById('score-bar-text');
    const scoreBtn = document.getElementById('score-btn');
    const clearBtn = document.getElementById('clear-scores-btn');
    if (!bar) return;

    bar.hidden = false;

    if (!BFY.hasScan(userProfile)) {
        const analysisText = 'Suitability scoring compares each product against your skin tone, '
            + 'undertone, skin type and stated preferences. Run a face scan and it turns on.';
        text.textContent = analysisText;
        scoreBtn.textContent = 'Run a face scan';
        scoreBtn.onclick = () => { window.location = 'scan.html'; };
        clearBtn.hidden = true;
        return;
    }

    const analysis = BFY.activeAnalysis(userProfile);
    const scored = visibleScores.size;

    text.innerHTML = scored
        ? `Scored against your profile — Monk ${analysis.monkToneLevel}, `
          + `${BFY.escapeHtml(analysis.undertone)} undertone, `
          + `${BFY.escapeHtml(userProfile.skinType || 'skin type not set')}.`
        : `Score the products on screen against your profile — Monk ${analysis.monkToneLevel}, `
          + `${BFY.escapeHtml(analysis.undertone)} undertone. `
          + `Up to 12 at a time, and results are cached.`;

    scoreBtn.textContent = scored ? 'Re-score what\'s on screen' : 'Score these for me';
    scoreBtn.onclick = scoreVisibleProducts;
    clearBtn.hidden = !scored;
}

async function scoreVisibleProducts() {
    const scoreBtn = document.getElementById('score-btn');
    const batch = onScreenProducts.slice(0, 12);

    if (!batch.length) {
        BFY.toast('Nothing on screen to score.', 'error');
        return;
    }

    // Anything already scored for this scan comes straight out of the cache.
    const uncached = batch.filter(p => !scoreCache.has(scoreKey(p.id)));

    scoreBtn.disabled = true;
    scoreBtn.innerHTML = '<span class="bfy-spinner"></span> Scoring…';

    try {
        if (uncached.length) {
            const { scores } = await BFY.ai.scoreProducts({
                profile: userProfile,
                products: uncached
            });
            scores.forEach(score => scoreCache.set(scoreKey(score.productId), score));
        }

        visibleScores = new Map();
        batch.forEach(product => {
            const score = scoreCache.get(scoreKey(product.id));
            if (score) visibleScores.set(String(product.id), score);
        });

        // Best matches first — that is the whole point of asking.
        const ranked = [...batch].sort((a, b) =>
            (visibleScores.get(String(b.id))?.score || 0) - (visibleScores.get(String(a.id))?.score || 0));
        const rest = onScreenProducts.slice(12);

        displayProducts([...ranked, ...rest]);
        BFY.toast(uncached.length ? 'Scored against your profile.' : 'Loaded from cache.', 'success');

    } catch (err) {
        BFY.toast(BFY.errorMessage(err), 'error');
    } finally {
        scoreBtn.disabled = false;
        updateScoreBar();
    }
}

function clearScores() {
    visibleScores = new Map();
    displayProducts(onScreenProducts);
}

function populateBrandDropdowns() {
    const availableBrands = [...new Set(allProducts.map(p => p.brand?.toLowerCase()).filter(b => b))];
    const brandsToShow = POPULAR_BRANDS.filter(brand => 
        availableBrands.includes(brand.toLowerCase())
    );
    
    brandsToShow.sort().forEach(brand => {
        const option = document.createElement('option');
        option.value = brand;
        option.textContent = brand.charAt(0).toUpperCase() + brand.slice(1);
        brandFilter.appendChild(option);
    });

    if (recommendBrandFilter) {
        recommendBrandFilter.innerHTML = '<option value="">All Brands</option>';
        brandsToShow.sort().forEach(brand => {
            const option = document.createElement('option');
            option.value = brand;
            option.textContent = brand.charAt(0).toUpperCase() + brand.slice(1);
            recommendBrandFilter.appendChild(option);
        });
    }
}

/* ===== RECOMMENDATION FUNCTIONS ===== */
function showBudgetTypeCheckboxes() {
    subOptionsDiv.innerHTML = `
        <label>Select product types (max 5):</label>
        <div class="budget-types-grid">
            ${PRODUCT_TYPES.map(type => `
                <label class="budget-type-label">
                    <input type="checkbox" class="budget-type-checkbox" value="${type.value}" onchange="limitBudgetSelections(this)"> ${type.label}
                </label>
            `).join('')}
        </div>
    `;
    subOptionsDiv.classList.add('show');
}

window.limitBudgetSelections = function(checkbox) {
    const checkboxes = document.querySelectorAll('.budget-type-checkbox:checked');
    if (checkboxes.length > 5) {
        checkbox.checked = false;
        alert('You can only select up to 5 product types');
    }
}

function getRecommendations() {
    const sliderMaxPrice = parseFloat(priceRange.value);
    const selectedBrand = recommendBrandFilter ? recommendBrandFilter.value : '';

    if (currentMode === 'now') {
        getNowModeRecommendations(sliderMaxPrice, selectedBrand);
    } else {
        getBudgetModeRecommendations(sliderMaxPrice, selectedBrand);
    }

    setupProductCardListeners();
}

function getNowModeRecommendations(maxPrice, selectedBrand) {
    const selectedType = productTypeSelect.value;
    
    if (!selectedType) {
        suggestionsDiv.innerHTML = '<p class="placeholder-text">Please select a product type first</p>';
        return;
    }
    
    const selectedSubOptions = [...document.querySelectorAll('.sub-option:checked')]
        .map(cb => cb.value);
    
    let eligibleProducts = allProducts.filter(p => {
        if (p.product_type !== selectedType) return false;
        if (selectedBrand && p.brand?.toLowerCase() !== selectedBrand.toLowerCase()) return false;
        const price = parseFloat(p.price);
        if (!p.price || isNaN(price) || price > maxPrice) return false;
        return true;
    });
    
    if (selectedSubOptions.length > 0) {
        eligibleProducts = eligibleProducts.filter(p => {
            const productText = `${p.name} ${p.description || ''}`.toLowerCase();
            return selectedSubOptions.some(opt => productText.includes(opt));
        });
    }
    
    if (eligibleProducts.length === 0) {
        suggestionsDiv.innerHTML = '<p class="placeholder-text">No products match your criteria within budget</p>';
        return;
    }
    
    eligibleProducts.sort((a, b) => parseFloat(b.price) - parseFloat(a.price));
    const selectedProducts = eligibleProducts.slice(0, 5);
    
    suggestionsDiv.innerHTML = selectedProducts.map(product => BFY.productCard(product, {
        inWardrobe: wardrobeIds.has(String(product.id)),
        compact: true
    })).join('');

    const infoDiv = document.createElement('div');
    infoDiv.className = 'group-total-info';
    infoDiv.innerHTML = `<p>Showing ${selectedProducts.length} top products under $${maxPrice}</p>`;
    suggestionsDiv.appendChild(infoDiv);
}

function getBudgetModeRecommendations(maxPrice, selectedBrand) {
    const selectedTypes = [...document.querySelectorAll('.budget-type-checkbox:checked')]
        .map(cb => cb.value);
    
    if (selectedTypes.length === 0) {
        suggestionsDiv.innerHTML = '<p class="placeholder-text">Please select product types from the checkboxes above</p>';
        return;
    }
    
    const targetPerItem = maxPrice / selectedTypes.length;
    let selectedProducts = [];
    let totalSpent = 0;
    
    for (const type of selectedTypes) {
        // FIX: Ensure products are UNDER maxPrice (not just <= maxPrice for individual items)
        // Also make sure they're not insanely expensive
        let typeProducts = allProducts.filter(p => 
            p.product_type?.toLowerCase() === type.toLowerCase() &&
            (!selectedBrand || p.brand?.toLowerCase() === selectedBrand.toLowerCase()) &&
            parseFloat(p.price) > 0 &&
            parseFloat(p.price) <= maxPrice && // Individual product must be under total budget
            parseFloat(p.price) <= maxPrice * 1.5 // Reasonable limit - no product should be 2x budget
        );
        
        if (typeProducts.length === 0) {
            suggestionsDiv.innerHTML = `<p class="placeholder-text">No affordable products found for: ${type} under $${maxPrice}</p>`;
            return;
        }
        
        // Find product closest to target price, but never over maxPrice
        let bestProduct = typeProducts[0];
        let bestDiff = Math.abs(parseFloat(bestProduct.price) - targetPerItem);
        
        for (let i = 1; i < typeProducts.length; i++) {
            const product = typeProducts[i];
            const price = parseFloat(product.price);
            
            // Skip if price is somehow over maxPrice (double-check)
            if (price > maxPrice) continue;
            
            const diff = Math.abs(price - targetPerItem);
            
            if (diff < bestDiff) {
                bestDiff = diff;
                bestProduct = product;
            }
        }
        
        selectedProducts.push(bestProduct);
        totalSpent += parseFloat(bestProduct.price);
    }
    
    // If total exceeds budget, try to adjust with cheaper alternatives
    if (totalSpent > maxPrice) {
        // Sort by price (highest first) to replace most expensive items
        const sortedWithIndex = selectedProducts
            .map((product, index) => ({ product, index, price: parseFloat(product.price) }))
            .sort((a, b) => b.price - a.price);
        
        for (let item of sortedWithIndex) {
            if (totalSpent <= maxPrice) break;
            
            const type = selectedTypes[item.index];
            // Find cheaper alternatives that are still under budget
            const cheaperProducts = allProducts.filter(p => 
                p.product_type?.toLowerCase() === type.toLowerCase() &&
                (!selectedBrand || p.brand?.toLowerCase() === selectedBrand.toLowerCase()) &&
                parseFloat(p.price) < item.price &&
                parseFloat(p.price) <= (maxPrice - (totalSpent - item.price)) // Must fit new total
            ).sort((a, b) => parseFloat(b.price) - parseFloat(a.price));
            
            if (cheaperProducts.length > 0) {
                const newProduct = cheaperProducts[0];
                totalSpent = totalSpent - item.price + parseFloat(newProduct.price);
                selectedProducts[item.index] = newProduct;
            }
        }
    }
    
    // Final check - if still over budget, show error
    if (totalSpent > maxPrice) {
        suggestionsDiv.innerHTML = `<p class="placeholder-text">Cannot find combination under $${maxPrice}. Try a higher budget or fewer items.</p>`;
        return;
    }
    
    suggestionsDiv.innerHTML = selectedProducts.map(product => BFY.productCard(product, {
        inWardrobe: wardrobeIds.has(String(product.id)),
        compact: true
    })).join('');

    const totalPrice = selectedProducts.reduce((sum, p) => sum + (parseFloat(p.price) || 0), 0);
    const avgPrice = (totalPrice / selectedProducts.length).toFixed(2);
    const totalDiv = document.createElement('div');
    totalDiv.className = 'group-total-info';
    totalDiv.innerHTML = `<p>Total: $${totalPrice.toFixed(2)} (Budget: $${maxPrice}) | Avg: $${avgPrice} per item</p>`;
    suggestionsDiv.appendChild(totalDiv);
}

/* ===== FILTER FUNCTIONS ===== */
function applyFilters() {
    const customContainer = document.getElementById('custom-color-container');
    if (customContainer) customContainer.style.display = 'none';
    
    let filtered = [...allProducts];
    
    const selectedBrand = brandFilter.value;
    if (selectedBrand) {
        filtered = filtered.filter(p => 
            p.brand?.toLowerCase() === selectedBrand.toLowerCase()
        );
    }
    
    const selectedType = typeFilter.value;
    if (selectedType) {
        filtered = filtered.filter(p => p.product_type === selectedType);
    }
    
    let selectedColor = colorFilter.value;
    if (selectedColor === 'custom' && customColorInput.value && customColorInput.value !== '#') {
        selectedColor = customColorInput.value;
    }

    if (selectedColor && selectedColor !== 'custom' && selectedColor !== '') {
        filtered = filtered.filter(p => {
            if (p.product_colors && p.product_colors.length > 0) {
                return p.product_colors.some(color => {
                    const colorName = color.colour_name?.toLowerCase() || '';
                    const hexValue = color.hex_value?.toLowerCase() || '';
                    const searchColor = selectedColor.toLowerCase();
                    const cleanHex = searchColor.replace('#', '');
                    
                    return colorName.includes(searchColor) || 
                        hexValue.includes(searchColor) ||
                        hexValue.includes(cleanHex);
                });
            }
            const productText = `${p.name} ${p.description || ''}`.toLowerCase();
            return productText.includes(selectedColor.toLowerCase().replace('#', ''));
        });
    }
    
    filteredProducts = filtered;
    paintResultsCount();
    displayProducts(filteredProducts.slice(0, 30));
}

function performSearch() {
    const searchTerm = searchInput.value.trim();
    
    if (!searchTerm) {
        filteredProducts = [...allProducts];
    } else {
        const term = searchTerm.toLowerCase().trim();
        filteredProducts = allProducts.filter(product => {
            const nameMatch = product.name?.toLowerCase().includes(term) || false;
            const brandMatch = product.brand?.toLowerCase().includes(term) || false;
            const typeMatch = product.product_type?.toLowerCase().includes(term) || false;
            const descriptionMatch = product.description?.toLowerCase().includes(term) || false;
            const categoryMatch = product.category?.toLowerCase().includes(term) || false;
            
            if (term.includes(' ')) {
                const words = term.split(' ');
                const allWordsMatch = words.every(word => 
                    product.name?.toLowerCase().includes(word) ||
                    product.brand?.toLowerCase().includes(word) ||
                    product.product_type?.toLowerCase().includes(word)
                );
                return allWordsMatch || nameMatch || brandMatch || typeMatch || descriptionMatch || categoryMatch;
            }
            
            return nameMatch || brandMatch || typeMatch || descriptionMatch || categoryMatch;
        });
    }
    
    paintResultsCount();
    displayProducts(filteredProducts.slice(0, 30));
}

function applySort() {
    let filtered = [...filteredProducts];
    
    const sortBy = sortFilter.value;
    if (sortBy === 'price-low') {
        filtered.sort((a, b) => (parseFloat(a.price) || 0) - (parseFloat(b.price) || 0));
    } else if (sortBy === 'price-high') {
        filtered.sort((a, b) => (parseFloat(b.price) || 0) - (parseFloat(a.price) || 0));
    } else if (sortBy === 'date-new') {
        filtered.sort((a, b) => new Date(b.created_at) - new Date(a.created_at));
    } else if (sortBy === 'date-old') {
        filtered.sort((a, b) => new Date(a.created_at) - new Date(b.created_at));
    }
    
    filteredProducts = filtered;
    paintResultsCount();
    displayProducts(filteredProducts.slice(0, 30));
}

function clearFilters() {
    searchInput.value = '';
    brandFilter.value = '';
    typeFilter.value = '';
    colorFilter.value = '';
    
    const customContainer = document.getElementById('custom-color-container');
    const customInput = document.getElementById('custom-color-input');
    const customCircle = document.getElementById('custom-color-circle');
    
    if (customContainer) customContainer.style.display = 'none';
    if (customInput) customInput.value = '#';
    if (customCircle) customCircle.style.backgroundColor = '#ddd';
    
    sortFilter.value = 'date-new';
    
    filteredProducts = [...allProducts];
    paintResultsCount();
    displayProducts(filteredProducts.slice(0, 30));
}

/* ===== MODE FUNCTIONS ===== */
function setMode(mode) {
    currentMode = mode;
    
    if (mode === 'now') {
        modeNowBtn.classList.add('active');
        modeBudgetBtn.classList.remove('active');
        document.querySelector('.filter-group:first-child').style.display = 'block';
        
        priceRange.max = 100;
        priceRange.value = 50;
        selectedPrice.textContent = 'Up to $50';
        
        const maxPriceSpan = document.getElementById('max-price-value');
        if (maxPriceSpan) maxPriceSpan.textContent = '$100+';
        
        if (productTypeSelect.value) {
            const event = new Event('change');
            productTypeSelect.dispatchEvent(event);
        } else {
            subOptionsDiv.classList.remove('show');
        }
    } else {
        modeNowBtn.classList.remove('active');
        modeBudgetBtn.classList.add('active');
        document.querySelector('.filter-group:first-child').style.display = 'none';
        
        priceRange.max = 500;
        priceRange.value = 250;
        selectedPrice.textContent = 'Up to $250';
        
        const maxPriceSpan = document.getElementById('max-price-value');
        if (maxPriceSpan) maxPriceSpan.textContent = '$500+';
        
        showBudgetTypeCheckboxes();
    }
    
    suggestionsDiv.innerHTML = '<p class="placeholder-text">Select preferences and click "Get Recommendations"</p>';
}

/* ===== EVENT LISTENERS ===== */
// Product type selection
productTypeSelect.addEventListener('change', (e) => {
    if (currentMode === 'now') {
        const selectedType = e.target.value;
        
        if (selectedType && subOptionsMap[selectedType]) {
            const options = subOptionsMap[selectedType];
            
            subOptionsDiv.innerHTML = `
                <label>Select ${selectedType} type:</label>
                ${options.map(opt => `
                    <label>
                        <input type="checkbox" class="sub-option" value="${opt.toLowerCase()}"> ${opt}
                    </label>
                `).join('')}
            `;
            
            subOptionsDiv.classList.add('show');
        } else {
            subOptionsDiv.classList.remove('show');
        }
    }
});

// Price range
priceRange.addEventListener('input', (e) => {
    selectedPrice.textContent = `Up to $${e.target.value}`;
});

// Search
searchBtn.addEventListener('click', (e) => {
    e.preventDefault();
    performSearch();
});

searchInput.addEventListener('keypress', (e) => {
    if (e.key === 'Enter') {
        e.preventDefault();
        performSearch();
    }
});

// Filter buttons
applyBtn.addEventListener('click', applyFilters);
clearBtn.addEventListener('click', clearFilters);
sortFilter.addEventListener('change', applySort);

// Mode toggle
modeNowBtn.addEventListener('click', () => setMode('now'));
modeBudgetBtn.addEventListener('click', () => setMode('budget'));

// Recommendations
recommendBtn.addEventListener('click', getRecommendations);

// Cart
cartBtn.addEventListener('click', () => {
    window.location = 'cart.html';
});

/* ===== MODAL EVENT LISTENERS ===== */
if (closeModalBtn) {
    closeModalBtn.addEventListener('click', closeProductModal);
}

if (modalOverlay) {
    modalOverlay.addEventListener('click', (e) => {
        if (e.target === modalOverlay) {
            closeProductModal();
        }
    });
}

document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && modalOverlay?.classList.contains('active')) {
        closeProductModal();
    }
});

/* ===== COLOR FILTER EVENT LISTENERS ===== */
colorFilter.addEventListener('change', (e) => {
    const customContainer = document.getElementById('custom-color-container');
    const customInput = document.getElementById('custom-color-input');
    const customCircle = document.getElementById('custom-color-circle');
    
    if (e.target.value === 'custom') {
        if (customContainer) {
            customContainer.style.display = 'block';
        }
        customInput.value = '#';
        customCircle.style.backgroundColor = '#ddd';
        
        setTimeout(() => {
            customInput.focus();
            customInput.setSelectionRange(customInput.value.length, customInput.value.length);
        }, 10);
    } else {
        if (customContainer) {
            customContainer.style.display = 'none';
        }
        const colorMap = {
            'red': '#FF0000',
            'pink': '#FFC0CB',
            'nude': '#F2D2BD',
            'brown': '#964B00',
            'purple': '#800080',
            'orange': '#FFA500',
            'coral': '#FF7F50'
        };
        customCircle.style.backgroundColor = colorMap[e.target.value] || '#ddd';
    }
});

colorFilter.addEventListener('mousedown', (e) => {
    setTimeout(() => {
        if (colorFilter.value === 'custom') {
            const customContainer = document.getElementById('custom-color-container');
            const customInput = document.getElementById('custom-color-input');
            const customCircle = document.getElementById('custom-color-circle');
            
            if (customContainer) {
                customContainer.style.display = 'block';
            }
            customInput.value = '#';
            customCircle.style.backgroundColor = '#ddd';
            
            setTimeout(() => {
                customInput.focus();
                customInput.setSelectionRange(customInput.value.length, customInput.value.length);
            }, 10);
        }
    }, 100);
});

/* ===== CUSTOM COLOR INPUT HANDLERS ===== */
customColorInput.addEventListener('input', (e) => {
    const customCircle = document.getElementById('custom-color-circle');
    let hex = e.target.value;
    
    if (!hex.startsWith('#')) {
        hex = '#' + hex.replace(/#/g, '');
        e.target.value = hex;
    }
    
    const validHex = '#' + hex.substring(1).replace(/[^0-9A-Fa-f]/g, '');
    if (validHex !== hex) {
        hex = validHex;
        e.target.value = hex;
    }
    
    if (hex.length > 7) {
        hex = hex.substring(0, 7);
        e.target.value = hex;
    }
    
    e.target.setSelectionRange(hex.length, hex.length);
    customCircle.style.backgroundColor = /^#[0-9A-F]{6}$/i.test(hex) ? hex : '#ddd';
});

customColorInput.addEventListener('keydown', (e) => {
    const input = e.target;
    const cursorPos = input.selectionStart;
    
    if (cursorPos <= 1 && (e.key === 'Backspace' || e.key === 'Delete')) {
        e.preventDefault();
    }
    
    if (e.key === '#' && cursorPos !== 0) {
        e.preventDefault();
    }
    
    const allowedKeys = [
        '0', '1', '2', '3', '4', '5', '6', '7', '8', '9',
        'a', 'b', 'c', 'd', 'e', 'f', 'A', 'B', 'C', 'D', 'E', 'F',
        'Backspace', 'Delete', 'ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown',
        'Tab', 'Home', 'End', 'Enter'
    ];
    
    if (cursorPos > 1 && !allowedKeys.includes(e.key) && !e.ctrlKey && !e.metaKey) {
        e.preventDefault();
    }
});

customColorInput.addEventListener('click', (e) => {
    const cursorPos = e.target.selectionStart;
    if (cursorPos <= 1) {
        e.target.setSelectionRange(e.target.value.length, e.target.value.length);
    }
});

customColorInput.addEventListener('focus', (e) => {
    setTimeout(() => {
        e.target.setSelectionRange(e.target.value.length, e.target.value.length);
    }, 10);
});

/* ===== INITIALIZATION ===== */
(async function init() {
    await BFY.boot();
    updateCartCount();

    const clearScoresBtn = document.getElementById('clear-scores-btn');
    if (clearScoresBtn) clearScoresBtn.addEventListener('click', clearScores);

    // Profile and wardrobe are nice-to-have on this page — a failure here must
    // not stop the catalogue from rendering.
    try {
        userProfile = await BFY.store.readProfile();
        wardrobeIds = new Set((await BFY.wardrobe.list()).map(i => String(i.productId)));
    } catch (err) {
        console.warn('[index] profile unavailable:', err.message);
    }

    await fetchProducts();
    updateScoreBar();
})();

// Make functions globally available
window.closeProductModal = closeProductModal;
window.openProductModal = openProductModal;
window.limitBudgetSelections = limitBudgetSelections;