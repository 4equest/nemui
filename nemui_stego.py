
import sys
from pathlib import Path

# Add src to path
sys.path.append(str(Path(__file__).parent / "src"))

from nemui_sound.cli import main

if __name__ == "__main__":
    main()
