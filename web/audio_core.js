// audio_core.js

// Helper to yield control to UI
const yieldUI = () => new Promise(r => setTimeout(r, 0));

export async function processAudio({ target, cover, thresholdDb, centerBoostDb = 0.0, n_fft = 2048, hop_length = 512, onProgress }) {
    const ctx = new OfflineAudioContext(2, target.length, target.sampleRate); // Use target SR

    const sr = target.sampleRate;

    // 1. Prepare Signals
    // Convert target to Mono for analysis
    const targetMono = getMonoData(target);

    // Check durations
    const durationSample = targetMono.length;

    // Prepare Source (Noise or Cover)
    let sourceLeft, sourceRight;

    if (cover) {
        let processedCover = cover;

        // Resample cover if needed
        if (cover.sampleRate !== sr) {
            if (onProgress) onProgress("Resampling Cover...", 0.05);
            processedCover = await resampleBuffer(cover, sr);
            await yieldUI();
        }

        const coverMono = getMonoData(processedCover);
        // Loop cover to match target
        const looped = new Float32Array(durationSample);
        for (let i = 0; i < durationSample; i++) {
            looped[i] = coverMono[i % coverMono.length];
        }
        sourceLeft = looped; // Initially mono
    } else {
        // Generate Pink Noise (1/f) - Paul Kellet's refined method
        sourceLeft = new Float32Array(durationSample);
        let b0 = 0, b1 = 0, b2 = 0, b3 = 0, b4 = 0, b5 = 0, b6 = 0;

        // Warm-up to avoid initial transient "thump"
        for (let i = 0; i < 4096; i++) {
            const white = Math.random() * 2 - 1;
            b0 = 0.99886 * b0 + white * 0.0555179;
            b1 = 0.99332 * b1 + white * 0.0750759;
            b2 = 0.96900 * b2 + white * 0.1538520;
            b3 = 0.86650 * b3 + white * 0.3104856;
            b4 = 0.55000 * b4 + white * 0.5329522;
            b5 = -0.7616 * b5 - white * 0.0168980;
            b6 = white * 0.115926;
        }

        for (let i = 0; i < durationSample; i++) {
            const white = Math.random() * 2 - 1;
            b0 = 0.99886 * b0 + white * 0.0555179;
            b1 = 0.99332 * b1 + white * 0.0750759;
            b2 = 0.96900 * b2 + white * 0.1538520;
            b3 = 0.86650 * b3 + white * 0.3104856;
            b4 = 0.55000 * b4 + white * 0.5329522;
            b5 = -0.7616 * b5 - white * 0.0168980;
            const pink = b0 + b1 + b2 + b3 + b4 + b5 + b6 + white * 0.5362;
            b6 = white * 0.115926;
            sourceLeft[i] = pink;
        }

        // Normalize (Remove DC offset + Scale to 0.5 peak)
        // Matches Python: noise = noise / np.max(np.abs(noise)) * 0.5
        let sum = 0;
        for (let i = 0; i < durationSample; i++) sum += sourceLeft[i];
        const mean = sum / durationSample;

        let maxVal = 0;
        for (let i = 0; i < durationSample; i++) {
            sourceLeft[i] -= mean; // Remove DC
            const abs = Math.abs(sourceLeft[i]);
            if (abs > maxVal) maxVal = abs;
        }

        if (maxVal > 0) {
            const scale = 0.5 / maxVal;
            for (let i = 0; i < durationSample; i++) {
                sourceLeft[i] *= scale;
            }
        }
    }

    // 2. STFT
    const window = createHannWindow(n_fft);

    if (onProgress) onProgress("STFT (Target)...", 0.1);
    await yieldUI();
    const targetSTFT = await stft(targetMono, n_fft, hop_length, window, (p) => {
        if (onProgress) onProgress("STFT (Target)...", 0.1 + p * 0.15);
    });

    if (onProgress) onProgress("STFT (Source)...", 0.25);
    await yieldUI();
    const sourceSTFT = await stft(sourceLeft, n_fft, hop_length, window, (p) => {
        if (onProgress) onProgress("STFT (Source)...", 0.25 + p * 0.15);
    });

    // 3. Mask & Panning
    if (onProgress) onProgress("Panning...", 0.4);
    const [leftSTFT, rightSTFT] = await applySpectralPanning(sourceSTFT, targetSTFT, thresholdDb, centerBoostDb, (p) => {
        if (onProgress) onProgress("Panning...", 0.4 + p * 0.2);
    });

    // 4. ISTFT
    if (onProgress) onProgress("ISTFT (Left)...", 0.6);
    const leftOut = await istft(leftSTFT, n_fft, hop_length, window, durationSample, (p) => {
        if (onProgress) onProgress("ISTFT (Left)...", 0.6 + p * 0.2);
    });

    if (onProgress) onProgress("ISTFT (Right)...", 0.8);
    const rightOut = await istft(rightSTFT, n_fft, hop_length, window, durationSample, (p) => {
        if (onProgress) onProgress("ISTFT (Right)...", 0.8 + p * 0.2);
    });

    if (onProgress) onProgress("Finalizing...", 0.95);

    // 5. Create AudioBuffer for result
    const outBuffer = new AudioBuffer({ length: durationSample, numberOfChannels: 2, sampleRate: sr });
    outBuffer.copyToChannel(leftOut, 0);
    outBuffer.copyToChannel(rightOut, 1);

    // 6. Create Mono Simulation
    const monoOut = new Float32Array(durationSample);
    for (let i = 0; i < durationSample; i++) {
        monoOut[i] = (leftOut[i] + rightOut[i]) / 2;
    }
    const monoBuffer = new AudioBuffer({ length: durationSample, numberOfChannels: 1, sampleRate: sr });
    monoBuffer.copyToChannel(monoOut, 0);

    return { stego: outBuffer, mono: monoBuffer };
}

