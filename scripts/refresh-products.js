#!/usr/bin/env node
/* ===== REFRESH THE BUNDLED PRODUCT SNAPSHOT =====
 * Run with `npm run snapshot`. Rewrites renderer/data/products-cache.json,
 * which is the third and final fallback in the load order (CLAUDE.md §7).
 *
 * Re-run this once before you record. If the Makeup API is asleep that day,
 * this file is the only thing standing between you and an empty grid.
 */

const fs = require('fs');
const path = require('path');

const API_URL = 'https://makeup-api.herokuapp.com/api/v1/products.json';
const OUT = path.join(__dirname, '..', 'renderer', 'data', 'products-cache.json');

// The API's own field set, minus the ones nothing in the app reads.
const KEEP = [
    'id', 'brand', 'name', 'price', 'price_sign', 'currency',
    'image_link', 'product_link', 'website_link', 'description', 'rating',
    'category', 'product_type', 'tag_list', 'created_at', 'updated_at',
    'product_api_url', 'api_featured_image', 'product_colors'
];

(async () => {
    process.stdout.write('Fetching the full product list… ');

    let products;
    try {
        const response = await fetch(API_URL, { signal: AbortSignal.timeout(60000) });
        if (!response.ok) throw new Error(`HTTP ${response.status}`);
        products = await response.json();
    } catch (err) {
        console.error(`\nCould not reach the API: ${err.message}`);
        console.error(`The existing snapshot at ${OUT} was left untouched.`);
        process.exit(1);
    }

    if (!Array.isArray(products) || !products.length) {
        console.error('\nThe API returned nothing usable. Snapshot left untouched.');
        process.exit(1);
    }

    const slim = products.map(product => {
        const out = {};
        for (const key of KEEP) out[key] = product[key];
        return out;
    });

    fs.mkdirSync(path.dirname(OUT), { recursive: true });
    fs.writeFileSync(OUT, JSON.stringify(slim));

    const megabytes = (fs.statSync(OUT).size / 1048576).toFixed(2);
    const missingRating = slim.filter(p => p.rating == null).length;

    console.log('done.');
    console.log(`  ${slim.length} products written to ${path.relative(process.cwd(), OUT)} (${megabytes} MB)`);
    console.log(`  ${missingRating} of them have no rating — nothing in the app should depend on that field.`);
})();
