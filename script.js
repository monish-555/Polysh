// ============================================================
// VIEW ROUTING & ANIMATIONS
// ============================================================
const views = ['view-home', 'view-compress', 'view-bgremove', 'view-inpaint', 'view-enhance', 'view-colorgrade', 'view-palette'];
const navbar = document.getElementById('navbar');

function switchView(targetViewId) {
    const activeView = document.querySelector('.view-container.active');
    if (activeView && activeView.id !== targetViewId) {
        activeView.classList.remove('active');
        setTimeout(() => {
            activeView.classList.add('hidden');
            showTarget(targetViewId);
        }, 400);
    } else {
        showTarget(targetViewId);
    }
}

function showTarget(targetViewId) {
    const targetEl = document.getElementById(targetViewId);
    targetEl.classList.remove('hidden');
    void targetEl.offsetWidth;
    targetEl.classList.add('active');

    if (targetViewId !== 'view-home') {
        navbar.classList.remove('hidden');
        setTimeout(() => navbar.classList.remove('opacity-0'), 10);
    } else {
        navbar.classList.add('opacity-0');
        setTimeout(() => navbar.classList.add('hidden'), 500);
    }
}

document.getElementById('backBtn').addEventListener('click', () => switchView('view-home'));


// ============================================================
// GLOBAL UTILITIES
// ============================================================
function loadImage(file) {
    return new Promise((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = (e) => {
            const img = new Image();
            img.onload = () => resolve(img);
            img.onerror = reject;
            img.src = e.target.result;
        };
        reader.onerror = reject;
        reader.readAsDataURL(file);
    });
}

const getBaseName = (filename) => filename.substring(0, filename.lastIndexOf('.')) || filename;

// FIX: Reusable touch support for comparison sliders
function addComparisonTouchSupport(sliderId, afterImgId, handleId) {
    const slider = document.getElementById(sliderId);
    if (!slider) return;
    slider.addEventListener('touchstart', (e) => e.preventDefault(), { passive: false });
    slider.addEventListener('touchmove', (e) => {
        e.preventDefault();
        const touch = e.touches[0];
        const rect = slider.getBoundingClientRect();
        const pct = Math.max(0, Math.min(100, ((touch.clientX - rect.left) / rect.width) * 100));
        slider.value = pct;
        document.getElementById(afterImgId).style.clipPath = `polygon(0 0, ${pct}% 0, ${pct}% 100%, 0 100%)`;
        document.getElementById(handleId).style.left = `${pct}%`;
    }, { passive: false });
}


// ============================================================
// FEATURE 1: COMPRESS PHOTO
// FIX: revoke old blob URL; show reduction %; better format note
// ============================================================
let _compressBlobURL = null;

document.getElementById('compressBtn').addEventListener('click', async () => {
    const fileInput    = document.getElementById('imageInput-compress');
    const targetSzInp  = document.getElementById('targetSize');
    const loader       = document.getElementById('loader-compress');
    const resultSection= document.getElementById('result-compress');
    const statsText    = document.getElementById('stats-compress');
    const downloadLink = document.getElementById('download-compress');
    const btn          = document.getElementById('compressBtn');

    if (!fileInput.files.length || !targetSzInp.value) {
        alert("Please select an image and enter a target size in bytes."); return;
    }

    const file        = fileInput.files[0];
    const originalName= getBaseName(file.name);
    const targetBytes = parseInt(targetSzInp.value);

    loader.style.display = 'block';
    resultSection.style.display = 'none';
    btn.style.display = 'none';

    // FIX: Revoke previous object URL to avoid memory leaks
    if (_compressBlobURL) { URL.revokeObjectURL(_compressBlobURL); _compressBlobURL = null; }

    try {
        const img = await loadImage(file);
        const compressedBlob = await compressToSize(img, targetBytes);

        if (compressedBlob) {
            const oldKB = (file.size / 1024).toFixed(1);
            const newKB = (compressedBlob.size / 1024).toFixed(1);
            // FIX: show reduction percentage
            const reduction = (((file.size - compressedBlob.size) / file.size) * 100).toFixed(1);

            statsText.innerHTML =
                `<span style="color:var(--text-secondary)">Original:</span> ${oldKB} KB &nbsp;→&nbsp; ` +
                `<span style="color:var(--text-secondary)">Compressed:</span> ${newKB} KB &nbsp;` +
                `<span style="color:#27ae60; font-size:13px;">(${reduction}% smaller)</span>`;

            _compressBlobURL = URL.createObjectURL(compressedBlob);
            downloadLink.href = _compressBlobURL;
            downloadLink.download = `${originalName}_Compressed.jpg`;
            resultSection.style.display = 'block';
        } else {
            alert("Could not compress the image to the target size. Try a larger target.");
        }
    } catch (error) {
        alert("Compression error. Please try a different image.");
        console.error(error);
    } finally {
        loader.style.display = 'none';
        btn.style.display = 'block';
    }
});

async function compressToSize(img, targetBytes) {
    const canvas = document.createElement('canvas');
    const ctx    = canvas.getContext('2d');
    canvas.width  = img.width;
    canvas.height = img.height;
    ctx.drawImage(img, 0, 0);

    const getBlob = (q) => new Promise(res => canvas.toBlob(res, 'image/jpeg', q));

    // If max quality is already within target, return it immediately
    const maxBlob = await getBlob(1.0);
    if (maxBlob.size <= targetBytes) return maxBlob;

    let minQ = 0.0, maxQ = 1.0, bestBlob = null, bestDiff = Infinity;
    let lastBlob = null;

    for (let i = 0; i < 15; i++) {
        const midQ = (minQ + maxQ) / 2;
        const blob = await getBlob(midQ);
        const diff = Math.abs(blob.size - targetBytes);

        if (blob.size <= targetBytes && diff < bestDiff) {
            bestBlob = blob;
            bestDiff = diff;
        }
        lastBlob = blob;

        if (blob.size > targetBytes) maxQ = midQ;
        else minQ = midQ;
    }
    // Return best fitting, or lowest quality achieved as fallback
    return bestBlob || lastBlob;
}


// ============================================================
// FEATURE 2: BACKGROUND REMOVAL & EDGE ENGINE
// FIX: null guard on mousedown; divide-by-zero in choke;
//      touch support for painting; checkerboard transparency
// ============================================================
let globalOriginalData = null;
let globalMaskData     = null;
let globalFinalData    = null;
let globalOriginalMaskDataBackup = null;
let globalCanvas = null;
let globalCtx    = null;
let historyStack = [];
let bgOriginalName = 'image';

document.getElementById('removeBgBtn').addEventListener('click', async () => {
    const fileInput    = document.getElementById('imageInput-bg');
    const loader       = document.getElementById('loader-bg');
    const resultSection= document.getElementById('result-bg');
    const btn          = document.getElementById('removeBgBtn');

    if (!fileInput.files.length) { alert("Please select an image first."); return; }

    const file = fileInput.files[0];
    bgOriginalName = getBaseName(file.name);
    const originalImageUrl = URL.createObjectURL(file);

    resultSection.style.display = 'none';
    btn.style.display = 'none';
    loader.style.display = 'block';

    const config = {
        publicPath: "https://staticimgly.com/@imgly/background-removal-data/1.4.3/dist/",
        model: "medium",
        output: { format: "image/png", quality: 1.0 },
        progress: (key, current, total) => {
            const percent = Math.round((current / total) * 100);
            loader.innerHTML = `Loading AI Engine: <strong>${percent}%</strong>`;
        }
    };

    try {
        const imglyModule      = await import("https://esm.sh/@imgly/background-removal@1.4.3");
        const removeBackground = imglyModule.default;
        const rawImglyBlob     = await removeBackground(file, config);

        const originalImg = new Image();
        originalImg.src   = originalImageUrl;
        await new Promise(r => { originalImg.onload = r; });

        const maskImg = new Image();
        maskImg.src   = URL.createObjectURL(rawImglyBlob);
        await new Promise(r => { maskImg.onload = r; });

        globalCanvas = document.getElementById('preview-canvas');
        globalCanvas.width  = originalImg.width;
        globalCanvas.height = originalImg.height;
        globalCtx = globalCanvas.getContext('2d', { willReadFrequently: true });

        globalCtx.drawImage(originalImg, 0, 0);
        globalOriginalData = globalCtx.getImageData(0, 0, globalCanvas.width, globalCanvas.height);

        globalCtx.clearRect(0, 0, globalCanvas.width, globalCanvas.height);
        globalCtx.drawImage(maskImg, 0, 0);
        globalMaskData = globalCtx.getImageData(0, 0, globalCanvas.width, globalCanvas.height);

        historyStack = [];
        globalOriginalMaskDataBackup = new ImageData(
            new Uint8ClampedArray(globalMaskData.data),
            globalMaskData.width, globalMaskData.height
        );
        globalFinalData = new ImageData(globalCanvas.width, globalCanvas.height);

        applyRealTimeFilters();
        resultSection.style.display = 'block';
    } catch (error) {
        alert("Error from AI Engine. Please try again.");
        console.error(error);
    } finally {
        loader.style.display = 'none';
        btn.style.display = 'block';
    }
});

