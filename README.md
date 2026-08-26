# Beautify

An Electron desktop beauty assistant. It reads your skin tone, undertone and face shape from a
short guided camera scan, asks you the one thing a camera cannot read, and then grounds every
recommendation, every chat answer and every suitability score in that saved profile.

Everything stays on your machine. The only thing that ever leaves it is the single analysis
request to the Gemini API.

The build spec this was written against lives in [CLAUDE.md](CLAUDE.md).

---

## Setup

```bash
npm install
cp .env.example .env      # then paste your key into GEMINI_API_KEY
npm start
```

### Getting a Gemini key

1. [Google Cloud Console](https://console.cloud.google.com/) → your project → **APIs & Services → Library**
2. Enable **Generative Language API**
3. **APIs & Services → Credentials → Create Credentials → API key**
4. Restrict the key to the Generative Language API only
5. Put it in `.env` as `GEMINI_API_KEY=...`

`.env` is gitignored. It must stay that way — this repo is part of the submission and a key in
commit history cannot be quietly deleted later.

The app runs without a key: browsing, filtering, the cart and the wardrobe all work, and the AI
surfaces show a setup prompt instead of failing silently.

---

## What's where

```
main.js                     Window, permissions, IPC registration
preload.js                  The contextBridge — the only doorway to main
src/main/
  config.js                 .env loading, model names
  gemini.js                 REST client, disk-backed response cache, JSON repair
  prompts.js                Every prompt template, in one editable place
  ipc.js                    Named IPC channels + validation of anything the model returns
  store.js                  All userData file IO
renderer/
  index.html/.js            Browse, filter, recommend, suitability scoring
  scan.html/.js             The face scan wizard
  chat.html/.js             Assistant, chat history, How's My Makeup
  profile.html/.js          Scan readout, log editing, preferences, privacy
  wardrobe.html/.js         Products you own, favourites, notes
  cart.html/.js             Cart
  details.html/.js          Product detail, rendered inside the modal iframe
  shared/
    app.js                  BFY.* — IPC wrappers, escaping, cards, toasts, errors
    camera.js               getUserMedia, capture, white balance
    mst.js                  Monk scale, the questionnaires, the scoring rules
    products.js             Live → localStorage → bundled snapshot
    beautify.css            Everything the upgrade added
  data/
    trends.json             Trend vocabulary injected into chat context
    products-cache.json     Bundled catalogue snapshot
scripts/refresh-products.js Rewrites that snapshot
```

Your data lives in Electron's `userData` folder — Profile → *Open the folder* shows you exactly
where.

```
userData/
  profile.json          Scans, corrections, skin type, preferences
  faces/<scanId>/       Scan photos, only if you chose "log and photos"
  chats/<chatId>.json   One file per conversation
  wardrobe.json
  ai-cache/             Gemini responses, hashed by request
```

---

## Three things that are easy to get wrong

**Skin type, skin tone and undertone are different fields.** Type (dry / oily / combination /
normal, with sensitive stacking on top) comes from a questionnaire, because oiliness is behaviour
over a day and not colour in a frame. Tone is the Monk Skin Tone Scale, 1–10, read from the scan.
Undertone is read from the scan and confirmed with the vein / jewellery / white-vs-cream questions
whenever the model isn't confident.

**The preview mirror is not the capture mirror.** The `<video>` gets `transform: scaleX(-1)` for
the user's comfort. The canvas never does — we analyse the true image.

**The white paper frame is the accuracy step.** `camera.js` finds the brightest unclipped pixels in
the reference frame, assumes they're the paper, and derives per-channel gains that make them
neutral. Those gains are applied to all three face frames before anything is sent for analysis.
Gains are clamped to [0.65, 1.6] so a beige wall held up as "white paper" can't wreck the reading.

---

## Refreshing the product snapshot

```bash
npm run snapshot
```

The Makeup API runs on a free Heroku dyno and a cold start regularly takes longer than fifteen
seconds. The app tries live with a two-second ceiling, falls back to `localStorage`, then falls
back to the bundled snapshot — the tag next to the product count on Browse tells you which one you
got. Re-run the snapshot before recording.

Note: `rating` is null for 591 of the 931 products. Nothing in the scoring or recommendation logic
depends on it.

---

## Before you record

- [ ] `npm run snapshot`
- [ ] Run the full demo path end to end three times. Every AI response is cached on disk by a hash
      of its request, so a second run of the same path is instant and costs no quota.
- [ ] Have a bare-face scan already saved, so you can show the profile with its verified badge
      without waiting for a scan mid-video.
- [ ] Check Windows Settings → Privacy & security → Camera allows desktop apps.
- [ ] Screen record at 1080p, picture-in-picture on the scan segment, record long and cut later.

Worth saying out loud in the video: the profile frames are what make face shape a measurement
rather than a guess, the white paper is what makes the undertone reading trustworthy, and nothing
but that one analysis request ever leaves the machine.

---

## Packaging

```bash
npm run package
```

`.env` is excluded from the build. A packaged app reads `GEMINI_API_KEY` from the environment.
