/* ===== BEAUTIFY - PRODUCT DETAILS ===== */
/* Runs inside the product modal's iframe on Browse, Cart, Wardrobe and Chat. */

/* ===== STATE MANAGEMENT ===== */
let currentProduct = null;
let cart = JSON.parse(localStorage.getItem('cart')) || [];
let inWardrobe = false;

/* ===== DOM ELEMENTS ===== */
const detailsContainer = document.getElementById('product-details-container');

/* ===== CART FUNCTIONS ===== */
function updateCartCount() {
    // Keep the host page's badge in step — this page lives in an iframe.
    const parentCartCount = window.parent.document.getElementById('cart-count');
    if (parentCartCount) {
        parentCartCount.textContent = cart.length;
    }
    localStorage.setItem('cart', JSON.stringify(cart));
}

/* ===== URL PARAMETERS ===== */
function getProductIdFromUrl() {
    const urlParams = new URLSearchParams(window.location.search);
    return urlParams.get('id');
}

/* ===== DATA =====
 * Resolved from the shared catalogue (live -> localStorage -> bundled snapshot)
 * rather than a per-product API call, so a sleeping Heroku dyno cannot make the
 * modal fail mid-demo (CLAUDE.md §7).
 */
async function loadProduct(productId) {
    try {
        currentProduct = await BeautifyProducts.byId(productId);

        if (!currentProduct) {
            showError('Product not found', 'That product is not in the catalogue this app has loaded.');
            return;
        }

        inWardrobe = await BFY.wardrobe.has(productId).catch(() => false);
        displayProductDetails(currentProduct);

    } catch (error) {
        showError('Could not load this product', error.message || 'Try closing and reopening the product.');
    }
}

/* ===== DISPLAY FUNCTIONS ===== */
function displayProductDetails(product) {
    const description = formatDescription(product.description);
    const colorsHtml = getColorsHtml(product.product_colors);
    const ratingHtml = getRatingHtml(product.rating);
    const buttonsHtml = getButtonsHtml(product);

    detailsContainer.innerHTML = `
        <div class="product-image">
            <img src="${BFY.escapeHtml(BFY.productImage(product, 400))}"
                 alt="${BFY.escapeHtml(product.name)}"
                 data-fallback="${BFY.escapeHtml(BFY.placeholderImage(400))}">
        </div>
        <div class="product-info">
            <h1>${BFY.escapeHtml(product.name)}</h1>
            <p class="brand">${BFY.escapeHtml(product.brand || 'Unknown Brand')}</p>
            <p class="price">${BFY.escapeHtml(BFY.priceLabel(product.price))}</p>

            ${ratingHtml}

            <div class="description">
                <h3>Description</h3>
                <p>${BFY.escapeHtml(description)}</p>
            </div>

            ${renderProductMeta(product)}

            ${colorsHtml}

            ${buttonsHtml}

            <div class="btn-row" style="margin-top:8px">
                <button class="add-to-cart-large" id="details-add-to-cart" style="max-width:220px">Add to Cart</button>
                <button class="btn btn-ghost" id="details-wardrobe">
                    ${inWardrobe ? '✓ In your wardrobe' : '👝 Add to wardrobe'}
                </button>
            </div>
        </div>
    `;

    attachAddToCartListener(product);
    attachWardrobeListener(product);
}

function formatDescription(description) {
    return description
        ? description.replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ').trim()
        : 'No description available for this product.';
}

function getColorsHtml(colors) {
    if (!colors || colors.length === 0) return '';

    return `
        <div class="product-meta">
            <p><strong>Available Colors:</strong></p>
            <div class="colors-grid">
                ${colors.map(color => {
                    const colorName = color.colour_name || '';
                    const hexValue = /^#[0-9a-f]{3,8}$/i.test(color.hex_value || '') ? color.hex_value : '#ddd';
                    return `<div class="color-swatch" style="background-color: ${hexValue};"
                                 title="${BFY.escapeHtml(colorName)}"></div>`;
                }).join('')}
            </div>
        </div>
    `;
}

function getRatingHtml(rating) {
    // The API's rating is null for well over half the catalogue — say so plainly
    // rather than implying a zero (CLAUDE.md §7).
    if (rating) {
        const fullStars = Math.floor(rating);
        const hasHalfStar = rating % 1 >= 0.5;
        const stars = '★'.repeat(fullStars) + (hasHalfStar ? '½' : '');
        return `<div class="rating">Rating: ${stars} (${rating}/5)</div>`;
    }

    return `<div class="rating" style="color:#aaa">No rating in this dataset</div>`;
}

function renderProductMeta(product) {
    return `
        <div class="product-meta">
            <p><strong>Product Type:</strong> ${BFY.escapeHtml(BFY.prettyType(product.product_type))}</p>
            <p><strong>Category:</strong> ${BFY.escapeHtml(product.category || 'N/A')}</p>
            ${product.brand ? `<p><strong>Brand:</strong> ${BFY.escapeHtml(product.brand)}</p>` : ''}
            ${product.tag_list && product.tag_list.length > 0
                ? `<p><strong>Tags:</strong> ${BFY.escapeHtml(product.tag_list.join(', '))}</p>` : ''}
        </div>
    `;
}

function getButtonsHtml(product) {
    const productLink = product.product_link;
    const brandLink = product.website_link;

    if (!productLink && !brandLink) return '';

    let buttonsHtml = '<div class="product-buttons">';

    if (productLink) {
        buttonsHtml += `<a href="${BFY.escapeHtml(productLink)}" class="product-link-btn">🔗 View Product</a>`;
    }
    if (brandLink) {
        buttonsHtml += `<a href="${BFY.escapeHtml(brandLink)}" class="brand-link-btn">🌐 Visit Brand</a>`;
    }

    buttonsHtml += '</div>';
    return buttonsHtml;
}

function attachAddToCartListener(product) {
    const addToCartBtn = document.getElementById('details-add-to-cart');
    if (!addToCartBtn) return;

    addToCartBtn.addEventListener('click', () => {
        cart.push(product);
        updateCartCount();

        addToCartBtn.textContent = '✓ Added to Cart!';
        addToCartBtn.classList.add('added');

        setTimeout(() => {
            addToCartBtn.textContent = 'Add to Cart';
            addToCartBtn.classList.remove('added');
        }, 2000);
    });
}

function attachWardrobeListener(product) {
    const button = document.getElementById('details-wardrobe');
    if (!button) return;

    button.addEventListener('click', async () => {
        button.disabled = true;
        try {
            if (inWardrobe) {
                await BFY.wardrobe.remove(product.id);
                inWardrobe = false;
                button.textContent = '👝 Add to wardrobe';
            } else {
                await BFY.wardrobe.add(product.id);
                inWardrobe = true;
                button.textContent = '✓ In your wardrobe';
            }
        } catch (err) {
            button.textContent = BFY.errorMessage(err).slice(0, 60);
        } finally {
            button.disabled = false;
        }
    });
}

function showError(title, message) {
    detailsContainer.innerHTML = `
        <div class="error-details">
            <h2>${BFY.escapeHtml(title)}</h2>
            <p>${BFY.escapeHtml(message)}</p>
        </div>
    `;
}

/* ===== INITIALIZATION ===== */
(async function init() {
    // No nav bar inside the modal, but we still want image fallbacks and the
    // external-link handler.
    await BFY.boot({ nav: false });

    const productId = getProductIdFromUrl();
    if (productId) {
        await loadProduct(productId);
    } else {
        showError('No product selected', 'Please select a product to view details.');
    }
})();