function applyRealTimeFilters(dirtyBox = null) {
    if (!globalOriginalData || !globalMaskData) return;

    const chokeAmount  = parseInt(document.getElementById('slider-choke').value);
    const deconStrength = parseInt(document.getElementById('slider-decon').value) / 100;

    let startX = 0, startY = 0, endX = globalCanvas.width, endY = globalCanvas.height;
    if (dirtyBox) {
        // FIX: expand dirty box by chokeAmount to prevent edge artifacts
        const pad = chokeAmount + 2;
        startX = Math.max(0, dirtyBox.x - pad);
        startY = Math.max(0, dirtyBox.y - pad);
        endX   = Math.min(globalCanvas.width,  dirtyBox.x + dirtyBox.w + pad);
        endY   = Math.min(globalCanvas.height, dirtyBox.y + dirtyBox.h + pad);
    }

    // FIX: pre-compute choke scale to avoid divide-by-zero when chokeAmount = 255
    const chokeScale = chokeAmount < 255 ? 255 / (255 - chokeAmount) : 0;

    for (let y = startY; y < endY; y++) {
        for (let x = startX; x < endX; x++) {
            const i = (y * globalCanvas.width + x) * 4;

            const origAlphaAI  = globalOriginalMaskDataBackup.data[i + 3];
            const currentAlpha = globalMaskData.data[i + 3];

            // FIX: safe choke formula (no divide-by-zero)
            let alpha = Math.max(0, currentAlpha - chokeAmount);
            if (chokeScale > 0) alpha = Math.min(255, alpha * chokeScale);
            else alpha = 0;

            const isUserErased = currentAlpha < origAlphaAI - 5;

            if (!isUserErased && alpha > 0 && alpha < 255 && deconStrength > 0) {
                const aFactor = alpha / 255;
                const r = globalOriginalData.data[i];
                const g = globalOriginalData.data[i + 1];
                const b = globalOriginalData.data[i + 2];
                const whiteToRemove = (1 - aFactor) * 255 * deconStrength;
                globalFinalData.data[i]     = Math.max(0, Math.min(255, (r - whiteToRemove) / aFactor));
                globalFinalData.data[i + 1] = Math.max(0, Math.min(255, (g - whiteToRemove) / aFactor));
                globalFinalData.data[i + 2] = Math.max(0, Math.min(255, (b - whiteToRemove) / aFactor));
            } else {
                globalFinalData.data[i]     = globalOriginalData.data[i];
                globalFinalData.data[i + 1] = globalOriginalData.data[i + 1];
                globalFinalData.data[i + 2] = globalOriginalData.data[i + 2];
            }
            globalFinalData.data[i + 3] = alpha;
        }
    }

    if (dirtyBox) {
        globalCtx.putImageData(globalFinalData, 0, 0, startX, startY, endX - startX, endY - startY);
    } else {
        globalCtx.putImageData(globalFinalData, 0, 0);
    }
}

let filterTimeout;
function debouncedApplyFilters() {
    clearTimeout(filterTimeout);
    filterTimeout = setTimeout(() => applyRealTimeFilters(), 50);
}
document.getElementById('slider-choke').addEventListener('input', debouncedApplyFilters);
document.getElementById('slider-decon').addEventListener('input', debouncedApplyFilters);

let brushMode  = 'erase';
let isMouseDown = false;

const btnModeErase   = document.getElementById('btn-mode-erase');
const btnModeRestore = document.getElementById('btn-mode-restore');
const btnUndo        = document.getElementById('btn-undo');
const brushSizeSlider= document.getElementById('slider-brush-size');
const previewCanvas  = document.getElementById('preview-canvas');
const brushCursor    = document.getElementById('brush-cursor');
const wrapper        = document.getElementById('preview-wrapper');

document.getElementById('download-bg').addEventListener('click', (e) => {
    e.preventDefault();
    if (!globalCanvas) return;
    globalCanvas.toBlob(blob => {
        const url = URL.createObjectURL(blob);
        const a   = document.createElement('a');
        a.href     = url;
        a.download = `${bgOriginalName}_BgRemoved.png`;
        a.click();
        setTimeout(() => URL.revokeObjectURL(url), 100);
    }, 'image/png');
});

btnModeErase.addEventListener('click', () => {
    brushMode = 'erase';
    btnModeErase.style.background   = 'var(--yellow-accent)'; btnModeErase.style.color   = '#000';
    btnModeRestore.style.background = '';                      btnModeRestore.style.color = '';
});
btnModeRestore.addEventListener('click', () => {
    brushMode = 'restore';
    btnModeRestore.style.background = 'var(--yellow-accent)'; btnModeRestore.style.color = '#000';
    btnModeErase.style.background   = '';                     btnModeErase.style.color   = '';
});
btnUndo.addEventListener('click', () => {
    if (historyStack.length > 0) {
        globalMaskData.data.set(historyStack.pop());
        applyRealTimeFilters();
    }
});

function updateCursor(clientX, clientY) {
    const rect = previewCanvas.getBoundingClientRect();
    if (clientX >= rect.left && clientX <= rect.right && clientY >= rect.top && clientY <= rect.bottom) {
        brushCursor.classList.remove('hidden');
        const scaleX = rect.width / globalCanvas.width;
        const radius = parseInt(brushSizeSlider.value);
        const displayDiameter = (radius * 2) * scaleX;
        brushCursor.style.width  = `${displayDiameter}px`;
        brushCursor.style.height = `${displayDiameter}px`;
        const wrapperRect = wrapper.getBoundingClientRect();
        brushCursor.style.left = `${clientX - wrapperRect.left}px`;
        brushCursor.style.top  = `${clientY - wrapperRect.top}px`;
    } else {
        brushCursor.classList.add('hidden');
    }
}

function paintPixels(clientX, clientY) {
    if (!isMouseDown || !globalMaskData || !globalCanvas) return;
    const rect   = previewCanvas.getBoundingClientRect();
    const x      = Math.floor((clientX - rect.left) * (globalCanvas.width  / rect.width));
    const y      = Math.floor((clientY - rect.top)  * (globalCanvas.height / rect.height));
    const radius   = parseInt(document.getElementById('slider-brush-size').value);
    const strength = parseInt(document.getElementById('slider-brush-strength').value) / 100;
    const dropAmount = strength === 1 ? 255 : Math.round(255 * strength * 0.15);

    let changed = false;
    const minX = x - radius, maxX = x + radius;
    const minY = y - radius, maxY = y + radius;

    for (let i = -radius; i <= radius; i++) {
        for (let j = -radius; j <= radius; j++) {
            if (i * i + j * j <= radius * radius) {
                const cx = x + i, cy = y + j;
                if (cx >= 0 && cx < globalCanvas.width && cy >= 0 && cy < globalCanvas.height) {
                    const idx = (cy * globalCanvas.width + cx) * 4;
                    if (brushMode === 'erase') {
                        if (globalMaskData.data[idx + 3] > 0) {
                            globalMaskData.data[idx + 3] = Math.max(0, globalMaskData.data[idx + 3] - dropAmount);
                            changed = true;
                        }
                    } else if (brushMode === 'restore') {
                        if (globalMaskData.data[idx + 3] < 255) {
                            globalMaskData.data[idx + 3] = Math.min(255, globalMaskData.data[idx + 3] + dropAmount);
                            changed = true;
                        }
                    }
                }
            }
        }
    }
    if (changed) {
        applyRealTimeFilters({ x: minX, y: minY, w: maxX - minX, h: maxY - minY });
    }
}