function getMonoData(audioBuffer) {
    const ch0 = audioBuffer.getChannelData(0);
    if (audioBuffer.numberOfChannels === 1) return ch0;
    const ch1 = audioBuffer.getChannelData(1);
    const mono = new Float32Array(ch0.length);
    for (let i = 0; i < ch0.length; i++) {
        mono[i] = (ch0[i] + ch1[i]) / 2;
    }
    return mono;
}

// --- Digital Signal Processing ---

// Simple complex number structure: { re: float, im: float } or just parallel arrays.
// For performance in JS, we'll use parallel arrays of Float32Array for Real and Imag.

function createHannWindow(size) {
    const win = new Float32Array(size);
    for (let i = 0; i < size; i++) {
        win[i] = 0.5 * (1 - Math.cos((2 * Math.PI * i) / size));
    }
    return win;
}

// Basic FFT implementation (Cooley-Tukey)
// Note: This is a naive implementation. For prod, use a library like kissfft-js or WebAssembly.
// Given constraints, I'll write a recursive or simple iterative one. 
// Since n_fft is 2048 (power of 2), standard Radix-2 is fine.

function fft(inputReal, inputImag) {
    const n = inputReal.length;
    if (n <= 1) return;

    const half = n / 2;
    const evenReal = new Float32Array(half);
    const evenImag = new Float32Array(half);
    const oddReal = new Float32Array(half);
    const oddImag = new Float32Array(half);

    for (let i = 0; i < half; i++) {
        evenReal[i] = inputReal[2 * i];
        evenImag[i] = inputImag[2 * i];
        oddReal[i] = inputReal[2 * i + 1];
        oddImag[i] = inputImag[2 * i + 1];
    }

    fft(evenReal, evenImag);
    fft(oddReal, oddImag);

    for (let k = 0; k < half; k++) {
        const angle = -2 * Math.PI * k / n;
        const wReal = Math.cos(angle);
        const wImag = Math.sin(angle);

        // t = w * odd[k]
        const tReal = wReal * oddReal[k] - wImag * oddImag[k];
        const tImag = wReal * oddImag[k] + wImag * oddReal[k];

        inputReal[k] = evenReal[k] + tReal;
        inputImag[k] = evenImag[k] + tImag;
        inputReal[k + half] = evenReal[k] - tReal;
        inputImag[k + half] = evenImag[k] - tImag;
    }
}

function ifft(inputReal, inputImag) {
    const n = inputReal.length;
    // Conjugate -> FFT -> Conjugate / n
    // Conjugate just means negating Imag part
    for (let i = 0; i < n; i++) inputImag[i] = -inputImag[i];
    fft(inputReal, inputImag);
    for (let i = 0; i < n; i++) {
        inputImag[i] = -inputImag[i];
        inputReal[i] /= n;
        inputImag[i] /= n;
    }
}

