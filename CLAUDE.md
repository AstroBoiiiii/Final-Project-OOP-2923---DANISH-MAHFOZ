# Beautify — Build Spec (B-VIC 2026 Upgrade)

Target: Electron desktop app, existing codebase (index.html / cart.html / details.html + main.js with contextIsolation).
Constraint: video recording in ~4 days. Build order below is sorted by demo risk, not by feature size.

---

## 0. Build order

**Tier 1 — must be live and working on camera. Build first.**
1. Gemini IPC bridge (main process, key never in renderer)
2. Face capture: 3-angle scan + lighting guide + white-balance reference frame
3. Skin analysis: tone (Monk scale), undertone, face shape → written to profile
4. Post-scan questionnaire (skin type — this cannot come from the photo)
5. AI Chat Assistant grounded in the saved profile
6. Existing browse / filter / cart CRUD (already built — just don't break it)

**Tier 2 — must exist and look right, thin logic acceptable.**
7. "How's My Makeup" (single-angle capture + chat panel underneath)
8. Suitability scoring on visible products
9. Wardrobe (add owned products, favourite, note)
10. Chat history with dates + renameable titles
11. Profile screen with verified-scan badge + log editing

**Tier 3 — after the video ships.**
12. Comparison view
13. Wardrobe cross-referencing in recommendations
14. Multi-user login

---

## 1. Domain model — get this right

Three separate concepts. Do not collapse them.

| Concept | Values | Source | Camera-readable? |
|---|---|---|---|
| Skin **type** | dry, oily, combination, normal, sensitive | Questionnaire | **No** |
| Skin **tone** | Monk Skin Tone 1–10 | Scan | Yes |
| **Undertone** | warm, cool, neutral, olive | Scan + confirmation questions | Partially |
| Face **shape** | oval, round, square, heart, oblong, diamond | Scan (needs profile angles) | Yes |

### Monk Skin Tone Scale hex values
```js
const MST = [
  { level: 1,  hex: '#f6ede4' },
  { level: 2,  hex: '#f3e7db' },
  { level: 3,  hex: '#f7ead0' },
  { level: 4,  hex: '#eadaba' },
  { level: 5,  hex: '#d7bd96' },
  { level: 6,  hex: '#a07e56' },
  { level: 7,  hex: '#825c43' },
  { level: 8,  hex: '#604134' },
  { level: 9,  hex: '#3a312a' },
  { level: 10, hex: '#292420' },
];
```
Open-sourced by Google, developed by Dr. Ellis Monk (Harvard). Use this, not Fitzpatrick — Fitzpatrick was built in 1975 to predict UV tolerance, not to describe colour, and is poorly predictive of skin tone in computer vision contexts.

### Undertone confirmation questions (backup for the scan)
1. Veins at your inner wrist — greenish (warm), blue/purple (cool), can't tell (neutral)
2. Jewellery — gold suits you better (warm), silver (cool), both (neutral)
3. Hold pure white fabric, then cream, next to your bare face — white flatters (warm), cream flatters (cool), both equal (neutral)

Olive: skin that reads slightly green/grey, often mistaken for warm. If the scan suggests warm but the user says yellow foundation makes them look muddy, flag olive.

### Skin type questionnaire (5 questions, skippable)
1. Two hours after washing, your face feels: tight / normal / shiny all over / shiny only on forehead+nose
2. Visible pores: barely / small / noticeable on T-zone / noticeable everywhere
3. By midday your makeup: stays put / slides on T-zone / goes patchy and dry / both
4. New products often sting or redden your skin: yes / sometimes / no
5. In dry aircon rooms your skin: flakes / feels fine / gets oilier

Map: mostly tight/flaky → dry. Shine all over → oily. Shine T-zone only → combination. Stinging → add `sensitive` flag (it stacks on top of the other four, it isn't a fifth exclusive category).

---

## 2. Data model

Store in Electron `app.getPath('userData')`. Local only.

```
userData/
  profile.json
  faces/
    <scanId>/
      front.jpg        (only if user opted to save images)
      left.jpg
      right.jpg
      reference.jpg    (white-paper frame, for white balance)
  chats/
    <chatId>.json
  wardrobe.json
  products-cache.json  (Makeup API snapshot — see §7)
```

### profile.json
```json
{
  "name": "string",
  "age": 0,
  "gender": "string",
  "pinHash": "sha256 hex — never store plaintext",
  "savePreference": "log_only | log_and_images",
  "activeScanId": "scan_20260825_1642",
  "scans": [
    {
      "scanId": "scan_20260825_1642",
      "timestamp": "2026-08-25T16:42:00+08:00",
      "hasImages": true,
      "analysis": {
        "monkToneLevel": 5,
        "monkToneHex": "#d7bd96",
        "undertone": "warm",
        "undertoneConfidence": "medium",
        "undertoneConfirmedBy": "vein_test",
        "faceShape": "heart",
        "observations": ["visible shine on T-zone", "even tone across cheeks"],
        "userEdits": []
      }
    }
  ],
  "skinType": "combination",
  "sensitive": false,
  "preferences": {
    "finish": ["dewy"],
    "coverage": "light",
    "styles": ["clean girl", "cloud lips"],
    "avoid": ["heavy contour"],
    "budgetPerItem": 50
  }
}
```

`userEdits` records anything the user corrected after reviewing the log — keep the original AI value alongside it. This is what powers "update log" and it's also honest: the app shows what it guessed and what the user fixed.

### chats/<chatId>.json
```json
{
  "chatId": "chat_20260825_1700",
  "mode": "general | how_is_my_makeup",
  "title": "Finding a daily foundation",
  "titleLocked": false,
  "createdAt": "2026-08-25T17:00:00+08:00",
  "linkedScanId": "scan_20260825_1642",
  "attachedImage": null,
  "messages": [
    { "role": "user", "content": "...", "ts": "..." },
    { "role": "model", "content": "...", "productIds": [1047], "ts": "..." }
  ]
}
```

Rules:
- Sorted newest first in the sidebar.
- `mode: "how_is_my_makeup"` sets `titleLocked: true` and the title is always `How's My Makeup — <date> <time>`.
- General chats get an auto-title from the first user message (send it to Gemini: "summarise this in 3-5 words as a chat title"). User can rename.

### wardrobe.json
```json
{
  "items": [
    {
      "productId": 1047,
      "addedAt": "...",
      "favourite": true,
      "note": "shade too pink for me, good texture though"
    }
  ]
}
```

---

## 3. Gemini integration — security layout

The API key must never reach the renderer.

**main.js**
```js
// Key from process.env or a gitignored config file. NEVER hardcoded, NEVER in renderer.
const GEMINI_KEY = process.env.GEMINI_API_KEY;

ipcMain.handle('gemini:analyzeFace', async (_e, { frontB64, leftB64, rightB64, refB64 }) => { /* ... */ });
ipcMain.handle('gemini:chat',        async (_e, { messages, profile, products }) => { /* ... */ });
ipcMain.handle('gemini:scoreProducts', async (_e, { profile, products }) => { /* ... */ });
ipcMain.handle('gemini:reviewMakeup', async (_e, { imageB64, profile, question }) => { /* ... */ });
```

**preload.js**
```js
contextBridge.exposeInMainWorld('beautify', {
  analyzeFace:   (p) => ipcRenderer.invoke('gemini:analyzeFace', p),
  chat:          (p) => ipcRenderer.invoke('gemini:chat', p),
  scoreProducts: (p) => ipcRenderer.invoke('gemini:scoreProducts', p),
  reviewMakeup:  (p) => ipcRenderer.invoke('gemini:reviewMakeup', p),
});
```

Expose exactly these four. No generic `invoke` passthrough — that would defeat the isolation.

Add `.env` and any config file holding the key to `.gitignore` **before your first commit**. Your GitHub repo is part of the submission; a leaked key in commit history is not something you can quietly delete later.

### Google Cloud setup
1. Google Cloud Console → your project → APIs & Services → Library
2. Enable **Generative Language API**
3. APIs & Services → Credentials → Create Credentials → API key
4. Restrict the key to the Generative Language API only
5. Put it in `.env` as `GEMINI_API_KEY=...`

Use a vision-capable Gemini model for the face analysis and makeup review calls; a text model is fine for chat and scoring.

---

## 4. Face capture

### Renderer
`navigator.mediaDevices.getUserMedia({ video: { width: 1280, height: 720 } })` → `<video>` → draw frame to `<canvas>` → `canvas.toDataURL('image/jpeg', 0.9)`.

Electron will prompt for camera permission on first use. Handle the denied case with a clear message — do not let it fail silently on camera.

### Mirror toggle
Requested feature. CSS only:
```css
video.mirrored { transform: scaleX(-1); }
```
Apply to the preview element only. **Do not mirror the captured canvas** — flip the preview for the user's comfort, save the true image for analysis. Store the toggle in profile preferences.

### Capture sequence
1. **Lighting check screen** (before any capture):
   - Face a window, indirect daylight, not direct sun
   - Turn off overhead warm bulbs and coloured ring lights
   - No filters, no beauty mode
   - Bare face, hair back off forehead and cheeks
   - Remove glasses
2. **Reference frame** — "Hold a plain sheet of white paper beside your cheek." Capture. Use the paper's average RGB to compute a white-balance correction and apply it to all subsequent frames before analysis. This is the single highest-value accuracy step in the whole pipeline.
3. **Front** — face straight on, neutral expression
4. **Left profile** — turn head 45° right so the camera sees your left side
5. **Right profile** — mirror of the above
6. Show all four, allow retake of any single one.

Front gives tone, undertone, and proportions. The profiles are what make face shape a measurement instead of a guess — cheekbone projection and jaw angle are invisible straight-on. Say this in the video.

---

## 5. Prompt templates

### Face analysis
```
You are a cosmetics colour-matching assistant. You are given four photographs of the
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
- Do not comment on attractiveness or on facial features as flaws.
```

If `undertoneConfidence` comes back `low` or `medium`, the app must run the vein / jewellery / white-vs-cream questions before writing undertone to the profile.

### Chat assistant
System context injected on every call:
```
The user's beauty profile:
- Skin tone: Monk level {n} ({hex})
- Undertone: {undertone}
- Skin type: {type}{, sensitive}
- Face shape: {shape}
- Preferences: {finish}, {coverage} coverage, styles: {styles}, avoiding: {avoid}
- Budget: around ${n} per item

Available products (name, brand, type, price, description, tags): {json}

Answer the user's question using this profile. Recommend from the available products
only — never invent a product. When you recommend, briefly say WHY it suits this
specific profile (reference their undertone, skin type, or stated preference).
Keep answers under 120 words unless asked for detail.
```

**No-scan behaviour** (requested): if `profile.activeScanId` is null, the assistant should answer the question generally, then say it can be far more specific after a face scan, and offer a button to start one. It should *offer*, not refuse — an assistant that stonewalls until you show it your face is annoying, and a judge will read it as a broken feature rather than a design choice.

### Suitability scoring
Only score the products currently visible on screen (max ~12), on demand, and cache by `productId + scanId`.
```
For each product below, return a suitability score 0-100 for this user and a
reason of at most 12 words.

Score on: shade/undertone compatibility, suitability for their skin type,
match to their stated finish and coverage preferences, and price fit.

The `rating` field is frequently null in this dataset — do not penalise a product
for a missing rating. Judge from description and tags.

Return ONLY a JSON array: [{"productId": n, "score": n, "reason": "..."}]
```

### How's My Makeup
```
The user is wearing makeup in this photo. Their profile: {profile}.
Their stated preferences: {preferences}.

Respond in two parts:
1. What's working — be specific and genuine, name actual techniques you can see
   (blend, shade match, placement, finish, colour harmony).
2. Only if the user asked for improvement: one or two suggestions, framed as
   options to try, aligned with their stated preferences.

Critique the MAKEUP, never the person's face or features. Never suggest that any
facial feature needs fixing, minimising, or correcting.

If what they are wearing matches a style they have previously said they like,
say so — connect it to their stated preference by name.
```

---

## 6. Trend vocabulary — `trends.json`

Keep this in a file, not in a prompt. Trends turn over in weeks.

```json
{
  "updated": "2026-08-25",
  "styles": [
    { "term": "glazed skin",   "desc": "high-shine dewy finish, luminous not glittery" },
    { "term": "glass skin",    "desc": "K-beauty, poreless reflective smoothness" },
    { "term": "latte makeup",  "desc": "warm browns and bronzes, monochrome" },
    { "term": "cloud lips",    "desc": "diffused blurred lip edges, colour tapped outward from centre" },
    { "term": "blush draping", "desc": "blush swept up toward temples, 80s-derived" },
    { "term": "clean girl",    "desc": "minimal, skin-first, brushed brows, gloss" },
    { "term": "dark romantic", "desc": "smudged kohl, plum and berry, gothic-leaning" },
    { "term": "aura beauty",   "desc": "coloured haze around the centre of the face" }
  ],
  "note": "Injected into chat context so the assistant understands user shorthand. Edit freely."
}
```

Inject the `term: desc` pairs into the chat system context. This is also what lets the assistant *notice* when a user's look matches a style they've mentioned liking.

---

## 7. Product data reliability

The app currently fetches `http://makeup-api.herokuapp.com/api/v1/products.json` live.

**Ship a bundled snapshot.** Fetch the full product list once, save it as `products-cache.json` inside the app, and load in this order:
1. Live API (2 second timeout)
2. localStorage cache
3. Bundled snapshot

If that API is slow or down while you are recording, an unbundled app has nothing to show. This costs about twenty minutes and removes the single biggest live-demo failure mode.

Also note: the API's `rating` field is null for a large share of products. Nothing in the scoring or recommendation logic should depend on it.

---

## 8. Privacy

- All face images and logs stay in `userData`. Nothing is uploaded anywhere except the single analysis request to the Gemini API.
- User chooses at onboarding: save the log only, or the log and the images. Respect it — if log-only, discard the frames from memory immediately after the analysis returns.
- Provide a "Delete all my data" button in Profile that clears `faces/`, `chats/`, and resets `profile.json`.
- Say all of this out loud in the video. It is a genuine differentiator and it pre-empts the first question a careful judge will have about an app that scans faces.

---

## 9. Known risks

| Risk | Mitigation |
|---|---|
| Camera permission denied in Electron | Explicit error state + retry, never silent failure |
| Poor lighting wrecks undertone accuracy | White-paper reference frame + confidence score + confirmation questions |
| Makeup API unreachable during recording | Bundled JSON snapshot fallback |
| Gemini quota exhausted mid-demo | Cache every response by input hash; pre-warm the demo path before recording |
| API key leaked to GitHub | `.gitignore` before first commit; restrict key to one API |
| Model returns malformed JSON | Strip ``` fences, wrap every parse in try/catch, have a fallback UI state |
| Scope overrun | Tier 1 must be live; Tier 2 may be visually complete with thin logic; Tier 3 ships after the video |

---

## 10. Before you record

- Run the full demo path three times end to end. Every AI call should be warm-cached.
- Record the camera scan segment with a picture-in-picture of your actual face. Judges need to believe it's live.
- Have a bare-face scan already saved so you can show the profile with the verified badge without waiting for a scan mid-video.
- Screen record at 1080p, record long, cut later.