previewCanvas.addEventListener('dragstart', (e) => e.preventDefault());

// Mouse events
previewCanvas.addEventListener('mousedown', (e) => {
    // FIX: null guard prevents crash before image is processed
    if (!globalMaskData) return;
    isMouseDown = true;
    if (historyStack.length > 20) historyStack.shift();
    historyStack.push(new Uint8ClampedArray(globalMaskData.data));
    paintPixels(e.clientX, e.clientY);
});
previewCanvas.addEventListener('mousemove', (e) => {
    updateCursor(e.clientX, e.clientY);
    if (isMouseDown) paintPixels(e.clientX, e.clientY);
});
previewCanvas.addEventListener('mouseleave', () => {
    brushCursor.classList.add('hidden');
    isMouseDown = false;
});
window.addEventListener('mouseup', () => { isMouseDown = false; });

// FIX: Touch support for brush painting on mobile
previewCanvas.addEventListener('touchstart', (e) => {
    e.preventDefault();
    if (!globalMaskData) return;
    isMouseDown = true;
    if (historyStack.length > 20) historyStack.shift();
    historyStack.push(new Uint8ClampedArray(globalMaskData.data));
    const t = e.touches[0];
    paintPixels(t.clientX, t.clientY);
}, { passive: false });

previewCanvas.addEventListener('touchmove', (e) => {
    e.preventDefault();
    if (isMouseDown) {
        const t = e.touches[0];
        paintPixels(t.clientX, t.clientY);
    }
}, { passive: false });

previewCanvas.addEventListener('touchend', () => { isMouseDown = false; }, { passive: false });


// ============================================================
// FEATURE 3: MAGIC ERASER (OPENCV INPAINTING)
// FIX: INPAINT_TELEA (better quality); memory leak in catch;
//      8-connectivity wand; Euclidean color distance;
//      adaptive inpaint radius; touch support
// ============================================================
let maskCanvas          = document.createElement('canvas');
let inpaintOriginalImg  = null;
let isPaintingInpaint   = false;
let inpaintHistoryStack = [];
let inpaintProcessHistory = [];
let lastDrawX = 0, lastDrawY = 0;
let inpaintOriginalName = 'image';

