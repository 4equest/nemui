import librosa
import shutil
from pathlib import Path

def fetch_and_save(key: str, category: str, filename: str):
    print(f"Fetching '{key}'...")
    try:
        # librosa.ex downloads to cache and returns the path
        src_path = librosa.ex(key)
        
        dest_dir = Path("data/raw") / category
        dest_dir.mkdir(parents=True, exist_ok=True)
        
        dest_path = dest_dir / filename
        shutil.copy(src_path, dest_path)
        print(f"Saved to: {dest_path}")
    except Exception as e:
        print(f"Failed to fetch '{key}': {e}")

def main():
    # Speech
    fetch_and_save('libri1', 'speech', 'libri1.wav')
    fetch_and_save('libri2', 'speech', 'libri2.wav')
    fetch_and_save('libri3', 'speech', 'libri3.wav')
    
    # Music
    fetch_and_save('brahms', 'music', 'brahms.wav')
    fetch_and_save('choice', 'music', 'choice.wav')
    fetch_and_save('fishin', 'music', 'fishin.wav')
    fetch_and_save('nutcracker', 'music', 'nutcracker.wav')
    
    # Instruments
    fetch_and_save('trumpet', 'instrument', 'trumpet.wav')
    fetch_and_save('humpback', 'environment', 'humpback.wav')

    print("All downloads completed.")

if __name__ == "__main__":
    main()