// Short-Time Fourier Transform
// Async STFT
// Implements center=True (Zero Padding) to match Librosa defaults
async function stft(signal, n_fft, hop_length, window, progressCb) {
    // Pad signal with n_fft / 2 zeros on both sides (mode='constant' default in librosa)
    const pad = Math.floor(n_fft / 2);
    // Be careful with large allocations, but this is necessary for correct alignment.
    const paddedLen = signal.length + 2 * pad;
    const paddedSignal = new Float32Array(paddedLen);
    paddedSignal.set(signal, pad); // Center the signal by placing it at offset 'pad'

    // Apply Reflect Padding (mirroring around the edge, excluding the edge itself)
    // Matches Python: np.pad(signal, pad, mode='reflect')
    // Left Pad
    for (let i = 0; i < pad; i++) {
        // signal[0] is the mirror point. We want signal[1], signal[2]...
        // paddedSignal[pad - 1 - i] corresponds to signal[1 + i]
        if (1 + i < signal.length) {
            paddedSignal[pad - 1 - i] = signal[1 + i];
        }
    }
    // Right Pad
    for (let i = 0; i < pad; i++) {
        // signal[end] is mirror point. We want signal[end-1], signal[end-2]...
        // paddedSignal[pad + length + i] corresponds to signal[length - 2 - i]
        if (signal.length - 2 - i >= 0) {
            paddedSignal[pad + signal.length + i] = signal[signal.length - 2 - i];
        }
    }

    // Calculate num_frames based on padded length
    const num_frames = Math.floor((paddedLen - n_fft) / hop_length) + 1;
    const real = [];
    const imag = [];

    for (let i = 0; i < num_frames; i++) {
        const start = i * hop_length;
        const segment = paddedSignal.slice(start, start + n_fft);

        const segReal = new Float32Array(n_fft);
        const segImag = new Float32Array(n_fft);
        for (let j = 0; j < n_fft; j++) {
            segReal[j] = segment[j] * window[j];
        }

        fft(segReal, segImag);
        real.push(segReal);
        imag.push(segImag);

        if (i % 100 === 0) {
            if (progressCb) progressCb(i / num_frames);
            await yieldUI();
        }
    }

    return { real, imag, n_fft, hop_length, num_frames };
}

// Inverse STFT (Overlap-Add)
// Async ISTFT (Windowed-Overlap-Add with Normalization)
// Matches librosa.istft behavior: windowing + overlap-add + normalization by window sum
// Expects outputLen to be the ORIGINAL unpadded length
async function istft(stftData, n_fft, hop_length, window, outputLen, progressCb) {
    const { real, imag } = stftData;
    const num_frames = real.length;

    // We reconstruct the FULL padded signal first
    // Padded length ~ num_frames * hop + n_fft
    // We use a safe large buffer or calculate exactly.
    // num_frames comes from (L+2*pad - n_fft)/hop + 1
    // Reconstructed length roughly (num_frames-1)*hop + n_fft
    const paddedLen = (num_frames - 1) * hop_length + n_fft;
    const output = new Float32Array(paddedLen);
    const windowSum = new Float32Array(paddedLen);

    // Calculate Synthesis Window (same as Analysis for Hann)
    const synWindow = window;

    for (let i = 0; i < num_frames; i++) {
        const start = i * hop_length;
        const frameReal = new Float32Array(real[i]);
        const frameImag = new Float32Array(imag[i]);

        ifft(frameReal, frameImag);

        for (let j = 0; j < n_fft; j++) {
            if (start + j < paddedLen) {
                // Apply Synthesis Window
                const val = frameReal[j] * synWindow[j];
                output[start + j] += val;
                // Accumulate Window Sum for Normalization
                windowSum[start + j] += window[j] * synWindow[j];
            }
        }

        if (i % 100 === 0) {
            if (progressCb) progressCb(i / num_frames);
            await yieldUI();
        }
    }

    // Normalize
    for (let i = 0; i < paddedLen; i++) {
        if (windowSum[i] > 1e-6) {
            output[i] /= windowSum[i];
        }
    }

    // Trim padding to return original length (center=True inverse)
    const pad = Math.floor(n_fft / 2);
    // Be careful with boundaries. Just take the middle 'outputLen'.
    const trimmed = output.slice(pad, pad + outputLen);

    return trimmed;
}