setTimeout(() => {
    const inpaintInput = document.getElementById('imageInput-inpaint');

    if (inpaintInput) {
        inpaintInput.addEventListener('change', async (e) => {
            const loader    = document.getElementById('loader-inpaint');
            const resultArea= document.getElementById('result-inpaint');
            try {
                const file = e.target.files[0];
                if (!file) return;
                inpaintOriginalName = getBaseName(file.name);
                if (loader) loader.style.display = 'block';
                if (resultArea) resultArea.style.display = 'none';

                const inpaintCanvas = document.getElementById('canvas-inpaint');
                const inpaintCtx    = inpaintCanvas.getContext('2d', { willReadFrequently: true });
                const maskCtx       = maskCanvas.getContext('2d', { willReadFrequently: true });

                inpaintOriginalImg = await loadImage(file);

                inpaintCanvas.width  = inpaintOriginalImg.width;
                inpaintCanvas.height = inpaintOriginalImg.height;
                inpaintCtx.drawImage(inpaintOriginalImg, 0, 0);

                maskCanvas.width  = inpaintOriginalImg.width;
                maskCanvas.height = inpaintOriginalImg.height;
                maskCtx.fillStyle = '#000000';
                maskCtx.fillRect(0, 0, maskCanvas.width, maskCanvas.height);

                inpaintHistoryStack   = [];
                inpaintProcessHistory = [];

                if (loader)    loader.style.display = 'none';
                if (resultArea) resultArea.style.display = 'block';
            } catch (err) {
                console.error("Upload Error:", err);
                alert("Failed to process the image.");
                if (loader) loader.style.display = 'none';
            }
        });
    }

    document.getElementById('download-inpaint')?.addEventListener('click', (e) => {
        e.preventDefault();
        const inpaintCanvas = document.getElementById('canvas-inpaint');
        if (!inpaintCanvas) return;
        inpaintCanvas.toBlob(blob => {
            const url = URL.createObjectURL(blob);
            const a   = document.createElement('a');
            a.href     = url;
            a.download = `${inpaintOriginalName}_MagicEraser.png`;
            a.click();
            setTimeout(() => URL.revokeObjectURL(url), 100);
        }, 'image/png');
    });

    document.getElementById('btn-inpaint-clear')?.addEventListener('click', () => {
        const inpaintCanvas = document.getElementById('canvas-inpaint');
        if (!inpaintCanvas || !inpaintOriginalImg) return;
        saveInpaintState();
        const inpaintCtx = inpaintCanvas.getContext('2d');
        const maskCtx    = maskCanvas.getContext('2d');
        inpaintCtx.drawImage(inpaintOriginalImg, 0, 0);
        maskCtx.fillStyle = '#000000';
        maskCtx.fillRect(0, 0, maskCanvas.width, maskCanvas.height);
    });

    document.getElementById('btn-inpaint-undo-select')?.addEventListener('click', () => {
        if (inpaintHistoryStack.length > 0) {
            const state     = inpaintHistoryStack.pop();
            const inpaintCtx= document.getElementById('canvas-inpaint').getContext('2d');
            const maskCtx   = maskCanvas.getContext('2d');
            maskCtx.putImageData(state.mask, 0, 0);
            inpaintCtx.putImageData(state.visual, 0, 0);
        } else { alert("No selections to undo."); }
    });

    document.getElementById('btn-inpaint-undo-remove')?.addEventListener('click', () => {
        if (inpaintProcessHistory.length > 0) {
            const lastBase64 = inpaintProcessHistory.pop();
            const tempImg    = new Image();
            tempImg.onload   = () => {
                inpaintOriginalImg = tempImg;
                const inpaintCanvas = document.getElementById('canvas-inpaint');
                const inpaintCtx    = inpaintCanvas.getContext('2d');
                inpaintCanvas.width  = tempImg.width;
                inpaintCanvas.height = tempImg.height;
                inpaintCtx.drawImage(tempImg, 0, 0);
                const maskCtx = maskCanvas.getContext('2d');
                maskCtx.fillStyle = '#000000';
                maskCtx.fillRect(0, 0, maskCanvas.width, maskCanvas.height);
                inpaintHistoryStack = [];
            };
            tempImg.src = lastBase64;
        } else { alert("No AI removals to undo."); }
    });

    function saveInpaintState() {
        if (!inpaintOriginalImg) return;
        if (inpaintHistoryStack.length >= 5) inpaintHistoryStack.shift();
        const inpaintCanvas = document.getElementById('canvas-inpaint');
        inpaintHistoryStack.push({
            mask:   maskCanvas.getContext('2d').getImageData(0, 0, maskCanvas.width, maskCanvas.height),
            visual: inpaintCanvas.getContext('2d').getImageData(0, 0, inpaintCanvas.width, inpaintCanvas.height)
        });
    }

    // FIX: 8-connectivity flood fill + Euclidean distance (was 4-connectivity + Manhattan)
    function nativeMagicWand(startX, startY, tolerance) {
        const inpaintCanvas = document.getElementById('canvas-inpaint');
        const w = inpaintCanvas.width, h = inpaintCanvas.height;

        const tempCanvas = document.createElement('canvas');
        tempCanvas.width = w; tempCanvas.height = h;
        const tempCtx = tempCanvas.getContext('2d', { willReadFrequently: true });
        tempCtx.drawImage(inpaintOriginalImg, 0, 0, w, h);

        const imgData = tempCtx.getImageData(0, 0, w, h);
        const data    = imgData.data;
        const visited = new Uint8Array(w * h);

        const startIdx = (startY * w + startX) * 4;
        const sr = data[startIdx], sg = data[startIdx+1], sb = data[startIdx+2];

        const stack  = [startX, startY];
        const maskOut= new Uint8Array(w * h);
        visited[startY * w + startX] = 1;

        // FIX: Euclidean threshold (was Manhattan * 4; now Euclidean with well-calibrated scale)
        const sqThresh = (tolerance * 2.5) ** 2;

        // FIX: 8-connectivity — includes diagonal neighbors for smoother selections
        const dx = [1, -1, 0, 0, 1, 1, -1, -1];
        const dy = [0,  0, 1,-1, 1,-1,  1, -1];

        while (stack.length > 0) {
            const cy = stack.pop(), cx = stack.pop();
            maskOut[cy * w + cx] = 255;

            for (let d = 0; d < 8; d++) {
                const nx = cx + dx[d], ny = cy + dy[d];
                if (nx < 0 || nx >= w || ny < 0 || ny >= h) continue;
                const nPos = ny * w + nx;
                if (visited[nPos]) continue;
                visited[nPos] = 1;
                const p  = nPos * 4;
                // FIX: Euclidean color distance (perceptual, not Manhattan)
                const dr = sr - data[p], dg = sg - data[p+1], db = sb - data[p+2];
                if ((dr*dr + dg*dg + db*db) <= sqThresh) {
                    stack.push(nx, ny);
                }
            }
        }
        return maskOut;
    }

    let inpaintToolMode = 'brush';

    document.getElementById('btn-tool-brush')?.addEventListener('click', (e) => {
        inpaintToolMode = 'brush';
        e.currentTarget.style.background = 'var(--yellow-accent)'; e.currentTarget.style.color = '#000';
        const wandBtn = document.getElementById('btn-tool-wand');
        if (wandBtn) { wandBtn.style.background = ''; wandBtn.style.color = ''; }
    });
    document.getElementById('btn-tool-wand')?.addEventListener('click', (e) => {
        inpaintToolMode = 'wand';
        e.currentTarget.style.background = 'var(--yellow-accent)'; e.currentTarget.style.color = '#000';
        const brushBtn = document.getElementById('btn-tool-brush');
        if (brushBtn) { brushBtn.style.background = ''; brushBtn.style.color = ''; }
    });

    function handleInpaintInput(e, isInitialClick = false) {
        if (!isPaintingInpaint && inpaintToolMode === 'brush') return;
        const inpaintCanvas = document.getElementById('canvas-inpaint');
        const inpaintCtx    = inpaintCanvas.getContext('2d');
        const maskCtx       = maskCanvas.getContext('2d');
        const rect   = inpaintCanvas.getBoundingClientRect();
        const scaleX = inpaintCanvas.width  / rect.width;
        const scaleY = inpaintCanvas.height / rect.height;
        const x = Math.floor((e.clientX - rect.left) * scaleX);
        const y = Math.floor((e.clientY - rect.top)  * scaleY);
        if (x < 0 || y < 0 || x >= inpaintCanvas.width || y >= inpaintCanvas.height) return;
        const sizeVal = parseInt(document.getElementById('slider-inpaint-brush').value);

        if (inpaintToolMode === 'brush') {
            if (isInitialClick) {
                lastDrawX = x; lastDrawY = y;
                inpaintCtx.beginPath(); inpaintCtx.arc(x, y, sizeVal, 0, Math.PI * 2);
                inpaintCtx.fillStyle = 'rgba(245, 197, 24, 0.4)'; inpaintCtx.fill();
                maskCtx.beginPath();    maskCtx.arc(x, y, sizeVal, 0, Math.PI * 2);
                maskCtx.fillStyle = '#FFFFFF'; maskCtx.fill();
            } else {
                [inpaintCtx, maskCtx].forEach((ctx, idx) => {
                    ctx.beginPath(); ctx.lineCap = 'round'; ctx.lineJoin = 'round';
                    ctx.lineWidth   = sizeVal * 2;
                    ctx.strokeStyle = idx === 0 ? 'rgba(245, 197, 24, 0.4)' : '#FFFFFF';
                    ctx.moveTo(lastDrawX, lastDrawY); ctx.lineTo(x, y); ctx.stroke();
                });
                lastDrawX = x; lastDrawY = y;
            }
        } else if (inpaintToolMode === 'wand' && isInitialClick) {
            const maskArr  = nativeMagicWand(x, y, sizeVal);
            const maskData = maskCtx.getImageData(0, 0, maskCanvas.width, maskCanvas.height);
            const inpaintData = inpaintCtx.getImageData(0, 0, inpaintCanvas.width, inpaintCanvas.height);
            const w = inpaintCanvas.width, h = inpaintCanvas.height;

            for (let i = 0; i < maskArr.length; i++) {
                if (maskArr[i] === 255) {
                    const p = i * 4;
                    maskData.data[p] = maskData.data[p+1] = maskData.data[p+2] = maskData.data[p+3] = 255;

                    const cy = Math.floor(i / w), cx = i % w;
                    const isEdge = cx === 0 || cx === w-1 || cy === 0 || cy === h-1 ||
                                   maskArr[i-1] === 0 || maskArr[i+1] === 0 ||
                                   maskArr[i-w] === 0 || maskArr[i+w] === 0;
                    if (isEdge) {
                        for (let dy2 = -2; dy2 <= 2; dy2++) {
                            for (let dx2 = -2; dx2 <= 2; dx2++) {
                                const nx = cx + dx2, ny = cy + dy2;
                                if (nx >= 0 && nx < w && ny >= 0 && ny < h) {
                                    const ep = (ny * w + nx) * 4;
                                    inpaintData.data[ep]   = 245;
                                    inpaintData.data[ep+1] = 197;
                                    inpaintData.data[ep+2] = 24;
                                    inpaintData.data[ep+3] = 255;
                                }
                            }
                        }
                    }
                }
            }
            maskCtx.putImageData(maskData, 0, 0);
            inpaintCtx.putImageData(inpaintData, 0, 0);
        }
    }

    const inpaintCanvasEl = document.getElementById('canvas-inpaint');
    if (inpaintCanvasEl) {
        // Mouse events
        inpaintCanvasEl.addEventListener('mousedown', (e) => {
            isPaintingInpaint = true;
            saveInpaintState();
            handleInpaintInput(e, true);
        });
        inpaintCanvasEl.addEventListener('mousemove', (e) => {
            const cur = document.getElementById('brush-cursor-inpaint');
            if (cur) {
                if (inpaintToolMode === 'brush') {
                    cur.classList.remove('hidden');
                    const r = document.getElementById('slider-inpaint-brush').value;
                    const scaleX = inpaintCanvasEl.getBoundingClientRect().width / inpaintCanvasEl.width;
                    cur.style.width = cur.style.height = `${(r * 2) * scaleX}px`;
                    const rect = document.getElementById('wrapper-inpaint').getBoundingClientRect();
                    cur.style.left = `${e.clientX - rect.left}px`;
                    cur.style.top  = `${e.clientY - rect.top}px`;
                } else { cur.classList.add('hidden'); }
            }
            if (isPaintingInpaint && inpaintToolMode === 'brush') handleInpaintInput(e, false);
        });
        inpaintCanvasEl.addEventListener('mouseup',    () => { isPaintingInpaint = false; });
        inpaintCanvasEl.addEventListener('mouseleave', () => {
            isPaintingInpaint = false;
            const cur = document.getElementById('brush-cursor-inpaint');
            if (cur) cur.classList.add('hidden');
        });

        // FIX: Touch support for inpaint canvas
        inpaintCanvasEl.addEventListener('touchstart', (e) => {
            e.preventDefault();
            isPaintingInpaint = true;
            saveInpaintState();
            handleInpaintInput(e.touches[0], true);
        }, { passive: false });
        inpaintCanvasEl.addEventListener('touchmove', (e) => {
            e.preventDefault();
            if (isPaintingInpaint && inpaintToolMode === 'brush') handleInpaintInput(e.touches[0], false);
        }, { passive: false });
        inpaintCanvasEl.addEventListener('touchend', () => { isPaintingInpaint = false; }, { passive: false });
    }

    document.getElementById('btn-inpaint-process')?.addEventListener('click', () => {
        if (typeof cv === 'undefined') {
            alert("The Vision Engine is still loading. Please wait a moment and try again.");
            return;
        }
        const btn = document.getElementById('btn-inpaint-process');
        const originalText = btn.innerHTML;
        btn.innerHTML = '<i class="ph ph-spinner-gap"></i> Processing...';
        btn.disabled = true;

        if (inpaintOriginalImg) inpaintProcessHistory.push(inpaintOriginalImg.src);
        // FIX: Cap process history to prevent excessive memory usage
        if (inpaintProcessHistory.length > 5) inpaintProcessHistory.shift();

        setTimeout(() => {
            // FIX: All CV Mats declared outside try so they can be cleaned up in finally
            let srcRGBA = null, maskRGBA = null, src = null, mask = null, dst = null, M = null;
            try {
                const inpaintCanvas = document.getElementById('canvas-inpaint');
                const maskCtx       = maskCanvas.getContext('2d');

                srcRGBA  = cv.imread(inpaintCanvas);
                maskRGBA = cv.imread(maskCanvas);
                src = new cv.Mat(); mask = new cv.Mat(); dst = new cv.Mat();

                cv.cvtColor(srcRGBA,  src,  cv.COLOR_RGBA2RGB,  0);
                cv.cvtColor(maskRGBA, mask, cv.COLOR_RGBA2GRAY, 0);

                // Dilate mask slightly so boundary pixels are also inpainted
                M = cv.Mat.ones(3, 3, cv.CV_8U);
                cv.dilate(mask, mask, M, new cv.Point(-1,-1), 2);

                // FIX: Count selected pixels for adaptive inpaint radius
                const maskData = maskCtx.getImageData(0, 0, maskCanvas.width, maskCanvas.height).data;
                let selectedPixels = 0;
                for (let p = 0; p < maskData.length; p += 4) { if (maskData[p] > 127) selectedPixels++; }
                const estimatedRadius   = Math.sqrt(selectedPixels / Math.PI);
                const adaptiveRadius    = Math.max(3, Math.min(15, Math.round(estimatedRadius * 0.12)));

                // FIX: INPAINT_TELEA is faster and better quality than INPAINT_NS for most textures
                cv.inpaint(src, mask, dst, adaptiveRadius, cv.INPAINT_TELEA);
                cv.imshow(inpaintCanvas, dst);

                const newBase64 = inpaintCanvas.toDataURL();
                const tempImg   = new Image();
                tempImg.onload  = () => {
                    inpaintOriginalImg = tempImg;
                    maskCtx.fillStyle = '#000000';
                    maskCtx.fillRect(0, 0, maskCanvas.width, maskCanvas.height);
                    inpaintHistoryStack = [];
                    btn.innerHTML = originalText;
                    btn.disabled  = false;
                };
                tempImg.src = newBase64;

            } catch (err) {
                console.error("OpenCV Error:", err);
                alert("Error processing the image. Check the browser console for details.");
                btn.innerHTML = originalText;
                btn.disabled  = false;
            } finally {
                // FIX: Always clean up OpenCV Mats regardless of success or failure
                [srcRGBA, maskRGBA, src, mask, dst, M].forEach(m => {
                    if (m && !m.isDeleted()) m.delete();
                });
            }
        }, 50);
    });

}, 100);


