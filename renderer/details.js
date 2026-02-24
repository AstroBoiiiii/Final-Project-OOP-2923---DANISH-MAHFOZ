/* ===== BEAUTIFY - PRODUCT DETAILS ===== */
/* Note: This script runs inside an iframe modal */

/* ===== STATE MANAGEMENT ===== */
let currentProduct = null;
let cart = JSON.parse(localStorage.getItem('cart')) || [];

/* ===== DOM ELEMENTS ===== */
const detailsContainer = document.getElementById('product-details-container');

/* ===== CART FUNCTIONS ===== */
function updateCartCount() {
    // Update cart count in parent page (index.html)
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

/* ===== DATA FETCHING ===== */
async function fetchProductDetails(productId) {
    try {
        const response = await fetch(`http://makeup-api.herokuapp.com/api/v1/products/${productId}.json`);
        
        if (!response.ok) {
            throw new Error('Product not found');
        }
        
        currentProduct = await response.json();
        displayProductDetails(currentProduct);
    } catch (error) {
        showError('Product not found', 'The product you\'re looking for doesn\'t exist or couldn\'t be loaded.');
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
            <img src="${getProductImage(product)}" 
                 alt="${product.name}"
                 onerror="this.src='https://via.placeholder.com/400/e83e8c/ffffff?text=✨'">
        </div>
        <div class="product-info">
            <h1>${product.name}</h1>
            <p class="brand">${product.brand || 'Unknown Brand'}</p>
            <p class="price">$${product.price || 'N/A'}</p>
            
            ${ratingHtml}
            
            <div class="description">
                <h3>Description</h3>
                <p>${description}</p>
            </div>
            
            ${renderProductMeta(product)}
            
            ${colorsHtml}
            
            ${buttonsHtml}
            
            <button class="add-to-cart-large" id="details-add-to-cart">Add to Cart</button>
        </div>
    `;

    attachAddToCartListener(product);
}

function getProductImage(product) {
    return product.api_featured_image 
        ? 'https:' + product.api_featured_image 
        : (product.image_link || 'https://via.placeholder.com/400');
}

function formatDescription(description) {
    return description 
        ? description.replace(/<[^>]*>/g, '') 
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
                    const hexValue = color.hex_value || '#ddd';
                    return `<div class="color-swatch" style="background-color: ${hexValue};" title="${colorName}"></div>`;
                }).join('')}
            </div>
        </div>
    `;
}

function getRatingHtml(rating) {
    if (rating) {
        const fullStars = Math.floor(rating);
        const hasHalfStar = rating % 1 >= 0.5;
        const stars = '★'.repeat(fullStars) + (hasHalfStar ? '½' : '');
        return `
            <div class="rating">
                Rating: ${stars} (${rating}/5)
            </div>
        `;
    }
    
    return `
        <div class="rating">
            Rating: None
        </div>
    `;
}

function renderProductMeta(product) {
    return `
        <div class="product-meta">
            <p><strong>Product Type:</strong> ${product.product_type || 'N/A'}</p>
            <p><strong>Category:</strong> ${product.category || 'N/A'}</p>
            ${product.brand ? `<p><strong>Brand:</strong> ${product.brand}</p>` : ''}
            ${product.tag_list && product.tag_list.length > 0 ? 
                `<p><strong>Tags:</strong> ${product.tag_list.join(', ')}</p>` : ''}
        </div>
    `;
}

function getButtonsHtml(product) {
    const productLink = product.product_link;
    const brandLink = product.website_link || product.brand?.website_link;
    
    if (!productLink && !brandLink) return '';
    
    let buttonsHtml = '<div class="product-buttons">';
    
    if (productLink) {
        buttonsHtml += `
            <a href="${productLink}" target="_blank" rel="noopener noreferrer" class="product-link-btn">
                🔗 View Product
            </a>
        `;
    }
    
    if (brandLink) {
        buttonsHtml += `
            <a href="${brandLink}" target="_blank" rel="noopener noreferrer" class="brand-link-btn">
                🌐 Visit Brand
            </a>
        `;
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
        
        // Visual feedback
        addToCartBtn.textContent = '✓ Added to Cart!';
        addToCartBtn.classList.add('added');
        
        setTimeout(() => {
            addToCartBtn.textContent = 'Add to Cart';
            addToCartBtn.classList.remove('added');
        }, 2000);
    });
}

function showError(title, message) {
    detailsContainer.innerHTML = `
        <div class="error-details">
            <h2>${title}</h2>
            <p>${message}</p>
        </div>
    `;
}

/* ===== INITIALIZATION ===== */
const productId = getProductIdFromUrl();

if (productId) {
    fetchProductDetails(productId);
} else {
    showError('No product selected', 'Please select a product to view details.');
}