// Async Apply Spectral Panning
async function applySpectralPanning(sourceSTFT, targetSTFT, thresholdDb, centerBoostDb, progressCb) {
    const num_frames = sourceSTFT.num_frames;
    const n_fft = sourceSTFT.n_fft;

    // Output containers
    const leftReal = [];
    const leftImag = [];
    const rightReal = [];
    const rightImag = [];

    const boost = Math.pow(10, centerBoostDb / 20);
    const center_scale = boost / Math.sqrt(2);
    const side_scale = 1.0 / Math.sqrt(2);

    let globalMaxDb = -999;

    // Pass 1: Find Max
    for (let i = 0; i < num_frames; i++) {
        const tR = targetSTFT.real[i];
        const tI = targetSTFT.imag[i];
        for (let k = 0; k < n_fft; k++) {
            const mag = Math.sqrt(tR[k] * tR[k] + tI[k] * tI[k]);
            const db = 20 * Math.log10(mag + 1e-10);
            if (db > globalMaxDb) globalMaxDb = db;
        }

        if (i % 200 === 0) {
            if (progressCb) progressCb(i / num_frames * 0.5); // First 50%
            await yieldUI();
        }
    }

    // Pass 2: Apply Panning
    for (let i = 0; i < num_frames; i++) {
        const sR = sourceSTFT.real[i];
        const sI = sourceSTFT.imag[i];

        const tR = targetSTFT.real[i];
        const tI = targetSTFT.imag[i];

        const lR = new Float32Array(n_fft);
        const lI = new Float32Array(n_fft);
        const rR = new Float32Array(n_fft);
        const rI = new Float32Array(n_fft);

        for (let k = 0; k < n_fft; k++) {
            const mag = Math.sqrt(tR[k] * tR[k] + tI[k] * tI[k]);
            const db = 20 * Math.log10(mag + 1e-10);
            const isMask = db > (globalMaxDb + thresholdDb);

            if (isMask) {
                lR[k] = sR[k] * center_scale;
                lI[k] = sI[k] * center_scale;
                rR[k] = sR[k] * center_scale;
                rI[k] = sI[k] * center_scale;
            } else {
                lR[k] = sR[k] * side_scale;
                lI[k] = sI[k] * side_scale;
                rR[k] = -sR[k] * side_scale;
                rI[k] = -sI[k] * side_scale;
            }
        }

        leftReal.push(lR);
        leftImag.push(lI);
        rightReal.push(rR);
        rightImag.push(rI);

        if (i % 100 === 0) {
            if (progressCb) progressCb(0.5 + i / num_frames * 0.5); // Second 50%
            await yieldUI();
        }
    }

    return [
        { real: leftReal, imag: leftImag },
        { real: rightReal, imag: rightImag }
    ];
}

// WAV Encoder helper
export function createWavFromBuffer(audioBuffer) {
    const numChannels = audioBuffer.numberOfChannels;
    const sampleRate = audioBuffer.sampleRate;
    const format = 1; // PCM
    const bitDepth = 16;

    let result;
    if (numChannels === 2) {
        result = interleave(audioBuffer.getChannelData(0), audioBuffer.getChannelData(1));
    } else {
        result = audioBuffer.getChannelData(0);
    }

    return encodeWAV(result, numChannels, sampleRate, bitDepth);
}

function interleave(inputL, inputR) {
    const length = inputL.length + inputR.length;
    const result = new Float32Array(length);
    let index = 0;
    let inputIndex = 0;
    while (index < length) {
        result[index++] = inputL[inputIndex];
        result[index++] = inputR[inputIndex];
        inputIndex++;
    }
    return result;
}

function encodeWAV(samples, numChannels, sampleRate, bitDepth) {
    const bytesPerSample = bitDepth / 8;
    const blockAlign = numChannels * bytesPerSample;
    const buffer = new ArrayBuffer(44 + samples.length * bytesPerSample);
    const view = new DataView(buffer);

    /* RIFF identifier */
    writeString(view, 0, 'RIFF');
    /* RIFF chunk length */
    view.setUint32(4, 36 + samples.length * bytesPerSample, true);
    /* RIFF type */
    writeString(view, 8, 'WAVE');
    /* format chunk identifier */
    writeString(view, 12, 'fmt ');
    /* format chunk length */
    view.setUint32(16, 16, true);
    /* sample format (raw) */
    view.setUint16(20, 1, true);
    /* channel count */
    view.setUint16(22, numChannels, true);
    /* sample rate */
    view.setUint32(24, sampleRate, true);
    /* byte rate (sample rate * block align) */
    view.setUint32(28, sampleRate * blockAlign, true);
    /* block align (channel count * bytes per sample) */
    view.setUint16(32, blockAlign, true);
    /* bits per sample */
    view.setUint16(34, bitDepth, true);
    /* data chunk identifier */
    writeString(view, 36, 'data');
    /* data chunk length */
    view.setUint32(40, samples.length * bytesPerSample, true);

    floatTo16BitPCM(view, 44, samples);

    return new Blob([view], { type: 'audio/wav' });
}