// ============================================================
// FEATURE 4: IMAGE ENHANCER (LANCZOS-4 + UNSHARP MASK)
// FIX: corrected unsharp mask params (sigma 2→1, weight 2.0→1.5);
//      memory-safe Mat cleanup in finally; touch comparison slider
// ============================================================
setTimeout(() => {
    let enhanceMode = 'max';
    let currentEnhancedBlobURL = null;
    let enhanceOriginalName    = 'image';

    const btnEnhanceMax    = document.getElementById('btn-enhance-max');
    const btnEnhanceTarget = document.getElementById('btn-enhance-target');
    const targetContainer  = document.getElementById('target-size-container');

    btnEnhanceMax?.addEventListener('click', () => {
        enhanceMode = 'max';
        btnEnhanceMax.style.background    = 'var(--yellow-accent)'; btnEnhanceMax.style.color    = '#000';
        btnEnhanceTarget.style.background = '';                     btnEnhanceTarget.style.color = '';
        targetContainer.classList.add('hidden');
    });
    btnEnhanceTarget?.addEventListener('click', () => {
        enhanceMode = 'target';
        btnEnhanceTarget.style.background = 'var(--yellow-accent)'; btnEnhanceTarget.style.color = '#000';
        btnEnhanceMax.style.background    = '';                     btnEnhanceMax.style.color    = '';
        targetContainer.classList.remove('hidden');
    });

    document.getElementById('enhanceBtn')?.addEventListener('click', async () => {
        if (typeof cv === 'undefined') {
            alert("The Vision Engine is still loading. Please wait a few seconds.");
            return;
        }
        const fileInput      = document.getElementById('imageInput-enhance');
        const targetWidthInp = document.getElementById('enhance-target-width');
        const loader         = document.getElementById('loader-enhance');
        const resultSection  = document.getElementById('result-enhance');
        const btn            = document.getElementById('enhanceBtn');
        const statsText      = document.getElementById('stats-enhance');

        if (!fileInput.files.length) { alert("Please select an image first."); return; }
        if (enhanceMode === 'target' && !targetWidthInp.value) { alert("Please enter a target width."); return; }

        const file = fileInput.files[0];
        enhanceOriginalName = getBaseName(file.name);

        loader.style.display = 'block';
        resultSection.style.display = 'none';
        btn.style.display = 'none';

        setTimeout(async () => {
            // FIX: Declare Mats outside try so finally can clean them up
            let src = null, dst = null, blurred = null;
            try {
                const originalImg = await loadImage(file);

                src = cv.imread(originalImg);
                dst = new cv.Mat(); blurred = new cv.Mat();

                let newWidth, newHeight;
                if (enhanceMode === 'max') {
                    newWidth  = originalImg.width  * 2;
                    newHeight = originalImg.height * 2;
                } else {
                    newWidth  = parseInt(targetWidthInp.value);
                    newHeight = Math.round(newWidth * (originalImg.height / originalImg.width));
                }

                cv.resize(src, dst, new cv.Size(newWidth, newHeight), 0, 0, cv.INTER_LANCZOS4);

                // FIX: Industry-standard unsharp mask params
                //      sigma 1.0 (was 2) = tighter halo radius
                //      weight 0.5 (was 1.0) = subtler sharpening, no clipping artifacts
                //      Formula: output = 1.5*original - 0.5*blurred
                cv.GaussianBlur(dst, blurred, new cv.Size(0, 0), 1.0, 1.0);
                cv.addWeighted(dst, 1.5, blurred, -0.5, 0, dst);

                const tempCanvas  = document.createElement('canvas');
                tempCanvas.width  = newWidth;
                tempCanvas.height = newHeight;
                cv.imshow(tempCanvas, dst);

                // FIX: Use blob URL instead of large data URL string
                if (currentEnhancedBlobURL) URL.revokeObjectURL(currentEnhancedBlobURL);
                await new Promise(resolve => {
                    tempCanvas.toBlob(blob => {
                        currentEnhancedBlobURL = URL.createObjectURL(blob);
                        resolve();
                    }, 'image/jpeg', 0.95);
                });

                const imgBefore     = document.getElementById('img-enhance-before');
                const imgAfter      = document.getElementById('img-enhance-after');
                const compContainer = document.getElementById('enhance-comparison');

                imgBefore.src = originalImg.src;
                imgAfter.src  = currentEnhancedBlobURL;
                compContainer.style.aspectRatio = `${originalImg.width} / ${originalImg.height}`;

                const slider = document.getElementById('slider-enhance-compare');
                slider.value = 50;
                imgAfter.style.clipPath = 'polygon(0 0, 50% 0, 50% 100%, 0 100%)';
                document.getElementById('enhance-handle').style.left = '50%';

                statsText.innerHTML =
                    `<span style="color:var(--text-secondary)">Original:</span> ${originalImg.width} × ${originalImg.height}px &nbsp;→&nbsp; ` +
                    `<span style="color:var(--text-secondary)">Enhanced:</span> ${newWidth} × ${newHeight}px`;

                resultSection.style.display = 'block';
            } catch (error) {
                console.error("Enhance Error:", error);
                alert("Error during upscaling. The image may be too large for browser memory.");
            } finally {
                // FIX: Always clean up regardless of success or error
                [src, dst, blurred].forEach(m => { if (m && !m.isDeleted()) m.delete(); });
                loader.style.display = 'none';
                btn.style.display = 'block';
            }
        }, 100);
    });

    // Comparison slider – mouse
    document.getElementById('slider-enhance-compare')?.addEventListener('input', (e) => {
        const v = e.target.value;
        document.getElementById('img-enhance-after').style.clipPath = `polygon(0 0, ${v}% 0, ${v}% 100%, 0 100%)`;
        document.getElementById('enhance-handle').style.left = `${v}%`;
    });

    // FIX: Touch support for comparison slider
    addComparisonTouchSupport('slider-enhance-compare', 'img-enhance-after', 'enhance-handle');

    document.getElementById('download-enhance')?.addEventListener('click', (e) => {
        e.preventDefault();
        if (!currentEnhancedBlobURL) return;
        const a   = document.createElement('a');
        a.href     = currentEnhancedBlobURL;
        a.download = `${enhanceOriginalName}_Enhanced.jpg`;
        a.click();
    });
}, 200);


