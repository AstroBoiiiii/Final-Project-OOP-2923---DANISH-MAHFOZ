/* ===== BEAUTIFY - SHOPPING CART ===== */

/* ===== STATE MANAGEMENT ===== */
let cart = [];
let quantities = {};
let selectedItems = new Set(); // Track selected item indices

/* ===== DOM ELEMENTS ===== */
const searchInput = document.getElementById('search-input');
const searchBtn = document.getElementById('search-btn');
const cartBtn = document.getElementById('cart-btn');
const cartCount = document.getElementById('cart-count');
const cartContent = document.getElementById('cart-content');

// Modal elements
const modalOverlay = document.getElementById('product-modal');
const modalIframe = document.getElementById('product-iframe');
const closeModalBtn = document.getElementById('close-modal');

/* ===== CART DATA MANAGEMENT ===== */
function loadCart() {
    cart = JSON.parse(localStorage.getItem('cart')) || [];
    updateQuantities();
    selectedItems.clear();
    updateCartCount();
    displayCart();
}

function updateQuantities() {
    quantities = {};
    cart.forEach(item => {
        const key = item.id;
        quantities[key] = (quantities[key] || 0) + 1;
    });
}

function saveCart() {
    // Reconstruct cart array from quantities
    const uniqueItems = [...new Set(cart.map(item => item.id))];
    const newCart = [];
    
    uniqueItems.forEach(id => {
        const originalItem = cart.find(item => item.id === id);
        const qty = quantities[id] || 0;
        for (let i = 0; i < qty; i++) {
            newCart.push(originalItem);
        }
    });
    
    cart = newCart;
    localStorage.setItem('cart', JSON.stringify(cart));
}

/* ===== CART UI FUNCTIONS ===== */
function updateCartCount() {
    const totalItems = Object.values(quantities).reduce((sum, qty) => sum + qty, 0);
    cartCount.textContent = totalItems;
}

function getUniqueItems() {
    const itemMap = new Map();
    cart.forEach(item => {
        if (!itemMap.has(item.id)) {
            itemMap.set(item.id, {
                ...item,
                quantity: 1
            });
        } else {
            itemMap.get(item.id).quantity++;
        }
    });
    return Array.from(itemMap.values());
}

function getSelectedTotal() {
    const cartItems = getUniqueItems();
    let total = 0;
    selectedItems.forEach(index => {
        if (cartItems[index]) {
            total += (parseFloat(cartItems[index].price) || 0) * cartItems[index].quantity;
        }
    });
    return total;
}

/* ===== ITEM SELECTION ===== */
window.toggleSelection = function(index) {
    if (selectedItems.has(index)) {
        selectedItems.delete(index);
    } else {
        selectedItems.add(index);
    }
    displayCart();
}

window.toggleSelectAll = function() {
    const cartItems = getUniqueItems();
    if (selectedItems.size === cartItems.length) {
        selectedItems.clear();
    } else {
        cartItems.forEach((_, index) => selectedItems.add(index));
    }
    displayCart();
}

/* ===== CART DISPLAY ===== */
function displayCart() {
    if (cart.length === 0) {
        showEmptyCart();
        return;
    }
    
    const cartItems = getUniqueItems();
    const selectedTotal = getSelectedTotal();
    const allSelected = selectedItems.size === cartItems.length && cartItems.length > 0;
    
    cartContent.innerHTML = `
        <div class="cart-content">
            <div class="cart-items-section">
                ${renderSelectAllBar(cartItems.length, allSelected)}
                <div id="cart-items-list">
                    ${cartItems.map((item, index) => renderCartItem(item, index)).join('')}
                </div>
                <button class="clear-cart-btn" onclick="clearCart()">Clear Cart</button>
            </div>
            
            <div class="cart-summary-section">
                <h2>Order Summary</h2>
                ${renderOrderSummary(selectedItems.size, selectedTotal)}
            </div>
        </div>
    `;

    attachCartItemListeners();
}

function showEmptyCart() {
    cartContent.innerHTML = `
        <div class="empty-cart">
            <h2>Your cart is empty</h2>
            <p>Looks like you haven't added any products yet.</p>
            <a href="index.html" class="shop-now-btn">Shop Now</a>
        </div>
    `;
}

function renderSelectAllBar(itemCount, allSelected) {
    return `
        <div class="select-all-bar">
            <label>
                <input type="checkbox" ${allSelected ? 'checked' : ''} onchange="toggleSelectAll()">
                Select All
            </label>
            <span class="selected-count">${selectedItems.size} of ${itemCount} selected</span>
        </div>
    `;
}

