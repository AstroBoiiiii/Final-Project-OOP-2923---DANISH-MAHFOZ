/* ===== BEAUTIFY - CAMERA + WHITE BALANCE =====
 * Shared by the face scan and by "How's My Makeup".
 *
 * Two rules from CLAUDE.md §4 that are easy to get wrong:
 *  - The preview may be mirrored for the user's comfort. The captured canvas
 *    never is. We analyse the true image.
 *  - The white-paper reference frame drives a white-balance correction that is
 *    applied to every other frame before analysis. It is the single highest
 *    value accuracy step in the pipeline.
 */

(function () {

    /* ===== CAMERA ===== */
    function createCamera(videoEl) {
        let stream = null;

        async function start(constraints) {
            if (stream) return stream;

            if (!navigator.mediaDevices?.getUserMedia) {
                throw decorate(new Error('This build has no camera support.'), 'unsupported');
            }

            try {
                stream = await navigator.mediaDevices.getUserMedia({
                    video: { width: { ideal: 1280 }, height: { ideal: 720 }, facingMode: 'user', ...constraints },
                    audio: false
                });
            } catch (err) {
                throw decorate(err, classifyCameraError(err));
            }

            videoEl.srcObject = stream;
            await videoEl.play().catch(() => { /* autoplay policies don't apply to muted local streams */ });
            return stream;
        }

        function stop() {
            if (!stream) return;
            stream.getTracks().forEach(track => track.stop());
            stream = null;
            videoEl.srcObject = null;
        }

        /**
         * Grab the current frame at the camera's native resolution.
         * The preview's CSS mirror is deliberately not applied here.
         */
        function capture() {
            const width = videoEl.videoWidth;
            const height = videoEl.videoHeight;
            if (!width || !height) throw decorate(new Error('The camera has not warmed up yet.'), 'not_ready');

            const canvas = document.createElement('canvas');
            canvas.width = width;
            canvas.height = height;
            canvas.getContext('2d').drawImage(videoEl, 0, 0, width, height);
            return canvas;
        }

        return { start, stop, capture, isRunning: () => Boolean(stream) };
    }

    function decorate(err, code) {
        err.code = code;
        return err;
    }

    function classifyCameraError(err) {
        switch (err.name) {
            case 'NotAllowedError':
            case 'SecurityError':
                return 'denied';
            case 'NotFoundError':
            case 'OverconstrainedError':
                return 'not_found';
            case 'NotReadableError':
            case 'AbortError':
                return 'in_use';
            default:
                return 'unknown';
        }
    }

    /** Human-readable, actionable — never a silent failure (CLAUDE.md §9). */
    function cameraErrorText(err) {
        switch (err?.code) {
            case 'denied':
                return {
                    title: 'Camera access was blocked',
                    body: 'Beautify needs the camera for the face scan. On Windows, check '
                        + 'Settings → Privacy & security → Camera and make sure desktop apps '
                        + 'are allowed, then press Try again.'
                };
            case 'not_found':
                return {
                    title: 'No camera found',
                    body: 'Plug in or enable a webcam and press Try again.'
                };
            case 'in_use':
                return {
                    title: 'The camera is busy',
                    body: 'Another app (Zoom, Teams, OBS) is holding the camera. Close it and press Try again.'
                };
            case 'not_ready':
                return {
                    title: 'Camera still starting',
                    body: 'Give it a second and try the capture again.'
                };
            default:
                return {
                    title: 'The camera would not start',
                    body: err?.message || 'Press Try again.'
                };
        }
    }

    /* ===== WHITE BALANCE =====
     * White-patch estimation: the brightest unclipped pixels in the reference
     * frame are assumed to be the sheet of paper, which we know is neutral.
     * Gains that turn that patch grey get applied to the other frames.
     */
    function computeWhiteBalance(referenceCanvas) {
        const ctx = referenceCanvas.getContext('2d', { willReadFrequently: true });
        const { width, height } = referenceCanvas;
        const { data } = ctx.getImageData(0, 0, width, height);

        const candidates = [];
        // Every 4th pixel in each direction: plenty of signal, a fraction of the work.
        const stride = 4 * 4;

        for (let i = 0; i < data.length; i += stride) {
            const r = data[i];
            const g = data[i + 1];
            const b = data[i + 2];

            // Skip blown-out pixels (no colour information left) and anything
            // too dark to be paper.
            if (r >= 250 || g >= 250 || b >= 250) continue;
            const luma = 0.2126 * r + 0.7152 * g + 0.0722 * b;
            if (luma < 110) continue;

            candidates.push({ r, g, b, luma });
        }

        if (candidates.length < 200) {
            return { ok: false, reason: 'no_reference', gains: [1, 1, 1] };
        }

        candidates.sort((a, b) => b.luma - a.luma);
        const sample = candidates.slice(0, Math.max(100, Math.floor(candidates.length * 0.1)));

        let sr = 0, sg = 0, sb = 0;
        for (const p of sample) { sr += p.r; sg += p.g; sb += p.b; }

        const avgR = sr / sample.length;
        const avgG = sg / sample.length;
        const avgB = sb / sample.length;
        const grey = (avgR + avgG + avgB) / 3;

        // Clamp hard. If the "white paper" was actually a beige wall, an
        // unclamped gain would wreck the very colours we are trying to read.
        const clamp = (value) => Math.min(1.6, Math.max(0.65, value));
        const gains = [clamp(grey / avgR), clamp(grey / avgG), clamp(grey / avgB)];

        // How far off neutral the reference was, as a rough cast strength.
        const cast = Math.max(...gains) / Math.min(...gains);

        return {
            ok: true,
            gains,
            sampleSize: sample.length,
            cast: Number(cast.toFixed(3)),
            reference: { r: Math.round(avgR), g: Math.round(avgG), b: Math.round(avgB) }
        };
    }

    /** Returns a NEW canvas with the gains applied; the input is untouched. */
    function applyWhiteBalance(canvas, gains) {
        if (!gains || (gains[0] === 1 && gains[1] === 1 && gains[2] === 1)) return canvas;

        const out = document.createElement('canvas');
        out.width = canvas.width;
        out.height = canvas.height;

        const ctx = out.getContext('2d', { willReadFrequently: true });
        ctx.drawImage(canvas, 0, 0);

        const image = ctx.getImageData(0, 0, out.width, out.height);
        const { data } = image;

        // 256-entry lookup per channel beats three multiplies per pixel.
        const lut = gains.map(gain => {
            const table = new Uint8ClampedArray(256);
            for (let v = 0; v < 256; v++) table[v] = Math.min(255, Math.round(v * gain));
            return table;
        });

        for (let i = 0; i < data.length; i += 4) {
            data[i] = lut[0][data[i]];
            data[i + 1] = lut[1][data[i + 1]];
            data[i + 2] = lut[2][data[i + 2]];
        }

        ctx.putImageData(image, 0, 0);
        return out;
    }

    /** Downscale before encoding — 1280px is plenty for the model and keeps IPC light. */
    function toDataUrl(canvas, maxEdge = 1280, quality = 0.9) {
        const scale = Math.min(1, maxEdge / Math.max(canvas.width, canvas.height));
        if (scale >= 1) return canvas.toDataURL('image/jpeg', quality);

        const out = document.createElement('canvas');
        out.width = Math.round(canvas.width * scale);
        out.height = Math.round(canvas.height * scale);
        out.getContext('2d').drawImage(canvas, 0, 0, out.width, out.height);
        return out.toDataURL('image/jpeg', quality);
    }

    window.BeautifyCamera = {
        createCamera,
        cameraErrorText,
        computeWhiteBalance,
        applyWhiteBalance,
        toDataUrl
    };
})();
