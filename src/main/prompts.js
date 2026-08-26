/* ===== BEAUTIFY - PROMPT TEMPLATES =====
 * The wording here is the spec's (CLAUDE.md §5). Keep edits deliberate — the
 * safety clauses (no diagnosis, no critique of features) are not decoration.
 */

const fs = require('fs');
const path = require('path');
const { PROJECT_ROOT } = require('./config');

/* ===== TRENDS (CLAUDE.md §6) ===== */
const TRENDS_FILE = path.join(PROJECT_ROOT, 'renderer', 'data', 'trends.json');

function loadTrends() {
    try {
        const parsed = JSON.parse(fs.readFileSync(TRENDS_FILE, 'utf8'));
        return Array.isArray(parsed.styles) ? parsed.styles : [];
    } catch (err) {
        console.error('[prompts] trends.json unreadable:', err.message);
        return [];
    }
}

function trendVocabulary() {
    const styles = loadTrends();
    if (!styles.length) return '';
    return 'Trend vocabulary the user may use as shorthand:\n' +
        styles.map(s => `- ${s.term}: ${s.desc}`).join('\n');
}

/* ===== FACE ANALYSIS (CLAUDE.md §5) ===== */
const FACE_ANALYSIS = `You are a cosmetics colour-matching assistant. You are given four photographs of the
same person: a white-balance reference frame, a front view, a left profile, and a right profile.

Return ONLY valid JSON, no markdown fences, matching this schema:
{
  "monkToneLevel": <integer 1-10>,
  "undertone": "warm" | "cool" | "neutral" | "olive",
  "undertoneConfidence": "low" | "medium" | "high",
  "faceShape": "oval" | "round" | "square" | "heart" | "oblong" | "diamond",
  "observations": [<up to 4 short strings describing VISIBLE characteristics>],
  "lightingQuality": "good" | "acceptable" | "poor",
  "lightingIssue": <string or null>
}

Rules:
- monkToneLevel refers to the Monk Skin Tone Scale, 1 lightest to 10 deepest.
- Judge undertone from the cheek and jaw area, not the forehead (forehead is often
  redder) and not the hands.
- Use the profile views to judge cheekbone projection and jaw angle for faceShape.
- observations must describe what is visible only (e.g. "shine across the T-zone",
  "redness around the nose"). Do NOT name or diagnose any medical or dermatological
  condition. Do not use words like acne, rosacea, eczema, melasma.
- If lighting is poor enough that colour judgement is unreliable, set
  undertoneConfidence to "low" and explain in lightingIssue.
- Do not comment on attractiveness or on facial features as flaws.`;

/* ===== PROFILE SUMMARY =====
 * One renderer-agnostic description of the user, reused by chat, scoring and
 * the makeup review so all three reason from identical facts.
 */
const MST_HEX = {
    1: '#f6ede4', 2: '#f3e7db', 3: '#f7ead0', 4: '#eadaba', 5: '#d7bd96',
    6: '#a07e56', 7: '#825c43', 8: '#604134', 9: '#3a312a', 10: '#292420'
};

function activeAnalysis(profile) {
    if (!profile || !profile.activeScanId) return null;
    const scan = (profile.scans || []).find(s => s.scanId === profile.activeScanId);
    return scan ? scan.analysis : null;
}

function describeProfile(profile) {
    const analysis = activeAnalysis(profile);
    const prefs = profile?.preferences || {};
    const lines = [];

    if (analysis) {
        const hex = analysis.monkToneHex || MST_HEX[analysis.monkToneLevel] || 'unknown';
        lines.push(`- Skin tone: Monk level ${analysis.monkToneLevel} (${hex})`);
        lines.push(`- Undertone: ${analysis.undertone || 'unknown'}`);
    } else {
        lines.push('- Skin tone: not scanned yet');
        lines.push('- Undertone: not scanned yet');
    }

    const skinType = profile?.skinType || 'not stated';
    lines.push(`- Skin type: ${skinType}${profile?.sensitive ? ', sensitive' : ''}`);
    lines.push(`- Face shape: ${analysis?.faceShape || 'not scanned yet'}`);

    const finish = (prefs.finish || []).join(', ') || 'no stated finish';
    const coverage = prefs.coverage || 'no stated';
    const styles = (prefs.styles || []).join(', ') || 'none stated';
    const avoid = (prefs.avoid || []).join(', ') || 'nothing stated';
    lines.push(`- Preferences: ${finish}, ${coverage} coverage, styles: ${styles}, avoiding: ${avoid}`);
    lines.push(`- Budget: around $${prefs.budgetPerItem ?? 50} per item`);

    if (analysis?.observations?.length) {
        lines.push(`- Noted at scan time: ${analysis.observations.join('; ')}`);
    }

    return lines.join('\n');
}