// ============================================================
// PROFESSIONAL RGB HISTOGRAM SCOPE
// FIX: match canvas.height to CSS display (150px);
//      fill curves under stroke for professional look
// ============================================================
function drawRGBScope(imageData, canvasId) {
    const scopeCanvas = document.getElementById(canvasId);
    if (!scopeCanvas) return;
    const sCtx = scopeCanvas.getContext('2d');

    // FIX: Height now matches the visual display height (no more squishing)
    scopeCanvas.width  = 512;
    scopeCanvas.height = 150;

    const data = imageData.data;
    const rCounts = new Array(256).fill(0);
    const gCounts = new Array(256).fill(0);
    const bCounts = new Array(256).fill(0);
    let maxCount = 0;

    for (let i = 0; i < data.length; i += 4) {
        rCounts[data[i]]++;   gCounts[data[i+1]]++; bCounts[data[i+2]]++;
        maxCount = Math.max(maxCount, rCounts[data[i]], gCounts[data[i+1]], bCounts[data[i+2]]);
    }

    sCtx.fillStyle = '#111111';
    sCtx.fillRect(0, 0, scopeCanvas.width, scopeCanvas.height);
    sCtx.globalCompositeOperation = 'screen';

    // FIX: Draw filled curves (industry-standard histogram look)
    const drawChannel = (counts, strokeColor, fillColor) => {
        sCtx.beginPath();
        sCtx.moveTo(0, scopeCanvas.height);
        for (let i = 0; i < 256; i++) {
            const x   = (i / 255) * scopeCanvas.width;
            const pct = Math.pow(counts[i] / maxCount, 0.5);
            const y   = scopeCanvas.height - pct * scopeCanvas.height * 0.9;
            sCtx.lineTo(x, y);
        }
        sCtx.lineTo(scopeCanvas.width, scopeCanvas.height);
        sCtx.closePath();
        sCtx.fillStyle   = fillColor;
        sCtx.fill();
        sCtx.strokeStyle = strokeColor;
        sCtx.lineWidth   = 1.5;
        // Re-draw just the top line for crisp stroke
        sCtx.beginPath();
        sCtx.moveTo(0, scopeCanvas.height);
        for (let i = 0; i < 256; i++) {
            const x   = (i / 255) * scopeCanvas.width;
            const pct = Math.pow(counts[i] / maxCount, 0.5);
            const y   = scopeCanvas.height - pct * scopeCanvas.height * 0.9;
            sCtx.lineTo(x, y);
        }
        sCtx.stroke();
    };

    drawChannel(rCounts, 'rgba(255, 60, 60, 0.9)',  'rgba(255, 60, 60, 0.25)');
    drawChannel(gCounts, 'rgba(50, 255, 50, 0.9)',   'rgba(50, 255, 50, 0.25)');
    drawChannel(bCounts, 'rgba(50, 120, 255, 0.9)',  'rgba(50, 120, 255, 0.25)');

    sCtx.globalCompositeOperation = 'source-over';
}