function renderCartItem(item, index) {
    const itemTotal = ((parseFloat(item.price) || 0) * item.quantity).toFixed(2);
    // Inline SVG fallback rather than a placeholder service — this app has to
    // survive being demoed without a network.
    const imageUrl = BFY.productImage(item, 100);

    return `
        <div class="cart-item" data-product-id="${item.id}">
            <div class="item-select">
                <input type="checkbox"
                    ${selectedItems.has(index) ? 'checked' : ''}
                    onchange="toggleSelection(${index})">
            </div>

            <img src="${BFY.escapeHtml(imageUrl)}"
                 alt="${BFY.escapeHtml(item.name)}"
                 class="cart-item-image"
                 data-fallback="${BFY.escapeHtml(BFY.placeholderImage(100))}">

            <div class="cart-item-details">
                <div class="cart-item-name">${BFY.escapeHtml(item.name)}</div>
                <div class="cart-item-brand">${BFY.escapeHtml(item.brand || 'Unknown Brand')}</div>
                <div class="cart-item-price">$${itemTotal}</div>
                
                <div class="cart-item-actions">
                    <div class="quantity-control">
                        <button class="quantity-btn" onclick="updateQuantity(${item.id}, 'decrease', event)">−</button>
                        <span class="quantity-value">${item.quantity}</span>
                        <button class="quantity-btn" onclick="updateQuantity(${item.id}, 'increase', event)">+</button>
                    </div>
                    <button class="remove-btn" onclick="removeItem(${item.id}, event)">Remove</button>
                </div>
            </div>
        </div>
    `;
}

function renderOrderSummary(selectedCount, selectedTotal) {
    return `
        <div class="summary-row selected-items">
            <span>Selected Items</span>
            <span>${selectedCount}</span>
        </div>
        
        <div class="summary-row">
            <span>Subtotal (selected)</span>
            <span>$${selectedTotal.toFixed(2)}</span>
        </div>
        
        <div class="summary-row total">
            <span>Total</span>
            <span>$${selectedTotal.toFixed(2)}</span>
        </div>
        
        <button class="checkout-btn" onclick="checkout()" ${selectedCount === 0 ? 'disabled' : ''}>
            Checkout (${selectedCount} items)
        </button>
        
        <p style="color: #777; font-size: 12px; margin-top: 10px; text-align: center;">
            Only selected items will be checked out
        </p>
    `;
}

function attachCartItemListeners() {
    document.querySelectorAll('.cart-item').forEach(card => {
        const productId = card.dataset.productId;
        
        card.addEventListener('click', (e) => {
            if (!isInteractiveElement(e.target)) {
                window.openProductModal(productId);
            }
        });
        
        const productImage = card.querySelector('.cart-item-image');
        if (productImage) {
            productImage.addEventListener('click', (e) => {
                e.stopPropagation();
                window.openProductModal(productId);
            });
        }
    });
}

function isInteractiveElement(element) {
    return element.classList.contains('quantity-btn') || 
           element.classList.contains('remove-btn') ||
           element.closest('.item-select') ||
           element.closest('.quantity-control');
}

/* ===== ITEM ACTIONS ===== */
window.updateQuantity = function(productId, action, event) {
    if (event) event.stopPropagation();
    
    const item = cart.find(item => item.id === productId);
    if (!item) return;
    
    if (action === 'increase') {
        cart.push(item);
    } else if (action === 'decrease') {
        const index = cart.findIndex(item => item.id === productId);
        if (index !== -1) {
            cart.splice(index, 1);
        }
    }
    
    updateQuantities();
    saveCart();
    updateCartCount();
    updateSelectionAfterChange();
    displayCart();
};

window.removeItem = function(productId, event) {
    if (event) event.stopPropagation();
    
    cart = cart.filter(item => item.id !== productId);
    delete quantities[productId];
    
    saveCart();
    updateCartCount();
    selectedItems.clear();
    displayCart();
};

window.clearCart = function() {
    if (confirm('Are you sure you want to clear your cart?')) {
        cart = [];
        quantities = {};
        selectedItems.clear();
        saveCart();
        updateCartCount();
        displayCart();
    }
};

function updateSelectionAfterChange() {
    const cartItems = getUniqueItems();
    const validSelections = new Set();
    selectedItems.forEach(index => {
        if (index < cartItems.length) validSelections.add(index);
    });
    selectedItems = validSelections;
}

/* ===== CHECKOUT ===== */
window.checkout = function() {
    if (selectedItems.size === 0) {
        alert('Please select items to checkout!');
        return;
    }
    
    const cartItems = getUniqueItems();
    let total = 0;
    
    selectedItems.forEach(index => {
        if (cartItems[index]) {
            total += (parseFloat(cartItems[index].price) || 0) * cartItems[index].quantity;
        }
    });
    
    alert(`Thank you for shopping with Beautify!\n\nOrder Summary:\nSelected Items: ${selectedItems.size}\nTotal Amount: $${total.toFixed(2)}\n\nThis is a demo - checkout is not implemented.`);
};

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

/* ===== SEARCH FUNCTIONALITY ===== */
function performSearch() {
    const searchTerm = searchInput.value.trim();
    if (searchTerm) {
        window.location = `index.html?search=${encodeURIComponent(searchTerm)}`;
    }
}

/* ===== EVENT LISTENERS ===== */
searchBtn.addEventListener('click', performSearch);

searchInput.addEventListener('keypress', (e) => {
    if (e.key === 'Enter') {
        e.preventDefault();
        performSearch();
    }
});

cartBtn.addEventListener('click', () => {
    window.scrollTo({ top: 0, behavior: 'smooth' });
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

/* ===== EXPOSE GLOBALLY ===== */
window.openProductModal = openProductModal;

/* ===== INITIALIZE ===== */
BFY.boot().then(loadCart);