import { processAudio, createWavFromBuffer, generateSpectrogram } from './audio_core.js';

// Elements
const targetInput = document.getElementById('target-input');
const coverInput = document.getElementById('cover-input');
const targetZone = document.getElementById('target-drop-zone');
const coverZone = document.getElementById('cover-drop-zone');
const processBtn = document.getElementById('process-btn');
const statusMsg = document.getElementById('status-msg');
const thresholdInput = document.getElementById('threshold');
const thresholdVal = document.getElementById('threshold-val');
const boostInput = document.getElementById('boost');
const boostVal = document.getElementById('boost-val');
const nfftInput = document.getElementById('n-fft');
const hopInput = document.getElementById('hop-length');
const resultSection = document.getElementById('result-section');
const stegoAudio = document.getElementById('stego-audio');
const monoAudio = document.getElementById('mono-audio');
const downloadBtn = document.getElementById('download-btn');

// State
let targetBuffer = null;
let coverBuffer = null;
let stegoBuffer = null; // AudioBuffer

// UI Handlers
function setupDropZone(zone, input, labelId, cb) {
    zone.addEventListener('dragover', (e) => {
        e.preventDefault();
        zone.classList.add('drag-over');
    });

    zone.addEventListener('dragleave', () => {
        zone.classList.remove('drag-over');
    });

    zone.addEventListener('drop', (e) => {
        e.preventDefault();
        zone.classList.remove('drag-over');
        if (e.dataTransfer.files.length) {
            handleFile(e.dataTransfer.files[0], zone, labelId, cb);
        }
    });

    input.addEventListener('change', (e) => {
        if (e.target.files.length) {
            handleFile(e.target.files[0], zone, labelId, cb);
        }
    });
}

async function handleFile(file, zone, labelId, cb) {
    const info = zone.querySelector('.file-info');
    info.textContent = `Loading ${file.name}...`;

    try {
        const arrayBuffer = await file.arrayBuffer();
        const ctx = new (window.AudioContext || window.webkitAudioContext)();
        const audioBuffer = await ctx.decodeAudioData(arrayBuffer);

        info.textContent = `${file.name} (${audioBuffer.duration.toFixed(1)}s, ${audioBuffer.numberOfChannels}ch)`;
        zone.classList.add('has-file');
        cb(audioBuffer);
        ctx.close();
    } catch (e) {
        console.error(e);
        info.textContent = "Error loading file";
        zone.classList.remove('has-file');
        cb(null);
    }
    updateState();
}

function updateState() {
    if (targetBuffer) {
        processBtn.disabled = false;
    } else {
        processBtn.disabled = true;
    }
}

// Interactions
setupDropZone(targetZone, targetInput, 'target-file-info', (buf) => { targetBuffer = buf; });
setupDropZone(coverZone, coverInput, 'cover-file-info', (buf) => { coverBuffer = buf; });

thresholdInput.addEventListener('input', () => {
    thresholdVal.textContent = `${thresholdInput.value} dB`;
});

boostInput.addEventListener('input', () => {
    boostVal.textContent = `${boostInput.value} dB`;
});

const progressBar = document.getElementById('progress-bar');
const progressContainer = document.getElementById('progress-container');

processBtn.addEventListener('click', async () => {
    if (!targetBuffer) return;

    processBtn.disabled = true;
    statusMsg.textContent = "Starting...";
    progressBar.style.width = '0%';
    progressContainer.classList.remove('hidden');
    resultSection.classList.add('hidden');

    try {
        await new Promise(r => setTimeout(r, 50));

        const result = await processAudio({
            target: targetBuffer,
            cover: coverBuffer,
            thresholdDb: parseFloat(thresholdInput.value),
            centerBoostDb: parseFloat(boostInput.value),
            n_fft: parseInt(nfftInput.value),
            hop_length: parseInt(hopInput.value),
            onProgress: (msg, percent) => {
                statusMsg.textContent = msg;
                progressBar.style.width = `${percent * 100}%`;
            }
        });

        stegoBuffer = result.stego;

        statusMsg.textContent = "Finalizing Visualization...";
        progressBar.style.width = '100%';

        // Setup Players
        const stegoBlob = createWavFromBuffer(result.stego);
        stegoAudio.src = URL.createObjectURL(stegoBlob);

        const monoBlob = createWavFromBuffer(result.mono);
        monoAudio.src = URL.createObjectURL(monoBlob);

        // Visualize
        const stegoCanvas = document.getElementById('stego-spectrogram');
        const monoCanvas = document.getElementById('mono-spectrogram');

        if (stegoCanvas && monoCanvas) {
            statusMsg.textContent = "Generating Spectrogram (Stego)...";
            await generateSpectrogram(result.stego, stegoCanvas, (p) => {
                progressBar.style.width = `${p * 100}%`;
            });

            statusMsg.textContent = "Generating Spectrogram (Mono Check)...";
            await generateSpectrogram(result.mono, monoCanvas, (p) => {
                progressBar.style.width = `${p * 100}%`;
            });
        }

        statusMsg.textContent = "Done!";

        // Setup Download
        downloadBtn.onclick = () => {
            const a = document.createElement('a');
            a.href = stegoAudio.src;
            a.download = 'nemui_stego.wav';
            a.click();
        };

        resultSection.classList.remove('hidden');

    } catch (e) {
        console.error(e);
        statusMsg.textContent = "Error: " + e.message;
    } finally {
        processBtn.disabled = false;
    }
});
