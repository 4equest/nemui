import numpy as np
from numpy.typing import NDArray
from nemui_sound.core.audio import AudioSignal

def generate_mono_noise(duration: float, sample_rate: int) -> AudioSignal:
    """Generates mono white noise (amplitude 0.5)"""
    n_samples = int(duration * sample_rate)
    noise = np.random.randn(n_samples).astype(np.float32)
    noise = noise / np.max(np.abs(noise)) * 0.5
    return AudioSignal(noise, sample_rate)

def create_spectral_mask(
    target_stft: NDArray[np.complex128],
    threshold_db: float = -30.0,
) -> NDArray[np.bool_]:
    """Create mask based on target magnitude"""
    mag = np.abs(target_stft)
    mag_db = 20 * np.log10(mag + 1e-10)
    max_db = np.max(mag_db)
    mask = mag_db > (max_db + threshold_db)
    return mask

def apply_spectral_panning(
    noise_stft: NDArray[np.complex128],
    mask: NDArray[np.bool_],
    center_boost_db: float = 0.0,
) -> tuple[NDArray[np.complex128], NDArray[np.complex128]]:
    """
    Apply panning.
    Masked bins -> Center (L=R).
    Unmasked bins -> Side (L=-R).
    """
    left = np.zeros_like(noise_stft)
    right = np.zeros_like(noise_stft)

    boost = 10 ** (center_boost_db / 20)
    center_scale = boost / np.sqrt(2)
    
    # Center (Target Region) -> Correlated Noise (L=R)
    # This creates a "Ghost" of the target shape in the noise field.
    left = np.where(mask, noise_stft * center_scale, left)
    right = np.where(mask, noise_stft * center_scale, right)

    side_scale = 1.0 / np.sqrt(2)
    
    # Side (Background) -> Uncorrelated/Anti-correlated Noise (L=-R)
    # L = N, R = -N. Sum = 0.
    # Mono mix cancels this out, leaving only Center.
    left = np.where(~mask, noise_stft * side_scale, left)
    right = np.where(~mask, -noise_stft * side_scale, right)

    return left, right

class SpectralPanningSteganography:
    """
    Spectral Panning Steganography.
    Hides target 'shape' in noise by making target-freqs Center-panned
    and background-freqs Side-panned (Anti-phase).
    When summed to mono, Side cancels, Center remains.
    """
    def embed(self, target: AudioSignal, cover: AudioSignal | None = None, n_fft: int = 2048, hop_length: int = 512) -> AudioSignal:
        sr = target.sample_rate
        if target.is_stereo:
            target = target.to_mono()
            
        duration = target.num_samples / sr
        
        # STFT Params
        window = "hann"
        
        # 1. Generate Source (Noise or Cover)
        if cover is not None:
             # Resample check
            if cover.sample_rate != sr:
                cover = cover.resample(sr)
            if cover.num_channels > 1:
                cover = cover.to_mono()
            
            cover_data = cover.data if cover.data.ndim == 1 else cover.data[0]
            
            # Loop / Match Length
            tgt_len = target.num_samples
            cov_len = len(cover_data)
            
            if cov_len < tgt_len:
                repeats = (tgt_len // cov_len) + 1
                cover_data = np.tile(cover_data, repeats)[:tgt_len]
            else:
                cover_data = cover_data[:tgt_len]
            
            source_signal = AudioSignal(cover_data.astype(np.float32), sr)
        else:
            source_signal = generate_mono_noise(duration, sr)
        
        # 2. STFT
        source_stft = source_signal.stft(n_fft, hop_length, window)
        target_stft = target.stft(n_fft, hop_length, window)
        
        # 3. Mask
        mask = create_spectral_mask(target_stft, threshold_db=-30.0)
        
        # 4. Panning
        left_stft, right_stft = apply_spectral_panning(source_stft, mask)
        
        # 5. Inverse STFT
        stego_stft = np.stack([left_stft, right_stft])
        stego = AudioSignal.from_stft(stego_stft, sr, n_fft, hop_length, window)
        
        return stego

    def extract(self, stego: AudioSignal) -> AudioSignal:
        # Simple Mono Mix
        left = stego.data[0]
        right = stego.data[1]
        mono = (left + right) / 2
        return AudioSignal(mono, stego.sample_rate)
