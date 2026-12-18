"""Pre-download and cache a session so the dashboard's first load is instant.

Usage:
    python scripts/warm_cache.py 2024 1        # 2024 Bahrain GP race
    python scripts/warm_cache.py 2023 22 Q     # 2023 Las Vegas quali
"""
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "backend"))

from app.services import fastf1_service  # noqa: E402


def main() -> None:
    if len(sys.argv) < 3:
        print(__doc__)
        raise SystemExit(1)
    year, round_num = int(sys.argv[1]), int(sys.argv[2])
    session_type = sys.argv[3] if len(sys.argv) > 3 else "R"

    print(f"Downloading {year} round {round_num} ({session_type})… this can take 1-2 minutes")
    session = fastf1_service.get_session(year, round_num, session_type)
    print(f"Cached: {session.event['EventName']} — {len(session.laps)} laps, "
          f"{len(session.results)} classified drivers")


if __name__ == "__main__":
    main()
