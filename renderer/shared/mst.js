/* ===== MONK SKIN TONE SCALE =====
 * Open-sourced by Google, developed by Dr. Ellis Monk (Harvard).
 * Used instead of Fitzpatrick: Fitzpatrick was built in 1975 to predict UV
 * tolerance, not to describe colour, and is poorly predictive of skin tone in
 * computer-vision contexts (CLAUDE.md §1).
 */

window.MST = [
    { level: 1,  hex: '#f6ede4' },
    { level: 2,  hex: '#f3e7db' },
    { level: 3,  hex: '#f7ead0' },
    { level: 4,  hex: '#eadaba' },
    { level: 5,  hex: '#d7bd96' },
    { level: 6,  hex: '#a07e56' },
    { level: 7,  hex: '#825c43' },
    { level: 8,  hex: '#604134' },
    { level: 9,  hex: '#3a312a' },
    { level: 10, hex: '#292420' }
];

window.MST_HEX = (level) => (window.MST.find(m => m.level === Number(level)) || {}).hex || '#d7bd96';

/* ===== DOMAIN VOCABULARY (CLAUDE.md §1) ===== */
window.UNDERTONES = {
    warm: 'Golden, peachy or yellow cast. Gold jewellery tends to flatter.',
    cool: 'Pink, red or blue cast. Silver jewellery tends to flatter.',
    neutral: 'Balanced — neither clearly warm nor clearly cool.',
    olive: 'A slight green or grey cast. Often mistaken for warm.'
};

window.FACE_SHAPES = ['oval', 'round', 'square', 'heart', 'oblong', 'diamond'];

// Skin type is a questionnaire answer, never a camera reading.
window.SKIN_TYPES = {
    dry: 'Feels tight, can flake, drinks up product.',
    oily: 'Shine across the whole face, makeup slides.',
    combination: 'Shine on the T-zone only, normal or dry cheeks.',
    normal: 'Comfortable most of the day, no strong shine or tightness.'
};

/* ===== UNDERTONE CONFIRMATION QUESTIONS (CLAUDE.md §1) =====
 * Run when the scan's undertoneConfidence is low or medium.
 */
window.UNDERTONE_QUESTIONS = [
    {
        id: 'vein_test',
        question: 'Look at the veins on your inner wrist in daylight. What colour are they?',
        options: [
            { label: 'Greenish', value: 'warm' },
            { label: 'Blue or purple', value: 'cool' },
            { label: "Can't tell / a mix", value: 'neutral' }
        ]
    },
    {
        id: 'jewellery_test',
        question: 'Which jewellery suits you better?',
        options: [
            { label: 'Gold', value: 'warm' },
            { label: 'Silver', value: 'cool' },
            { label: 'Both look fine', value: 'neutral' }
        ]
    },
    {
        id: 'fabric_test',
        question: 'Hold pure white fabric next to your bare face, then cream. Which flatters you more?',
        options: [
            { label: 'Pure white', value: 'warm' },
            { label: 'Cream', value: 'cool' },
            { label: 'Equal', value: 'neutral' }
        ]
    },
    {
        id: 'muddy_test',
        // Olive reads slightly green/grey and is routinely mis-called warm.
        question: 'Does a yellow-toned foundation ever make you look muddy or sallow?',
        options: [
            { label: 'Yes, often', value: 'olive' },
            { label: 'No', value: null },
            { label: "Haven't tried", value: null }
        ]
    }
];

/* ===== SKIN TYPE QUESTIONNAIRE (CLAUDE.md §1) ===== */
window.SKIN_TYPE_QUESTIONS = [
    {
        id: 'after_wash',
        question: 'Two hours after washing, your face feels:',
        options: [
            { label: 'Tight', value: 'dry' },
            { label: 'Normal', value: 'normal' },
            { label: 'Shiny all over', value: 'oily' },
            { label: 'Shiny only on forehead + nose', value: 'combination' }
        ]
    },
    {
        id: 'pores',
        question: 'Visible pores:',
        options: [
            { label: 'Barely visible', value: 'dry' },
            { label: 'Small', value: 'normal' },
            { label: 'Noticeable on T-zone', value: 'combination' },
            { label: 'Noticeable everywhere', value: 'oily' }
        ]
    },
    {
        id: 'midday',
        question: 'By midday your makeup:',
        options: [
            { label: 'Stays put', value: 'normal' },
            { label: 'Slides on the T-zone', value: 'combination' },
            { label: 'Goes patchy and dry', value: 'dry' },
            { label: 'Both patchy and slippery', value: 'combination' }
        ]
    },
    {
        id: 'stinging',
        question: 'New products often sting or redden your skin:',
        // This one sets the `sensitive` flag — it stacks, it is not a fifth type.
        options: [
            { label: 'Yes', value: 'sensitive:yes' },
            { label: 'Sometimes', value: 'sensitive:sometimes' },
            { label: 'No', value: 'sensitive:no' }
        ]
    },
    {
        id: 'aircon',
        question: 'In dry, air-conditioned rooms your skin:',
        options: [
            { label: 'Flakes', value: 'dry' },
            { label: 'Feels fine', value: 'normal' },
            { label: 'Gets oilier', value: 'oily' }
        ]
    }
];

/**
 * Tally the questionnaire. Sensitivity is a separate flag that stacks on top of
 * the winning type rather than replacing it (CLAUDE.md §1).
 */
window.scoreSkinType = function (answers) {
    const tally = { dry: 0, oily: 0, combination: 0, normal: 0 };
    let sensitive = false;

    Object.values(answers || {}).forEach(value => {
        if (typeof value !== 'string') return;
        if (value.startsWith('sensitive:')) {
            sensitive = value === 'sensitive:yes' || value === 'sensitive:sometimes';
            return;
        }
        if (tally[value] !== undefined) tally[value]++;
    });

    const answered = Object.values(tally).reduce((a, b) => a + b, 0);
    if (!answered) return { skinType: null, sensitive };

    const skinType = Object.keys(tally).reduce((best, key) => (tally[key] > tally[best] ? key : best), 'normal');
    return { skinType, sensitive, tally };
};

/**
 * Resolve undertone from the confirmation answers, used when the scan is not
 * confident on its own.
 */
window.scoreUndertone = function (answers) {
    const tally = { warm: 0, cool: 0, neutral: 0, olive: 0 };

    Object.values(answers || {}).forEach(value => {
        if (value && tally[value] !== undefined) tally[value]++;
    });

    // An explicit "yellow foundation looks muddy" answer outranks the rest —
    // that is the olive tell (CLAUDE.md §1).
    if (tally.olive > 0) return { undertone: 'olive', tally };

    const answered = Object.values(tally).reduce((a, b) => a + b, 0);
    if (!answered) return { undertone: null, tally };

    const undertone = Object.keys(tally).reduce((best, key) => (tally[key] > tally[best] ? key : best), 'neutral');
    return { undertone, tally };
};
