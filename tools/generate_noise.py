import numpy as np
import soundfile as sf
from pathlib import Path

def generate_white_noise(duration: float, sr: int) -> np.ndarray:
    return np.random.normal(0, 1, int(duration * sr))

def generate_pink_noise(duration: float, sr: int) -> np.ndarray:
    # 1/f noise generation
    uneven = duration * sr
    X_white = np.fft.rfft(np.random.randn(int(uneven)))
    S = np.arange(len(X_white)) + 1 # avoid 0 div
    X_pink = X_white / np.sqrt(S)
    noise = np.fft.irfft(X_pink)
    if len(noise) > int(duration * sr):
        noise = noise[:int(duration * sr)]
    
    # Normalize
    noise = noise / np.max(np.abs(noise))
    return noise

def main():
    output_dir = Path("data/raw/noise")
    output_dir.mkdir(parents=True, exist_ok=True)
    
    sr = 44100
    duration = 10.0 # seconds
    
    print(f"Generating White Noise ({duration}s, {sr}Hz)...")
    white_noise = generate_white_noise(duration, sr)
    sf.write(output_dir / "white_noise.wav", white_noise, sr)
    
    print(f"Generating Pink Noise ({duration}s, {sr}Hz)...")
    pink_noise = generate_pink_noise(duration, sr)
    sf.write(output_dir / "pink_noise.wav", pink_noise, sr)
    
    print("Done.")

if __name__ == "__main__":
    main()