// ============================================================
// FEATURE 5: CINEMATIC COLOR GRADER (3D LUT ENGINE)
// FIX: before/after comparison; intensity slider; scope height
// ============================================================
setTimeout(() => {
    let currentGradedBlobURL = null;
    let gradeOriginalName    = 'image';
    let gradeOriginalImg     = null;   // FIX: store original for intensity blending
    let gradeGradedCanvas    = null;   // FIX: store graded result for intensity blending
    let gradeIntensityTimer  = null;

    function parseCubeLUT(text) {
        const lines = text.split('\n');
        let size = 0, data = [];
        for (let line of lines) {
            line = line.trim();
            if (line.startsWith('LUT_3D_SIZE')) {
                size = parseInt(line.split(/\s+/)[1]);
            } else if (/^-?[\d.]+\s+-?[\d.]+\s+-?[\d.]+$/.test(line)) {
                const parts = line.split(/\s+/).map(Number);
                data.push(parts[0], parts[1], parts[2]);
            }
        }
        if (size === 0 || data.length === 0) throw new Error("Invalid or unsupported .cube file.");
        return { size, data };
    }

    // Trilinear interpolation – mathematically exact
    function applyLUT(imageData, lut) {
        const { data }    = imageData;
        const lutSize     = lut.size;
        const lutData     = lut.data;
        const maxIdx      = lutSize - 1;
        const getIdx = (lr, lg, lb) => (lb * lutSize * lutSize + lg * lutSize + lr) * 3;

        for (let i = 0; i < data.length; i += 4) {
            const r = (data[i]   / 255) * maxIdx;
            const g = (data[i+1] / 255) * maxIdx;
            const b = (data[i+2] / 255) * maxIdx;
            const r0 = Math.floor(r), r1 = Math.min(r0+1, maxIdx);
            const g0 = Math.floor(g), g1 = Math.min(g0+1, maxIdx);
            const b0 = Math.floor(b), b1 = Math.min(b0+1, maxIdx);
            const rd = r - r0, gd = g - g0, bd = b - b0;

            const c000=getIdx(r0,g0,b0), c100=getIdx(r1,g0,b0);
            const c010=getIdx(r0,g1,b0), c110=getIdx(r1,g1,b0);
            const c001=getIdx(r0,g0,b1), c101=getIdx(r1,g0,b1);
            const c011=getIdx(r0,g1,b1), c111=getIdx(r1,g1,b1);

            for (let c = 0; c < 3; c++) {
                const c00 = lutData[c000+c]*(1-rd) + lutData[c100+c]*rd;
                const c10 = lutData[c010+c]*(1-rd) + lutData[c110+c]*rd;
                const c01 = lutData[c001+c]*(1-rd) + lutData[c101+c]*rd;
                const c11 = lutData[c011+c]*(1-rd) + lutData[c111+c]*rd;
                const c0  = c00*(1-gd) + c10*gd;
                const c1  = c01*(1-gd) + c11*gd;
                data[i+c] = Math.max(0, Math.min(255, (c0*(1-bd) + c1*bd) * 255));
            }
        }
        return imageData;
    }

    // FIX: Blend original and graded canvases at given intensity (0–1)
    //      Uses canvas compositing — GPU-accelerated, no pixel loop needed
    function applyGradeIntensity(intensity) {
        if (!gradeOriginalImg || !gradeGradedCanvas) return;
        const blendCanvas = document.createElement('canvas');
        blendCanvas.width  = gradeGradedCanvas.width;
        blendCanvas.height = gradeGradedCanvas.height;
        const blendCtx = blendCanvas.getContext('2d');
        blendCtx.drawImage(gradeOriginalImg, 0, 0, blendCanvas.width, blendCanvas.height);
        blendCtx.globalAlpha = intensity;
        blendCtx.drawImage(gradeGradedCanvas, 0, 0);
        blendCtx.globalAlpha = 1;

        if (currentGradedBlobURL) URL.revokeObjectURL(currentGradedBlobURL);
        blendCanvas.toBlob(blob => {
            currentGradedBlobURL = URL.createObjectURL(blob);
            const afterImg = document.getElementById('img-grade-after');
            if (afterImg) afterImg.src = currentGradedBlobURL;
        }, 'image/jpeg', 0.95);
    }

    // FIX: Intensity slider wires up to real-time blend
    document.getElementById('slider-grade-intensity')?.addEventListener('input', (e) => {
        const pct = e.target.value;
        const valLabel = document.getElementById('grade-intensity-val');
        if (valLabel) valLabel.textContent = `${pct}%`;
        clearTimeout(gradeIntensityTimer);
        gradeIntensityTimer = setTimeout(() => applyGradeIntensity(pct / 100), 40);
    });

    document.getElementById('gradeBtn')?.addEventListener('click', async () => {
        const imgInput    = document.getElementById('imageInput-grade');
        const lutInput    = document.getElementById('lutInput-grade');
        const loader      = document.getElementById('loader-grade');
        const resultSection = document.getElementById('result-grade');
        const btn         = document.getElementById('gradeBtn');

        if (!imgInput.files.length || !lutInput.files.length) {
            alert("Please select both a photo and a .cube LUT file."); return;
        }

        const file = imgInput.files[0];
        gradeOriginalName = getBaseName(file.name);

        loader.style.display = 'block';
        resultSection.style.display = 'none';
        btn.style.display = 'none';

        try {
            const lutText = await new Promise((resolve, reject) => {
                const reader = new FileReader();
                reader.onload = e => resolve(e.target.result);
                reader.onerror = reject;
                reader.readAsText(lutInput.files[0]);
            });

            const img = await loadImage(file);
            gradeOriginalImg = img;  // FIX: store for intensity blending

            // Reset intensity slider to 100%
            const intensitySlider = document.getElementById('slider-grade-intensity');
            if (intensitySlider) intensitySlider.value = 100;
            const valLabel = document.getElementById('grade-intensity-val');
            if (valLabel) valLabel.textContent = '100%';

            setTimeout(() => {
                try {
                    const lut = parseCubeLUT(lutText);

                    const canvas = document.createElement('canvas');
                    canvas.width  = img.width;
                    canvas.height = img.height;
                    const ctx = canvas.getContext('2d');
                    ctx.drawImage(img, 0, 0);

                    let imageData = ctx.getImageData(0, 0, canvas.width, canvas.height);
                    imageData = applyLUT(imageData, lut);
                    ctx.putImageData(imageData, 0, 0);

                    gradeGradedCanvas = canvas;  // FIX: store for intensity blending

                    // FIX: Setup before/after comparison
                    const beforeImg = document.getElementById('img-grade-before');
                    const afterImg  = document.getElementById('img-grade-after');
                    const compContainer = document.getElementById('grade-comparison');

                    if (beforeImg) beforeImg.src = img.src;

                    if (currentGradedBlobURL) URL.revokeObjectURL(currentGradedBlobURL);
                    canvas.toBlob(blob => {
                        currentGradedBlobURL = URL.createObjectURL(blob);
                        if (afterImg) afterImg.src = currentGradedBlobURL;
                    }, 'image/jpeg', 0.95);

                    if (compContainer) {
                        compContainer.style.aspectRatio = `${img.width} / ${img.height}`;
                        const gradeSlider = document.getElementById('slider-grade-compare');
                        if (gradeSlider) {
                            gradeSlider.value = 50;
                            const afterEl = document.getElementById('img-grade-after');
                            if (afterEl) afterEl.style.clipPath = 'polygon(0 0, 50% 0, 50% 100%, 0 100%)';
                            const handleEl = document.getElementById('grade-handle');
                            if (handleEl) handleEl.style.left = '50%';
                        }
                    }

                    // Draw histogram scope from the graded image
                    drawRGBScope(imageData, 'canvas-scope');
                    resultSection.style.display = 'block';

                } catch (err) {
                    alert("Error processing the LUT. Ensure it is a valid .cube file.");
                    console.error(err);
                } finally {
                    loader.style.display = 'none';
                    btn.style.display = 'block';
                }
            }, 100);

        } catch (error) {
            alert("Failed to load files.");
            console.error(error);
            loader.style.display = 'none';
            btn.style.display = 'block';
        }
    });

    // FIX: Before/After comparison slider – mouse events
    document.getElementById('slider-grade-compare')?.addEventListener('input', (e) => {
        const v = e.target.value;
        const afterImg  = document.getElementById('img-grade-after');
        const handleEl  = document.getElementById('grade-handle');
        if (afterImg)  afterImg.style.clipPath = `polygon(0 0, ${v}% 0, ${v}% 100%, 0 100%)`;
        if (handleEl)  handleEl.style.left = `${v}%`;
    });
    // FIX: touch support for grade comparison slider
    addComparisonTouchSupport('slider-grade-compare', 'img-grade-after', 'grade-handle');

    document.getElementById('download-grade')?.addEventListener('click', (e) => {
        e.preventDefault();
        if (!currentGradedBlobURL) return;
        const a = document.createElement('a');
        a.href     = currentGradedBlobURL;
        a.download = `${gradeOriginalName}_ColorGraded.jpg`;
        a.click();
    });

}, 300);