/* ===== PRODUCT SERIALISATION =====
 * Only the fields the model needs. Descriptions get truncated: a thousand
 * products of marketing copy blows the context and buys nothing.
 */
function serializeProducts(products, descriptionLimit = 260) {
    return (products || []).map(p => ({
        productId: p.id,
        name: p.name,
        brand: p.brand,
        type: p.product_type,
        price: p.price,
        description: typeof p.description === 'string'
            ? p.description.replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ').trim().slice(0, descriptionLimit)
            : '',
        tags: p.tag_list || [],
        colors: (p.product_colors || []).slice(0, 8).map(c => c.colour_name).filter(Boolean)
    }));
}

/* ===== CHAT ASSISTANT (CLAUDE.md §5) ===== */
function chatSystemInstruction({ profile, products, hasScan }) {
    const trends = trendVocabulary();

    let text = `You are Beautify's in-app beauty assistant.

The user's beauty profile:
${describeProfile(profile)}

Available products (name, brand, type, price, description, tags):
${JSON.stringify(serializeProducts(products))}

Answer the user's question using this profile. Recommend from the available products
only — never invent a product. When you recommend, briefly say WHY it suits this
specific profile (reference their undertone, skin type, or stated preference).
Keep answers under 120 words unless asked for detail.

When you name a product from the list, write it exactly as
[[product:<productId>]] immediately after the product name, so the app can link it.
Never use that marker for a product that is not in the list above.`;

    if (trends) text += `\n\n${trends}`;

    if (!hasScan) {
        // CLAUDE.md §5 — offer, never stonewall.
        text += `

IMPORTANT: this user has NOT completed a face scan yet, so their skin tone,
undertone and face shape are unknown. Answer their question generally and
usefully anyway. Then, in one short closing sentence, mention that you can be far
more specific about shade matching once they run a face scan. Do not refuse to
answer, do not repeat the offer more than once, and never make the scan sound
mandatory.`;
    }

    text += `

Never diagnose skin or medical conditions and never use clinical terms such as
acne, rosacea, eczema or melasma. Never comment on the user's appearance as a
flaw.`;

    return text;
}

/* ===== SUITABILITY SCORING (CLAUDE.md §5) ===== */
function scoringPrompt({ profile, products }) {
    return `The user's beauty profile:
${describeProfile(profile)}

For each product below, return a suitability score 0-100 for this user and a
reason of at most 12 words.

Score on: shade/undertone compatibility, suitability for their skin type,
match to their stated finish and coverage preferences, and price fit.

The \`rating\` field is frequently null in this dataset — do not penalise a product
for a missing rating. Judge from description and tags.

Return ONLY a JSON array: [{"productId": n, "score": n, "reason": "..."}]

Products:
${JSON.stringify(serializeProducts(products, 200))}`;
}

/* ===== HOW'S MY MAKEUP (CLAUDE.md §5) ===== */
function makeupReviewPrompt({ profile, question }) {
    const prefs = profile?.preferences || {};
    const trends = trendVocabulary();

    let text = `The user is wearing makeup in this photo. Their profile:
${describeProfile(profile)}

Their stated preferences: finish ${(prefs.finish || []).join(', ') || 'unstated'}, `
        + `${prefs.coverage || 'unstated'} coverage, styles they like: `
        + `${(prefs.styles || []).join(', ') || 'none stated'}, avoiding: `
        + `${(prefs.avoid || []).join(', ') || 'nothing stated'}.

Respond in two parts:
1. What's working — be specific and genuine, name actual techniques you can see
   (blend, shade match, placement, finish, colour harmony).
2. Only if the user asked for improvement: one or two suggestions, framed as
   options to try, aligned with their stated preferences.

Critique the MAKEUP, never the person's face or features. Never suggest that any
facial feature needs fixing, minimising, or correcting.

If what they are wearing matches a style they have previously said they like,
say so — connect it to their stated preference by name.`;

    if (trends) text += `\n\n${trends}`;

    text += `\n\nThe user says: ${question && question.trim() ? question.trim() : '(no question — they just want your read on the look)'}`;

    return text;
}

/* ===== CHAT TITLE ===== */
function titlePrompt(firstMessage) {
    return `Summarise this in 3-5 words as a chat title. Return the title only, `
        + `no quotes, no punctuation at the end.\n\n${String(firstMessage).slice(0, 500)}`;
}

module.exports = {
    FACE_ANALYSIS,
    MST_HEX,
    activeAnalysis,
    describeProfile,
    serializeProducts,
    chatSystemInstruction,
    scoringPrompt,
    makeupReviewPrompt,
    titlePrompt,
    loadTrends,
    trendVocabulary
};
