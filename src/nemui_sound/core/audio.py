from __future__ import annotations

from pathlib import Path

import numpy as np
import soundfile as sf
from numpy.typing import NDArray
from scipy.signal import get_window

class AudioSignal:
    """
    Encapsulates audio data with STFT/ISTFT operations.

    Supports mono and stereo signals, with proper overlap-add synthesis
    to prevent artifacts at frame boundaries.

    Attributes:
        data: Audio samples as float32, shape (samples,) or (channels, samples).
        sample_rate: Sample rate in Hz.
    """

    def __init__(self, data: NDArray[np.floating], sample_rate: int) -> None:
        """
        Initialize AudioSignal.

        Args:
            data: Audio samples. Will be converted to float32.
            sample_rate: Sample rate in Hz.

        Raises:
            ValueError: If data is empty or sample_rate is non-positive.
        """
        if data.size == 0:
            raise ValueError("Audio data cannot be empty")
        if sample_rate <= 0:
            raise ValueError("Sample rate must be positive")

        # Normalize to float32 in [-1, 1] range
        self._data = data.astype(np.float32)
        if self._data.max() > 1.0 or self._data.min() < -1.0:
            max_val = np.max(np.abs(self._data))
            if max_val > 0:
                self._data = self._data / max_val

        self._sample_rate = sample_rate

    @property
    def data(self) -> NDArray[np.float32]:
        """Audio samples."""
        return self._data

    @property
    def sample_rate(self) -> int:
        """Sample rate in Hz."""
        return self._sample_rate

    @property
    def duration(self) -> float:
        """Duration in seconds."""
        return self.num_samples / self._sample_rate

    @property
    def num_samples(self) -> int:
        """Number of samples."""
        return self._data.shape[-1]

    @property
    def num_channels(self) -> int:
        """Number of channels (1 for mono, 2 for stereo)."""
        if self._data.ndim == 1:
            return 1
        return self._data.shape[0]

    @property
    def is_stereo(self) -> bool:
        """True if stereo signal."""
        return self.num_channels == 2

    @classmethod
    def load(cls, path: str | Path) -> AudioSignal:
        """
        Load audio from file.

        Args:
            path: Path to audio file (WAV, FLAC, etc.).

        Returns:
            AudioSignal instance.

        Raises:
            FileNotFoundError: If file does not exist.
            RuntimeError: If file cannot be read.
        """
        path = Path(path)
        if not path.exists():
            raise FileNotFoundError(f"Audio file not found: {path}")

        try:
            data, sr = sf.read(str(path), dtype="float32")
        except Exception as e:
            raise RuntimeError(f"Failed to read audio file: {e}") from e

        # soundfile returns (samples, channels), we want (channels, samples)
        if data.ndim == 2:
            data = data.T

        return cls(data, sr)

    def save(self, path: str | Path, subtype: str = "PCM_16") -> None:
        """
        Save audio to file.

        Args:
            path: Output path.
            subtype: Audio subtype (PCM_16, PCM_24, FLOAT, etc.).
        """
        path = Path(path)
        path.parent.mkdir(parents=True, exist_ok=True)

        # soundfile expects (samples, channels)
        data = self._data
        if data.ndim == 2:
            data = data.T

        sf.write(str(path), data, self._sample_rate, subtype=subtype)

    def to_mono(self) -> AudioSignal:
        """
        Convert to mono by averaging channels.

        Returns:
            Mono AudioSignal.
        """
        if self.num_channels == 1:
            return self

        mono_data = np.mean(self._data, axis=0)
        return AudioSignal(mono_data, self._sample_rate)

    def to_stereo(self, other: AudioSignal | None = None) -> AudioSignal:
        """
        Convert to stereo.

        If other is provided, use self as left and other as right channel.
        If self is already stereo, return self.
        If self is mono and other is None, duplicate to both channels.

        Args:
            other: Optional right channel signal.

        Returns:
            Stereo AudioSignal.
        """
        if self.is_stereo and other is None:
            return self

        if other is None:
            # Duplicate mono to stereo
            if self._data.ndim == 1:
                stereo_data = np.stack([self._data, self._data])
            else:
                stereo_data = self._data
        else:
            if other.sample_rate != self._sample_rate:
                raise ValueError("Sample rates must match")
            left = self._data if self._data.ndim == 1 else self._data[0]
            right = other._data if other._data.ndim == 1 else other._data[0]
            # Match lengths
            min_len = min(len(left), len(right))
            stereo_data = np.stack([left[:min_len], right[:min_len]])

        return AudioSignal(stereo_data, self._sample_rate)

    def stft(
        self,
        n_fft: int = 2048,
        hop_length: int = 512,
        window: str = "hann",
    ) -> NDArray[np.complex128]:
        """
        Compute Short-Time Fourier Transform.

        Uses proper zero-padding and windowing for COLA compliance.

        Args:
            n_fft: FFT size.
            hop_length: Hop size between frames.
            window: Window function type.

        Returns:
            Complex STFT matrix of shape (n_fft//2+1, n_frames) for mono,
            or (channels, n_fft//2+1, n_frames) for stereo.
        """
        win = get_window(window, n_fft, fftbins=True)

        if self._data.ndim == 1:
            return self._stft_mono(self._data, n_fft, hop_length, win)
        else:
            # Process each channel
            stfts = [
                self._stft_mono(self._data[ch], n_fft, hop_length, win)
                for ch in range(self.num_channels)
            ]
            return np.stack(stfts)

    def _stft_mono(
        self,
        signal: NDArray[np.float32],
        n_fft: int,
        hop_length: int,
        window: NDArray[np.floating],
    ) -> NDArray[np.complex128]:
        """Compute STFT for a mono signal."""
        # Pad signal for complete coverage
        pad_len = n_fft // 2
        padded = np.pad(signal, (pad_len, pad_len), mode="reflect")

        # Calculate number of frames
        n_frames = 1 + (len(padded) - n_fft) // hop_length

        # Allocate output
        n_bins = n_fft // 2 + 1
        stft_matrix = np.zeros((n_bins, n_frames), dtype=np.complex128)

        for frame_idx in range(n_frames):
            start = frame_idx * hop_length
            frame = padded[start : start + n_fft] * window
            spectrum = np.fft.rfft(frame)
            stft_matrix[:, frame_idx] = spectrum

        return stft_matrix

    @classmethod
    def from_stft(
        cls,
        stft_matrix: NDArray[np.complex128],
        sample_rate: int,
        n_fft: int = 2048,
        hop_length: int = 512,
        window: str = "hann",
    ) -> AudioSignal:
        """
        Reconstruct audio from STFT using Weighted Overlap-Add (WOLA).

        Args:
            stft_matrix: Complex STFT matrix.
            sample_rate: Target sample rate.
            n_fft: FFT size used in forward STFT.
            hop_length: Hop size used in forward STFT.
            window: Window function type.

        Returns:
            Reconstructed AudioSignal.
        """
        win = get_window(window, n_fft, fftbins=True)

        if stft_matrix.ndim == 2:
            # Mono
            data = cls._istft_mono(stft_matrix, n_fft, hop_length, win)
        else:
            # Stereo or multi-channel
            channels = [
                cls._istft_mono(stft_matrix[ch], n_fft, hop_length, win)
                for ch in range(stft_matrix.shape[0])
            ]
            data = np.stack(channels)

        return cls(data, sample_rate)

    @staticmethod
    def _istft_mono(
        stft_matrix: NDArray[np.complex128],
        n_fft: int,
        hop_length: int,
        window: NDArray[np.floating],
    ) -> NDArray[np.float32]:
        """
        Inverse STFT with overlap-add synthesis.

        Uses squared window normalization for perfect reconstruction.
        """
        n_frames = stft_matrix.shape[1]
        expected_len = n_fft + hop_length * (n_frames - 1)

        # Allocate output and normalization buffer
        output = np.zeros(expected_len, dtype=np.float64)
        window_sum = np.zeros(expected_len, dtype=np.float64)

        for frame_idx in range(n_frames):
            start = frame_idx * hop_length

            # Inverse FFT
            frame = np.fft.irfft(stft_matrix[:, frame_idx], n=n_fft)

            # Apply window and overlap-add
            output[start : start + n_fft] += frame * window
            window_sum[start : start + n_fft] += window**2

        # Normalize by window sum (avoid division by zero)
        window_sum = np.maximum(window_sum, 1e-8)
        output = output / window_sum

        # Remove padding
        pad_len = n_fft // 2
        output = output[pad_len:-pad_len]

        return output.astype(np.float32)

    def resample(self, target_sr: int) -> AudioSignal:
        """
        Resample to target sample rate using librosa.

        Args:
            target_sr: Target sample rate.

        Returns:
            Resampled AudioSignal.
        """
        import librosa

        if target_sr == self._sample_rate:
            return self

        if self._data.ndim == 1:
            resampled = librosa.resample(
                self._data, orig_sr=self._sample_rate, target_sr=target_sr
            )
        else:
            channels = [
                librosa.resample(
                    self._data[ch], orig_sr=self._sample_rate, target_sr=target_sr
                )
                for ch in range(self.num_channels)
            ]
            resampled = np.stack(channels)

        return AudioSignal(resampled, target_sr)

    def normalize(self, target_db: float = 0.0) -> AudioSignal:
        """
        Normalize signal to target peak level in dB.

        Args:
            target_db: Target peak level in dBFS (default 0.0).

        Returns:
            Self (modification is in-place).
        """
        target_amp = 10 ** (target_db / 20)
        current_max = np.max(np.abs(self._data))

        if current_max > 1e-8:
            self._data = self._data * (target_amp / current_max)
        
        return self

    def __len__(self) -> int:
        """Return number of samples."""
        return self.num_samples

    def __repr__(self) -> str:
        ch_str = "stereo" if self.is_stereo else "mono"
        return f"AudioSignal({ch_str}, {self.num_samples} samples, {self._sample_rate}Hz)"
