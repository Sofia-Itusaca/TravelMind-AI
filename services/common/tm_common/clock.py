import os
from datetime import date, datetime
from zoneinfo import ZoneInfo

LIMA = ZoneInfo("America/Lima")


def today_lima() -> date:
    """Fecha actual en Lima. TM_FAKE_TODAY la fija durante las pruebas."""
    fake = os.environ.get("TM_FAKE_TODAY")
    return date.fromisoformat(fake) if fake else datetime.now(LIMA).date()
