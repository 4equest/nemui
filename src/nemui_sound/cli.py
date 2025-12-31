import argparse
import logging
from pathlib import Path
import sys

from nemui_sound.core.audio import AudioSignal
from nemui_sound.steganography.spectral import SpectralPanningSteganography

def setup_logging():
    logging.basicConfig(
        level=logging.INFO,
        format="%(message)s"
    )

def main():
    setup_logging()
    logger = logging.getLogger("nemui_stego")
    
    parser = argparse.ArgumentParser(description="nemui ne totemo")
    parser.add_argument("input_file", type=str, help="入力音声ファイルのパス (WAV)")
    parser.add_argument("--output", type=str, default="output/app", help="出力ディレクトリ")
    parser.add_argument("--cover", type=str, default=None, help="カバー音声ファイルのパス (オプション). 指定しない場合はノイズが生成されます。")
    parser.add_argument("--n-fft", type=int, default=2048, help="STFT window size (default: 2048)")
    parser.add_argument("--hop-length", type=int, default=512, help="STFT hop length (default: 512)")
    
    args = parser.parse_args()
    
    input_path = Path(args.input_file)
    output_dir = Path(args.output)
    output_dir.mkdir(parents=True, exist_ok=True)
    
    logger.info(f"入力: {input_path}")
    logger.info(f"出力: {output_dir}")
    
    # Load Audio
    try:
        target = AudioSignal.load(input_path)
    except Exception as e:
        logger.error(f"音声読み込み失敗: {e}")
        sys.exit(1)

    # Load Cover if specified
    cover_signal = None
    if args.cover:
        try:
            cover_path = Path(args.cover)
            logger.info(f"カバー音声: {cover_path}")
            cover_signal = AudioSignal.load(cover_path)
            # Ensure Mono (will be handled by embedder but good to log)
        except Exception as e:
            logger.error(f"カバー音声読み込み失敗: {e}")
            sys.exit(1)
            
    engine = SpectralPanningSteganography()
        
    logger.info("処理中...")
    
    # Embed
    try:
        stego = engine.embed(target, cover=cover_signal, n_fft=args.n_fft, hop_length=args.hop_length)
        stego_path = output_dir / "stego.wav"
        stego.save(stego_path)
        logger.info(f"Stego保存完了: {stego_path}")
    except Exception as e:
        logger.error(f"埋め込み失敗: {e}")
        import traceback
        traceback.print_exc()
        sys.exit(1)
        
    # Extract
    try:
        extracted = engine.extract(stego)
        extracted_path = output_dir / "extracted.wav"
        extracted.save(extracted_path)
        logger.info(f"抽出保存完了: {extracted_path}")
    except Exception as e:
        logger.error(f"抽出失敗: {e}")
        sys.exit(1)
        
    logger.info("完了.")

if __name__ == "__main__":
    main()