function floatTo16BitPCM(output, offset, input) {
    for (let i = 0; i < input.length; i++, offset += 2) {
        const s = Math.max(-1, Math.min(1, input[i]));
        output.setInt16(offset, s < 0 ? s * 0x8000 : s * 0x7FFF, true);
    }
}

function writeString(view, offset, string) {
    for (let i = 0; i < string.length; i++) {
        view.setUint8(offset + i, string.charCodeAt(i));
    }
}

// Visualization Helper
export async function generateSpectrogram(audioBuffer, canvas, onProgress) {
    const ctx = canvas.getContext('2d');
    const width = canvas.width;
    const height = canvas.height;

    // Use Channel 0 (Left) for Visualization
    // Check if stereo
    let data;
    if (audioBuffer.numberOfChannels > 1) {
        data = audioBuffer.getChannelData(0);
    } else {
        data = audioBuffer.getChannelData(0); // Mono
    }

    // Params
    const n_fft = 1024; // Lower FFT for visualization speed
    const hop_length = 256;
    const window = createHannWindow(n_fft);

    // Async STFT
    // We attribute 50% of progress to STFT calculation
    const { real, imag, num_frames } = await stft(data, n_fft, hop_length, window, (p) => {
        if (onProgress) onProgress(p * 0.5);
    });

    // Draw
    const imgData = ctx.createImageData(width, height);
    const pixels = imgData.data;

    const freqBins = n_fft / 2;

    for (let x = 0; x < width; x++) {
        const frameIdx = Math.floor(x / width * num_frames);
        if (frameIdx >= num_frames) break;

        const r = real[frameIdx];
        const i = imag[frameIdx];

        for (let y = 0; y < height; y++) {
            // Freq 0 is at bottom
            // Canvas y=0 is top. So we want high freq at y=0.
            const binIdx = Math.floor((height - 1 - y) / height * freqBins);

            const mag = Math.sqrt(r[binIdx] * r[binIdx] + i[binIdx] * i[binIdx]);
            const db = 20 * Math.log10(mag + 1e-6);

            // Normalize dB for color using slightly different range for visibility
            let val = (db + 80) / 80;
            if (val < 0) val = 0;
            if (val > 1) val = 1;

            // Simple Thermal scheme
            const pIdx = (y * width + x) * 4;

            pixels[pIdx] = val * 255;     // R
            pixels[pIdx + 1] = val * val * 200; // G
            pixels[pIdx + 2] = val * 0.5 * 255; // B
            pixels[pIdx + 3] = 255; // Alpha
        }

        // Yield UI during drawing (Remaining 50%)
        if (x % 50 === 0) {
            if (onProgress) onProgress(0.5 + (x / width) * 0.5);
            await yieldUI();
        }
    }

    ctx.putImageData(imgData, 0, 0);
}

// Resampling Helper using OfflineAudioContext
async function resampleBuffer(sourceBuffer, targetSampleRate) {
    if (sourceBuffer.sampleRate === targetSampleRate) return sourceBuffer;

    // Calculate new length based on duration and target rate
    // duration might be slightly different due to precision, but this is standard.
    const length = Math.ceil(sourceBuffer.duration * targetSampleRate);

    // Create OfflineContext at target rate
    // note: browser support for high sample rates in OfflineAudioContext is generally good.
    const offlineCtx = new OfflineAudioContext(
        sourceBuffer.numberOfChannels,
        length,
        targetSampleRate
    );

    const source = offlineCtx.createBufferSource();
    source.buffer = sourceBuffer;
    source.connect(offlineCtx.destination);
    source.start(0);

    return await offlineCtx.startRendering();
}