// ============================================================
// FEATURE 6: PALETTE EXTRACTOR
// FIX: k-means++ init; 200×200 sample; convergence check;
//      LUT size 32→33 (standard spec); copy-hex on swatch click
// ============================================================
setTimeout(() => {
    let currentPaletteColors  = [];
    let currentPaletteDataURL = null;
    let currentLutBlobURL     = null;
    let paletteOriginalName   = 'image';

    // FIX: k-means++ initialization — weighted distance-squared seeding
    //      gives dramatically better cluster seeds vs purely random
    function kMeansPlusPlus(pixels, k) {
        const centroids = [pixels[Math.floor(Math.random() * pixels.length)]];
        while (centroids.length < k) {
            const distances = pixels.map(p => {
                let minDist = Infinity;
                for (const c of centroids) {
                    const d = (p[0]-c[0])**2 + (p[1]-c[1])**2 + (p[2]-c[2])**2;
                    if (d < minDist) minDist = d;
                }
                return minDist;
            });
            const total = distances.reduce((a, b) => a + b, 0);
            let rand = Math.random() * total, cumulative = 0;
            for (let i = 0; i < pixels.length; i++) {
                cumulative += distances[i];
                if (cumulative >= rand) { centroids.push(pixels[i]); break; }
            }
        }
        return centroids;
    }

    document.getElementById('extractBtn')?.addEventListener('click', () => {
        const fileInput    = document.getElementById('imageInput-palette');
        const loader       = document.getElementById('loader-palette');
        const resultSection= document.getElementById('result-palette');
        const btn          = document.getElementById('extractBtn');

        if (!fileInput.files.length) { alert("Please select an image first."); return; }

        const file = fileInput.files[0];
        paletteOriginalName = getBaseName(file.name);

        loader.style.display = 'block';
        resultSection.style.display = 'none';
        btn.style.display = 'none';

        setTimeout(async () => {
            try {
                const img = await loadImage(file);
                document.getElementById('preview-palette-img').src = img.src;

                // FIX: 200×200 sample (40K pixels vs 10K) — much more accurate for complex images
                const SAMPLE_SIZE = 200;
                const tempCanvas  = document.createElement('canvas');
                const tempCtx     = tempCanvas.getContext('2d');
                tempCanvas.width  = SAMPLE_SIZE;
                tempCanvas.height = SAMPLE_SIZE;
                tempCtx.drawImage(img, 0, 0, SAMPLE_SIZE, SAMPLE_SIZE);

                const imgData = tempCtx.getImageData(0, 0, SAMPLE_SIZE, SAMPLE_SIZE).data;
                const pixels  = [];
                for (let i = 0; i < imgData.length; i += 4) {
                    if (imgData[i+3] > 127) pixels.push([imgData[i], imgData[i+1], imgData[i+2]]);
                }

                const k = 5;
                // FIX: k-means++ initialization
                let centroids = kMeansPlusPlus(pixels, k);

                // FIX: Up to 20 iterations with convergence check
                const MAX_ITER = 20;
                for (let iter = 0; iter < MAX_ITER; iter++) {
                    const clusters = Array.from({ length: k }, () => []);
                    for (const p of pixels) {
                        let minDist = Infinity, cIdx = 0;
                        for (let i = 0; i < k; i++) {
                            const c    = centroids[i];
                            const dist = (p[0]-c[0])**2 + (p[1]-c[1])**2 + (p[2]-c[2])**2;
                            if (dist < minDist) { minDist = dist; cIdx = i; }
                        }
                        clusters[cIdx].push(p);
                    }

                    let moved = false;
                    for (let i = 0; i < k; i++) {
                        if (clusters[i].length === 0) continue;
                        const sum  = [0,0,0];
                        for (const p of clusters[i]) { sum[0]+=p[0]; sum[1]+=p[1]; sum[2]+=p[2]; }
                        const newC = [
                            Math.round(sum[0]/clusters[i].length),
                            Math.round(sum[1]/clusters[i].length),
                            Math.round(sum[2]/clusters[i].length)
                        ];
                        // FIX: detect convergence — stop early if no centroid moved
                        const dc = centroids[i];
                        if (Math.abs(newC[0]-dc[0]) + Math.abs(newC[1]-dc[1]) + Math.abs(newC[2]-dc[2]) > 0) moved = true;
                        centroids[i] = newC;
                    }
                    if (!moved) break;  // converged
                }

                currentPaletteColors = centroids.sort((a, b) => {
                    const lumA = 0.299*a[0] + 0.587*a[1] + 0.114*a[2];
                    const lumB = 0.299*b[0] + 0.587*b[1] + 0.114*b[2];
                    return lumA - lumB;
                });

                // Draw swatch canvas
                const pCanvas = document.getElementById('canvas-palette');
                const pCtx    = pCanvas.getContext('2d');
                pCanvas.width  = 1000;
                pCanvas.height = 300;
                const swatchW  = pCanvas.width / 5;

                currentPaletteColors.forEach((color, i) => {
                    pCtx.fillStyle = `rgb(${color[0]}, ${color[1]}, ${color[2]})`;
                    pCtx.fillRect(i * swatchW, 0, swatchW, pCanvas.height);
                    const hex = '#' + color.map(c => c.toString(16).padStart(2, '0')).join('').toUpperCase();
                    const lum = 0.299*color[0] + 0.587*color[1] + 0.114*color[2];
                    pCtx.fillStyle  = lum > 128 ? 'rgba(0,0,0,0.7)' : 'rgba(255,255,255,0.9)';
                    pCtx.font       = 'bold 26px -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif';
                    pCtx.textAlign  = 'center';
                    pCtx.fillText(hex, (i * swatchW) + (swatchW / 2), pCanvas.height - 28);
                });
                currentPaletteDataURL = pCanvas.toDataURL('image/png');

                // FIX: Click swatch to copy hex to clipboard
                pCanvas.addEventListener('click', (e) => {
                    const rect   = pCanvas.getBoundingClientRect();
                    const xClick = (e.clientX - rect.left) / rect.width;
                    const colIdx = Math.min(4, Math.floor(xClick * 5));
                    const color  = currentPaletteColors[colIdx];
                    if (!color) return;
                    const hex = '#' + color.map(c => c.toString(16).padStart(2, '0')).join('').toUpperCase();
                    navigator.clipboard.writeText(hex).then(() => {
                        // Brief visual feedback
                        const orig = pCanvas.style.outline;
                        pCanvas.style.outline = `3px solid ${hex}`;
                        setTimeout(() => { pCanvas.style.outline = orig; }, 700);
                    }).catch(() => {});
                }, { once: false });

                // -------------------------------------------------------
                // GEOMETRIC 3D COLOR WARPING ENGINE
                // FIX: lutSize 32→33 (standard .cube spec sizes: 17, 33, 65)
                //      Added DOMAIN_MIN/DOMAIN_MAX for spec compliance
                // -------------------------------------------------------
                const lutSize = 33;
                let lutText   = `TITLE "Polysh Cinematic 3D LUT"\nDOMAIN_MIN 0.000000 0.000000 0.000000\nDOMAIN_MAX 1.000000 1.000000 1.000000\nLUT_3D_SIZE ${lutSize}\n`;

                for (let b = 0; b < lutSize; b++) {
                    for (let g = 0; g < lutSize; g++) {
                        for (let r = 0; r < lutSize; r++) {
                            const cr = r / (lutSize - 1);
                            const cg = g / (lutSize - 1);
                            const cb = b / (lutSize - 1);

                            // Vector distance: nearest palette color in 3D space
                            let minDist = Infinity, targetColor = [0,0,0];
                            for (const c of currentPaletteColors) {
                                const pr = c[0]/255, pg = c[1]/255, pb = c[2]/255;
                                const dist = Math.sqrt((cr-pr)**2 + (cg-pg)**2 + (cb-pb)**2);
                                if (dist < minDist) { minDist = dist; targetColor = [pr, pg, pb]; }
                            }

                            // Skin tone protection (hue ~0-35°)
                            const cMax   = Math.max(cr, cg, cb), cMin = Math.min(cr, cg, cb);
                            const delta  = cMax - cMin;
                            let hue = 0;
                            if (delta !== 0) {
                                if (cMax === cr)      hue = 60 * (((cg - cb) / delta) % 6);
                                else if (cMax === cg) hue = 60 * (((cb - cr) / delta) + 2);
                                else                  hue = 60 * (((cr - cg) / delta) + 4);
                            }
                            if (hue < 0) hue += 360;
                            const sat = cMax === 0 ? 0 : delta / cMax;

                            let skinProtection = 1.0;
                            if ((hue <= 35 || hue >= 340) && sat > 0.15 && sat < 0.7 && cMax > 0.25) {
                                const hueDist    = Math.min(Math.abs(hue - 15), 360 - Math.abs(hue - 15));
                                const skinWeight = Math.max(0, 1.0 - (hueDist / 20.0));
                                skinProtection   = 1.0 - (skinWeight * 0.8);
                            }

                            // Luma-based roll-off (protects pure highlights and shadows)
                            const luma      = 0.299*cr + 0.587*cg + 0.114*cb;
                            const rollOff   = Math.pow(Math.sin(luma * Math.PI), 0.8);
                            const pullFactor= 0.40 * rollOff * skinProtection;

                            const outR = cr + (targetColor[0] - cr) * pullFactor;
                            const outG = cg + (targetColor[1] - cg) * pullFactor;
                            const outB = cb + (targetColor[2] - cb) * pullFactor;

                            lutText += `${outR.toFixed(6)} ${outG.toFixed(6)} ${outB.toFixed(6)}\n`;
                        }
                    }
                }

                const lutBlob = new Blob([lutText], { type: 'text/plain' });
                if (currentLutBlobURL) URL.revokeObjectURL(currentLutBlobURL);
                currentLutBlobURL = URL.createObjectURL(lutBlob);

                resultSection.style.display = 'block';
            } catch (err) {
                console.error("Palette Extraction Error:", err);
                alert("An error occurred while extracting the palette.");
            } finally {
                loader.style.display = 'none';
                btn.style.display = 'block';
            }
        }, 100);
    });

    document.getElementById('download-palette-img')?.addEventListener('click', (e) => {
        e.preventDefault();
        if (!currentPaletteDataURL) return;
        const a = document.createElement('a');
        a.href     = currentPaletteDataURL;
        a.download = `${paletteOriginalName}_PaletteSwatch.png`;
        a.click();
    });

    document.getElementById('download-palette-lut')?.addEventListener('click', (e) => {
        e.preventDefault();
        if (!currentLutBlobURL) return;
        const a = document.createElement('a');
        a.href     = currentLutBlobURL;
        a.download = `${paletteOriginalName}_Cinematic.cube`;
        a.click();
    });

}, 400);

