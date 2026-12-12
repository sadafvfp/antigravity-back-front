"""
Daily per-station CSV export and count-based retention engine for TimescaleDB OSPM data.

Supports two export modes plus count-based per-station retention:
1. Periodic hourly/lookback export (`export_recent_window`) for live 3-minute data.
2. Historical date / date-range export (`export_station_dates`, `export_date_range`)
   triggered by `/aqs/OSPM/batch/` uploads or manual CLI backfills.
3. Count-based per-station retention (`enforce_station_retention`, `enforce_retention_all`),
   keeping at most `CSV_EXPORT_RETENTION_FILES` (default 90) newest daily files per station
   and deleting the oldest files first based on the parsed YYYY-MM-DD filename date.
"""

from __future__ import annotations

import csv
import logging
import math
import os
import random
import re
import time
import uuid
from contextlib import contextmanager
from dataclasses import dataclass, field
from datetime import date, datetime, time as dt_time, timedelta, timezone as dt_timezone
from pathlib import Path
from typing import Iterable, Sequence
from zoneinfo import ZoneInfo

from django.conf import settings
from django.core.cache import cache
from django.utils import timezone
from django.utils.dateparse import parse_datetime

from backend.apps.device.models import DataStatus, OSPM

try:
    import fcntl  # POSIX file locking (Linux/Docker/macOS)
except ImportError:  # pragma: no cover - Windows
    fcntl = None

try:
    import msvcrt  # Windows file locking
except ImportError:  # pragma: no cover - POSIX
    msvcrt = None

logger = logging.getLogger(__name__)

CSV_COLUMNS = (
    "created_datetime",
    "device_id",
    "pm10",
    "pm25",
    "temperature",
    "humidity",
    "flow",
    "error_code",
    "status",
)

CSV_FILENAME_RE = re.compile(r"^(\d{4}-\d{2}-\d{2})_(\d+)\.csv$")
ISO_DATE_RE = re.compile(r"^\d{4}-\d{2}-\d{2}$")

DEFAULT_TIMEZONE = "Asia/Tehran"
DEFAULT_DELIMITER = ","
CSV_DELIMITER_ALIASES = {
    ",": ",",
    ";": ";",
    ":": ":",
    "\t": "\t",
    "comma": ",",
    "semicolon": ";",
    "semi-colon": ";",
    "colon": ":",
    "tab": "\t",
}
_KNOWN_DELIMITERS = (",", ";", ":", "\t")

DEFAULT_LOOKBACK_HOURS = 1
DEFAULT_OVERLAP_MINUTES = 5
DEFAULT_RETENTION_FILES = 90
DEFAULT_EXPORT_STATUSES = (int(DataStatus.PRODUCTION), int(DataStatus.SUSPICIOUS))
DEFAULT_CHUNK_SIZE = 5000
DEFAULT_LOCK_TTL_SECONDS = 300
DEFAULT_STALE_TMP_SECONDS = 3600
DEFAULT_LOCK_WAIT_SECONDS = 5.0
MAX_CONTIGUOUS_QUERY_DAYS = 31

_REDIS_RELEASE_LUA = """
if redis.call("get", KEYS[1]) == ARGV[1] then
    return redis.call("del", KEYS[1])
else
    return 0
end
"""


class CSVExportError(Exception):
    """Base error for CSV export operations."""


class CSVExportLockBusy(CSVExportError):
    """Raised when a file or station lock cannot be acquired within the wait window."""


class InvalidCSVDateError(CSVExportError):
    """Raised when a date string is not a valid YYYY-MM-DD Gregorian date."""


@dataclass(frozen=True)
class StationCSVFileInfo:
    device_id: int
    date: date
    filename: str
    path: Path
    size_bytes: int
    modified_at: datetime


@dataclass
class FileWriteResult:
    device_id: int
    date: date
    path: Path
    created: bool
    written: bool
    rows_added: int
    rows_skipped_conflict: int
    total_rows: int
    removed: bool = False
    rebuilt_from_corrupt: bool = False


@dataclass
class ExportSummary:
    files_created: int = 0
    files_updated: int = 0
    files_unchanged: int = 0
    files_removed: int = 0
    rows_added: int = 0
    rows_skipped_conflict: int = 0
    dates_skipped_by_retention: int = 0
    files_pruned: int = 0
    stale_tmp_removed: int = 0
    stations_touched: list[int] = field(default_factory=list)
    errors: list[str] = field(default_factory=list)

    def record_write(self, result: FileWriteResult) -> None:
        if result.removed:
            self.files_removed += 1
        elif not result.written:
            self.files_unchanged += 1
        elif result.created:
            self.files_created += 1
        else:
            self.files_updated += 1
        self.rows_added += result.rows_added
        self.rows_skipped_conflict += result.rows_skipped_conflict

    def to_dict(self) -> dict:
        return {
            "files_created": self.files_created,
            "files_updated": self.files_updated,
            "files_unchanged": self.files_unchanged,
            "files_removed": self.files_removed,
            "rows_added": self.rows_added,
            "rows_skipped_conflict": self.rows_skipped_conflict,
            "dates_skipped_by_retention": self.dates_skipped_by_retention,
            "files_pruned": self.files_pruned,
            "stale_tmp_removed": self.stale_tmp_removed,
            "stations_touched": sorted(set(self.stations_touched)),
            "errors": list(self.errors),
        }


def get_csv_export_root() -> Path:
    default_root = os.path.join(os.path.expanduser("~"), "weather_csv_exports")
    return Path(getattr(settings, "CSV_EXPORT_ROOT", default_root))


def get_csv_lookback_hours() -> int:
    return int(getattr(settings, "CSV_EXPORT_LOOKBACK_HOURS", DEFAULT_LOOKBACK_HOURS))


def get_csv_overlap_minutes() -> int:
    return int(
        getattr(settings, "CSV_EXPORT_OVERLAP_MINUTES", DEFAULT_OVERLAP_MINUTES)
    )


def get_csv_retention_files() -> int:
    return int(
        getattr(settings, "CSV_EXPORT_RETENTION_FILES", DEFAULT_RETENTION_FILES)
    )


def get_csv_export_statuses() -> tuple[int, ...]:
    raw = getattr(settings, "CSV_EXPORT_STATUSES", DEFAULT_EXPORT_STATUSES)
    if isinstance(raw, str):
        parsed = tuple(int(s.strip()) for s in raw.split(",") if s.strip())
    else:
        parsed = tuple(int(s) for s in raw)
    return parsed or DEFAULT_EXPORT_STATUSES


def get_csv_subdir_per_station() -> bool:
    return bool(getattr(settings, "CSV_EXPORT_SUBDIR_PER_STATION", True))


def get_csv_chunk_size() -> int:
    return int(getattr(settings, "CSV_EXPORT_CHUNK_SIZE", DEFAULT_CHUNK_SIZE))


def get_csv_lock_ttl_seconds() -> int:
    return int(
        getattr(settings, "CSV_EXPORT_LOCK_TTL_SECONDS", DEFAULT_LOCK_TTL_SECONDS)
    )


def get_csv_stale_tmp_seconds() -> int:
    return int(
        getattr(settings, "CSV_EXPORT_STALE_TMP_SECONDS", DEFAULT_STALE_TMP_SECONDS)
    )


def normalize_csv_delimiter(value: str | None) -> str:
    """
    Validate and normalize a CSV field delimiter.
    Supports ``","`` (comma), ``";"`` (semicolon), ``":"`` (colon), ``"\\t"`` (tab),
    as well as the aliases ``comma``, ``semicolon``, ``colon``, and ``tab``.
    """
    if value is None:
        return DEFAULT_DELIMITER
    if not isinstance(value, str):
        raise ValueError(f"Invalid CSV delimiter {value!r}; expected a string.")
    if value == "\t":
        return "\t"
    cleaned = value.strip()
    if cleaned == "\\t":
        return "\t"
    normalized = CSV_DELIMITER_ALIASES.get(cleaned.lower())
    if normalized is None:
        raise ValueError(
            f"Unsupported CSV delimiter {value!r}; expected one of ',', ';', ':', '\\t' "
            "(or aliases: comma, semicolon, colon, tab)."
        )
    return normalized


def get_csv_delimiter() -> str:
    raw = getattr(settings, "CSV_EXPORT_DELIMITER", DEFAULT_DELIMITER)
    return normalize_csv_delimiter(raw)


def get_csv_export_timezone():
    """
    Timezone used for CSV timestamps and daily file boundaries.
    Defaults to ``Asia/Tehran`` so daily CSV boundaries and timestamps match
    local Tehran time (override with ``CSV_EXPORT_TIMEZONE`` if needed).
    """
    raw = getattr(settings, "CSV_EXPORT_TIMEZONE", DEFAULT_TIMEZONE)
    if not raw:
        return ZoneInfo(DEFAULT_TIMEZONE)
    if not isinstance(raw, str):
        return raw
    cleaned = raw.strip()
    if not cleaned:
        return ZoneInfo(DEFAULT_TIMEZONE)
    if cleaned.upper() == "UTC":
        return dt_timezone.utc
    return ZoneInfo(cleaned)


def ensure_export_datetime(dt: datetime, tz=None) -> datetime:
    """Normalize any aware/naive datetime into the configured CSV export timezone (default Asia/Tehran)."""
    tz = tz or get_csv_export_timezone()
    if timezone.is_naive(dt):
        return timezone.make_aware(dt, tz)
    return dt.astimezone(tz)


# Backward-compatible alias
ensure_local_datetime = ensure_export_datetime


def parse_iso_date(value: str | date) -> date:
    """Strictly parse a YYYY-MM-DD Gregorian date string."""
    if isinstance(value, date) and not isinstance(value, datetime):
        return value
    if not isinstance(value, str) or not ISO_DATE_RE.match(value):
        raise InvalidCSVDateError(
            f"Invalid date {value!r}; expected strict YYYY-MM-DD format."
        )
    try:
        return date.fromisoformat(value)
    except ValueError as exc:
        raise InvalidCSVDateError(f"Invalid calendar date {value!r}.") from exc


def build_csv_filename(device_id: int, day: date) -> str:
    return f"{day.isoformat()}_{int(device_id)}.csv"


def parse_csv_filename(filename: str) -> tuple[date, int] | None:
    """Return ``(day, device_id)`` if ``filename`` matches ``YYYY-MM-DD_<id>.csv``."""
    match = CSV_FILENAME_RE.match(filename)
    if not match:
        return None
    date_part, device_part = match.groups()
    try:
        parsed_date = date.fromisoformat(date_part)
        parsed_device_id = int(device_part)
    except ValueError:
        return None
    return parsed_date, parsed_device_id


def collapse_date_spans(
    dates: Iterable[date], max_span_days: int = MAX_CONTIGUOUS_QUERY_DAYS
) -> list[tuple[date, date]]:
    """
    Collapse sorted dates into contiguous ``(start_date, end_date)`` inclusive spans,
    splitting any span longer than ``max_span_days`` so DB queries stay bounded.
    """
    unique_sorted = sorted(set(dates))
    if not unique_sorted:
        return []

    spans: list[tuple[date, date]] = []
    span_start = unique_sorted[0]
    span_end = unique_sorted[0]

    for current in unique_sorted[1:]:
        is_contiguous = current == span_end + timedelta(days=1)
        within_cap = (current - span_start).days + 1 <= max_span_days
        if is_contiguous and within_cap:
            span_end = current
        else:
            spans.append((span_start, span_end))
            span_start = current
            span_end = current

    spans.append((span_start, span_end))
    return spans


def _format_cell(value) -> str:
    if value is None:
        return ""
    if isinstance(value, bool):
        return str(int(value))
    if isinstance(value, float):
        if math.isnan(value) or math.isinf(value):
            return ""
        return str(value)
    return str(value)


def _format_db_row(row_tuple: tuple, tz) -> tuple[datetime, date, list[str]]:
    """
    Convert a ``values_list`` tuple from ``OSPM`` into:
    ``(utc_key_dt, file_date, formatted_csv_cells)``.

    Preserves the exact Gregorian database ``created_datetime`` representation
    (e.g. ``2026-12-08 06:30:00+00:00``) without Persian/Jalali formatting.
    """
    (
        created_datetime,
        device_id,
        pm10,
        pm25,
        temperature,
        humidity,
        flow,
        error_code,
        status,
    ) = row_tuple
    export_dt = ensure_export_datetime(created_datetime, tz)
    utc_key = export_dt.astimezone(dt_timezone.utc)
    cells = [
        str(export_dt),
        str(int(device_id)),
        _format_cell(pm10),
        _format_cell(pm25),
        _format_cell(temperature),
        _format_cell(humidity),
        _format_cell(flow),
        _format_cell(error_code),
        str(int(status)),
    ]
    return utc_key, export_dt.date(), cells


def _release_cache_lock(lock_key: str, token: str) -> None:
    """Safely release a cache lock only if our token still owns it."""
    try:
        client = getattr(cache, "client", None)
        if client is not None and hasattr(client, "get_client"):
            redis_conn = client.get_client(write=True)
            full_key = cache.make_key(lock_key)
            redis_conn.eval(_REDIS_RELEASE_LUA, 1, full_key, token)
            return
    except Exception:
        # Fall through to standard Django cache release
        pass

    try:
        if cache.get(lock_key) == token:
            cache.delete(lock_key)
    except Exception:
        logger.warning("Failed to release cache lock %s", lock_key, exc_info=True)


@contextmanager
def _acquire_os_file_lock(lock_file_path: Path, wait_seconds: float):
    """Cross-process local file lock supporting both POSIX (fcntl) and Windows (msvcrt)."""
    lock_file_path.parent.mkdir(parents=True, exist_ok=True)
    fd = os.open(str(lock_file_path), os.O_CREAT | os.O_RDWR, 0o644)
    acquired = False
    deadline = time.monotonic() + max(wait_seconds, 0.0)
    try:
        if fcntl is not None:
            while True:
                try:
                    fcntl.flock(fd, fcntl.LOCK_EX | fcntl.LOCK_NB)
                    acquired = True
                    break
                except BlockingIOError:
                    if time.monotonic() >= deadline:
                        raise CSVExportLockBusy(
                            f"OS file lock busy for {lock_file_path.name}"
                        )
                    time.sleep(random.uniform(0.05, 0.15))
        elif msvcrt is not None:
            # Ensure lockfile has at least 1 byte before locking byte 0 on Windows
            if os.fstat(fd).st_size == 0:
                os.write(fd, b"0")
            while True:
                try:
                    os.lseek(fd, 0, os.SEEK_SET)
                    msvcrt.locking(fd, msvcrt.LK_NBLCK, 1)
                    acquired = True
                    break
                except OSError:
                    if time.monotonic() >= deadline:
                        raise CSVExportLockBusy(
                            f"OS file lock busy for {lock_file_path.name}"
                        )
                    time.sleep(random.uniform(0.05, 0.15))
        yield
    finally:
        if acquired:
            try:
                if fcntl is not None:
                    fcntl.flock(fd, fcntl.LOCK_UN)
                elif msvcrt is not None:
                    os.lseek(fd, 0, os.SEEK_SET)
                    msvcrt.locking(fd, msvcrt.LK_UNLCK, 1)
            except OSError:
                logger.warning(
                    "Failed to unlock OS file lock %s", lock_file_path, exc_info=True
                )
        try:
            os.close(fd)
        except OSError:
            pass


@contextmanager
def _distributed_and_file_lock(
    lock_key: str,
    lock_file_path: Path,
    *,
    ttl_seconds: int,
    wait_seconds: float = DEFAULT_LOCK_WAIT_SECONDS,
):
    """
    Two-layer lock:
    1. Distributed Django/Redis cache lock across containers/workers.
       Degrades gracefully to Layer 2 if Redis is temporarily unreachable.
    2. Local OS file lock (`fcntl`/`msvcrt`) on the shared filesystem.
    """
    token = uuid.uuid4().hex
    cache_acquired = False
    deadline = time.monotonic() + max(wait_seconds, 0.0)

    while True:
        try:
            if cache.add(lock_key, token, ttl_seconds):
                cache_acquired = True
                break
        except Exception:
            logger.warning(
                "Cache unavailable while acquiring lock %s; falling back to OS file lock",
                lock_key,
            )
            break

        if time.monotonic() >= deadline:
            raise CSVExportLockBusy(f"Distributed lock busy for {lock_key}")
        time.sleep(random.uniform(0.05, 0.15))

    try:
        remaining = max(deadline - time.monotonic(), 0.25)
        with _acquire_os_file_lock(lock_file_path, wait_seconds=remaining):
            yield
    finally:
        if cache_acquired:
            _release_cache_lock(lock_key, token)


def _atomic_write_csv(
    target_path: Path,
    rows: Sequence[Sequence[str]],
    *,
    delimiter: str = DEFAULT_DELIMITER,
) -> None:
    """
    Write CSV rows to a hidden temp file in the same directory, fsync, and
    atomically swap into ``target_path`` via ``os.replace``.
    """
    delimiter = normalize_csv_delimiter(delimiter)
    target_path.parent.mkdir(parents=True, exist_ok=True)
    tmp_name = f".{target_path.name}.{os.getpid()}.{uuid.uuid4().hex[:8]}.tmp"
    tmp_path = target_path.parent / tmp_name

    try:
        with open(tmp_path, mode="w", encoding="utf-8", newline="") as handle:
            writer = csv.writer(handle, delimiter=delimiter, lineterminator="\n")
            writer.writerow(CSV_COLUMNS)
            writer.writerows(rows)
            handle.flush()
            os.fsync(handle.fileno())

        if os.name != "nt":
            try:
                os.chmod(tmp_path, 0o644)
            except OSError:
                pass

        # Retry os.replace briefly on Windows if a concurrent reader holds a handle.
        last_exc = None
        for attempt in range(5):
            try:
                os.replace(tmp_path, target_path)
                last_exc = None
                break
            except PermissionError as exc:
                last_exc = exc
                time.sleep(0.05 * (attempt + 1))
        if last_exc is not None:
            raise last_exc
    except Exception:
        try:
            if tmp_path.exists():
                tmp_path.unlink()
        except OSError:
            pass
        raise


def _read_existing_csv(
    path: Path,
    tz,
    *,
    delimiter: str = DEFAULT_DELIMITER,
) -> tuple[dict[datetime, list[str]], bool]:
    """
    Load an existing daily CSV file keyed by UTC-normalized ``created_datetime``.
    Returns ``(rows_by_utc_ts, is_valid)``.

    If the file header matches ``CSV_COLUMNS`` under a different known delimiter
    (e.g. after changing ``CSV_EXPORT_DELIMITER``), existing rows are still
    preserved and ``is_valid`` is returned as ``False`` so the merge rewrites
    the file using the newly configured delimiter.
    """
    if not path.exists():
        return {}, True

    try:
        if path.stat().st_size == 0:
            logger.warning("Existing CSV %s is empty; will regenerate.", path)
            return {}, False
    except OSError:
        return {}, False

    delimiter = normalize_csv_delimiter(delimiter)
    rows_by_ts: dict[datetime, list[str]] = {}
    is_valid = True
    expected_header = list(CSV_COLUMNS)
    expected_len = len(expected_header)

    try:
        with open(path, mode="r", encoding="utf-8", newline="") as handle:
            header_line = handle.readline()
            if not header_line:
                return {}, False

            active_delimiter = delimiter
            header = next(csv.reader([header_line], delimiter=active_delimiter), None)
            if header != expected_header:
                matched_alt = None
                for candidate in _KNOWN_DELIMITERS:
                    if candidate == active_delimiter:
                        continue
                    alt_header = next(csv.reader([header_line], delimiter=candidate), None)
                    if alt_header == expected_header:
                        matched_alt = candidate
                        break
                if matched_alt is None:
                    logger.warning(
                        "Unexpected CSV header in %s (%r); treating file as invalid.",
                        path,
                        header,
                    )
                    return {}, False
                active_delimiter = matched_alt
                is_valid = False

            reader = csv.reader(handle, delimiter=active_delimiter)
            for line_no, row in enumerate(reader, start=2):
                if not row:
                    continue
                if len(row) != expected_len:
                    logger.warning(
                        "Skipping malformed row %d in %s (expected %d columns, got %d).",
                        line_no,
                        path,
                        expected_len,
                        len(row),
                    )
                    is_valid = False
                    continue

                parsed_dt = parse_datetime(row[0])
                if parsed_dt is None:
                    logger.warning(
                        "Skipping row %d with unparseable timestamp %r in %s.",
                        line_no,
                        row[0],
                        path,
                    )
                    is_valid = False
                    continue

                utc_key = ensure_local_datetime(parsed_dt, tz).astimezone(
                    dt_timezone.utc
                )
                # Keep first occurrence on duplicate rows inside existing file
                rows_by_ts.setdefault(utc_key, row)
    except (OSError, UnicodeDecodeError, csv.Error) as exc:
        logger.warning("Failed reading existing CSV %s: %s", path, exc)
        return {}, False

    return rows_by_ts, is_valid


class OSPMCSVExporter:
    """
    Service handling per-station daily CSV export, ON CONFLICT DO NOTHING merging,
    atomic replacement, discovery/listing, and count-based per-station retention.
    """

    def __init__(
        self,
        *,
        export_root: str | Path | None = None,
        retention_files: int | None = None,
        statuses: Sequence[int] | None = None,
        subdir_per_station: bool | None = None,
        chunk_size: int | None = None,
        lock_ttl_seconds: int | None = None,
        stale_tmp_seconds: int | None = None,
        tz=None,
        delimiter: str | None = None,
    ):
        self.export_root = (
            Path(export_root) if export_root is not None else get_csv_export_root()
        )
        self.retention_files = (
            int(retention_files)
            if retention_files is not None
            else get_csv_retention_files()
        )
        self.statuses = (
            tuple(int(s) for s in statuses)
            if statuses is not None
            else get_csv_export_statuses()
        )
        self.subdir_per_station = (
            bool(subdir_per_station)
            if subdir_per_station is not None
            else get_csv_subdir_per_station()
        )
        self.chunk_size = (
            int(chunk_size) if chunk_size is not None else get_csv_chunk_size()
        )
        self.lock_ttl_seconds = (
            int(lock_ttl_seconds)
            if lock_ttl_seconds is not None
            else get_csv_lock_ttl_seconds()
        )
        self.stale_tmp_seconds = (
            int(stale_tmp_seconds)
            if stale_tmp_seconds is not None
            else get_csv_stale_tmp_seconds()
        )
        self.tz = tz or get_csv_export_timezone()
        self.delimiter = (
            normalize_csv_delimiter(delimiter)
            if delimiter is not None
            else get_csv_delimiter()
        )

    # ------------------------------------------------------------------
    # Path & Discovery Helpers
    # ------------------------------------------------------------------

    def station_dir(self, device_id: int) -> Path:
        device_id = int(device_id)
        if device_id < 0:
            raise ValueError("device_id must be a non-negative integer.")
        if self.subdir_per_station:
            return self.export_root / str(device_id)
        return self.export_root

    def _normalize_resolved(self, path: Path) -> Path:
        resolved = os.path.realpath(str(path))
        if os.name == "nt" and resolved.startswith("\\\\?\\"):
            resolved = resolved[4:]
        return Path(os.path.normcase(resolved))

    def _assert_within_root(self, candidate: Path) -> Path:
        root_resolved = self._normalize_resolved(self.export_root)
        candidate_resolved = self._normalize_resolved(candidate)
        if not candidate_resolved.is_relative_to(root_resolved):
            raise CSVExportError(
                f"Resolved path {candidate_resolved} escapes CSV export root."
            )
        return candidate_resolved

    def get_file_path(self, device_id: int, day: date | str) -> Path:
        parsed_day = parse_iso_date(day)
        device_id = int(device_id)
        target = self.station_dir(device_id) / build_csv_filename(device_id, parsed_day)
        self._assert_within_root(target)
        return target

    def _file_lock_key(self, device_id: int, day: date) -> str:
        return f"ospm_csv_lock:file:{int(device_id)}:{day.isoformat()}"

    def _station_lock_key(self, device_id: int) -> str:
        return f"ospm_csv_lock:station:{int(device_id)}"

    def _lock_dir(self) -> Path:
        return self.export_root / ".locks"

    def list_station_files(
        self,
        device_id: int,
        *,
        start_date: date | str | None = None,
        end_date: date | str | None = None,
        descending: bool = True,
    ) -> list[StationCSVFileInfo]:
        """Return valid daily CSV files on disk for ``device_id``, sorted by filename date."""
        device_id = int(device_id)
        start = parse_iso_date(start_date) if start_date is not None else None
        end = parse_iso_date(end_date) if end_date is not None else None

        directory = self.station_dir(device_id)
        if not directory.is_dir():
            return []

        root_resolved = self._normalize_resolved(self.export_root)
        results: list[StationCSVFileInfo] = []

        try:
            entries = list(os.scandir(directory))
        except FileNotFoundError:
            return []

        for entry in entries:
            parsed = parse_csv_filename(entry.name)
            if parsed is None:
                continue
            file_date, file_device_id = parsed
            if file_device_id != device_id:
                continue
            if start is not None and file_date < start:
                continue
            if end is not None and file_date > end:
                continue

            try:
                if entry.is_symlink() or not entry.is_file(follow_symlinks=False):
                    continue
                entry_path = Path(entry.path)
                if not self._normalize_resolved(entry_path).is_relative_to(root_resolved):
                    continue
                stat = entry.stat(follow_symlinks=False)
            except OSError:
                continue

            modified_at = datetime.fromtimestamp(stat.st_mtime, tz=dt_timezone.utc).astimezone(
                self.tz
            )
            results.append(
                StationCSVFileInfo(
                    device_id=device_id,
                    date=file_date,
                    filename=entry.name,
                    path=entry_path,
                    size_bytes=stat.st_size,
                    modified_at=modified_at,
                )
            )

        results.sort(key=lambda info: info.date, reverse=descending)
        return results

    def get_station_file_info(
        self, device_id: int, day: date | str
    ) -> StationCSVFileInfo | None:
        """Safely locate and stat a single daily CSV file for download."""
        device_id = int(device_id)
        parsed_day = parse_iso_date(day)
        target = self.get_file_path(device_id, parsed_day)
        try:
            if target.is_symlink() or not target.is_file():
                return None
            stat = target.stat()
        except OSError:
            return None

        modified_at = datetime.fromtimestamp(stat.st_mtime, tz=dt_timezone.utc).astimezone(
            self.tz
        )
        return StationCSVFileInfo(
            device_id=device_id,
            date=parsed_day,
            filename=target.name,
            path=target,
            size_bytes=stat.st_size,
            modified_at=modified_at,
        )

    def discover_station_ids(self) -> list[int]:
        """Discover all station IDs currently present under ``export_root``."""
        if not self.export_root.is_dir():
            return []

        station_ids: set[int] = set()
        try:
            entries = list(os.scandir(self.export_root))
        except FileNotFoundError:
            return []

        if self.subdir_per_station:
            for entry in entries:
                if entry.name.isdigit() and entry.is_dir(follow_symlinks=False):
                    station_ids.add(int(entry.name))
        else:
            for entry in entries:
                parsed = parse_csv_filename(entry.name)
                if parsed is not None:
                    station_ids.add(parsed[1])

        return sorted(station_ids)

    # ------------------------------------------------------------------
    # Single Daily File Merge / Write
    # ------------------------------------------------------------------

    def write_station_day_rows(
        self,
        device_id: int,
        day: date,
        incoming_rows: Sequence[tuple[datetime, list[str]]],
        *,
        rebuild: bool = False,
    ) -> FileWriteResult:
        """
        Atomically create or merge a single station's daily CSV file.

        - ``rebuild=False`` (default): ON CONFLICT (created_datetime) DO NOTHING.
          Preserves existing rows, adds only new timestamps, sorts ascending, and
          skips writing to disk if zero new rows were added to a valid existing file.
        - ``rebuild=True``: Replaces the daily file with ``incoming_rows`` (sorted,
          deduplicated). If ``incoming_rows`` is empty, removes any existing file.
        """
        device_id = int(device_id)
        day = parse_iso_date(day)
        target_path = self.get_file_path(device_id, day)
        lock_file = self._lock_dir() / f"file_{device_id}_{day.isoformat()}.lock"

        with _distributed_and_file_lock(
            self._file_lock_key(device_id, day),
            lock_file,
            ttl_seconds=self.lock_ttl_seconds,
        ):
            existed = target_path.exists()

            if rebuild:
                deduped: dict[datetime, list[str]] = {}
                skipped = 0
                for ts_key, cells in incoming_rows:
                    if ts_key in deduped:
                        skipped += 1
                    else:
                        deduped[ts_key] = cells

                if not deduped:
                    removed = False
                    if existed:
                        try:
                            target_path.unlink()
                            removed = True
                        except FileNotFoundError:
                            pass
                    return FileWriteResult(
                        device_id=device_id,
                        date=day,
                        path=target_path,
                        created=False,
                        written=False,
                        rows_added=0,
                        rows_skipped_conflict=skipped,
                        total_rows=0,
                        removed=removed,
                    )

                sorted_rows = [cells for _, cells in sorted(deduped.items(), key=lambda kv: kv[0])]
                _atomic_write_csv(target_path, sorted_rows, delimiter=self.delimiter)
                return FileWriteResult(
                    device_id=device_id,
                    date=day,
                    path=target_path,
                    created=not existed,
                    written=True,
                    rows_added=len(sorted_rows),
                    rows_skipped_conflict=skipped,
                    total_rows=len(sorted_rows),
                )

            # Merge mode (ON CONFLICT DO NOTHING)
            if not incoming_rows and not existed:
                return FileWriteResult(
                    device_id=device_id,
                    date=day,
                    path=target_path,
                    created=False,
                    written=False,
                    rows_added=0,
                    rows_skipped_conflict=0,
                    total_rows=0,
                )

            existing, is_valid = _read_existing_csv(
                target_path, self.tz, delimiter=self.delimiter
            )
            rebuilt_from_corrupt = existed and not is_valid
            rows_added = 0
            rows_skipped = 0

            for ts_key, cells in incoming_rows:
                if ts_key in existing:
                    rows_skipped += 1
                else:
                    existing[ts_key] = cells
                    rows_added += 1

            # No-op short-circuit: nothing new to write and existing file is healthy
            if existed and is_valid and rows_added == 0:
                return FileWriteResult(
                    device_id=device_id,
                    date=day,
                    path=target_path,
                    created=False,
                    written=False,
                    rows_added=0,
                    rows_skipped_conflict=rows_skipped,
                    total_rows=len(existing),
                )

            if not existing:
                return FileWriteResult(
                    device_id=device_id,
                    date=day,
                    path=target_path,
                    created=False,
                    written=False,
                    rows_added=0,
                    rows_skipped_conflict=rows_skipped,
                    total_rows=0,
                )

            sorted_rows = [
                cells for _, cells in sorted(existing.items(), key=lambda kv: kv[0])
            ]
            _atomic_write_csv(target_path, sorted_rows, delimiter=self.delimiter)
            return FileWriteResult(
                device_id=device_id,
                date=day,
                path=target_path,
                created=not existed,
                written=True,
                rows_added=rows_added,
                rows_skipped_conflict=rows_skipped,
                total_rows=len(sorted_rows),
                rebuilt_from_corrupt=rebuilt_from_corrupt,
            )

    # ------------------------------------------------------------------
    # DB Query Helper
    # ------------------------------------------------------------------

    def _query_ospm_rows(
        self,
        *,
        start_dt: datetime,
        end_dt: datetime,
        device_ids: Sequence[int] | None = None,
    ):
        qs = OSPM.objects.filter(
            created_datetime__gte=start_dt,
            created_datetime__lt=end_dt,
            status__in=self.statuses,
        )
        if device_ids is not None:
            ids = [int(d) for d in device_ids]
            if len(ids) == 1:
                qs = qs.filter(device_id=ids[0])
            else:
                qs = qs.filter(device_id__in=ids)

        return (
            qs.order_by("device_id", "created_datetime")
            .values_list(*CSV_COLUMNS)
            .iterator(chunk_size=self.chunk_size)
        )

    def _day_bounds(self, start_day: date, end_day: date) -> tuple[datetime, datetime]:
        """Half-open local-timezone range ``[start_day 00:00, (end_day + 1) 00:00)``."""
        start_dt = ensure_local_datetime(
            datetime.combine(start_day, dt_time.min), self.tz
        )
        end_dt = ensure_local_datetime(
            datetime.combine(end_day + timedelta(days=1), dt_time.min), self.tz
        )
        return start_dt, end_dt

    # ------------------------------------------------------------------
    # Situation 1: Periodic Hourly / Configurable Lookback Window Export
    # ------------------------------------------------------------------

    def export_recent_window(
        self,
        *,
        lookback_hours: int | float | None = None,
        overlap_minutes: int | float | None = None,
        reference_time: datetime | None = None,
        device_ids: Sequence[int] | None = None,
        apply_retention: bool = True,
    ) -> ExportSummary:
        """
        Export raw OSPM rows from the past ``lookback_hours`` (+ ``overlap_minutes``)
        into each station's daily CSV file(s) using ON CONFLICT DO NOTHING semantics.

        Automatically splits readings across midnight boundaries in the configured
        export timezone (default UTC, matching PostgreSQL/TimescaleDB storage)
        and enforces per-station count-based retention whenever a new file is created.
        """
        hours = (
            float(lookback_hours)
            if lookback_hours is not None
            else float(get_csv_lookback_hours())
        )
        overlap = (
            float(overlap_minutes)
            if overlap_minutes is not None
            else float(get_csv_overlap_minutes())
        )
        if hours <= 0:
            raise ValueError("lookback_hours must be greater than 0.")
        if overlap < 0:
            raise ValueError("overlap_minutes cannot be negative.")

        window_end = ensure_local_datetime(reference_time or timezone.now(), self.tz)
        window_start = window_end - timedelta(hours=hours, minutes=overlap)

        summary = ExportSummary()
        stations_with_new_files: set[int] = set()
        busy_errors: list[CSVExportLockBusy] = []

        current_key: tuple[int, date] | None = None
        current_rows: list[tuple[datetime, list[str]]] = []

        def flush_group(dev_id: int, day: date, rows: list[tuple[datetime, list[str]]]):
            try:
                result = self.write_station_day_rows(dev_id, day, rows, rebuild=False)
                summary.record_write(result)
                summary.stations_touched.append(dev_id)
                if result.created:
                    stations_with_new_files.add(dev_id)
            except CSVExportLockBusy as exc:
                busy_errors.append(exc)
                summary.errors.append(f"lock_busy device={dev_id} date={day}: {exc}")
                logger.warning(
                    "CSV lock busy during hourly export for device=%s date=%s",
                    dev_id,
                    day,
                )
            except Exception as exc:
                summary.errors.append(f"device={dev_id} date={day}: {exc}")
                logger.exception(
                    "CSV hourly export failed for device=%s date=%s", dev_id, day
                )

        for raw_row in self._query_ospm_rows(
            start_dt=window_start,
            end_dt=window_end,
            device_ids=device_ids,
        ):
            utc_key, local_day, cells = _format_db_row(raw_row, self.tz)
            dev_id = int(raw_row[1])
            group_key = (dev_id, local_day)
            if current_key is not None and group_key != current_key:
                flush_group(current_key[0], current_key[1], current_rows)
                current_rows = []
            current_key = group_key
            current_rows.append((utc_key, cells))

        if current_key is not None and current_rows:
            flush_group(current_key[0], current_key[1], current_rows)

        if apply_retention and self.retention_files > 0:
            for dev_id in sorted(stations_with_new_files):
                try:
                    prune_res = self.enforce_station_retention(dev_id)
                    summary.files_pruned += len(prune_res["deleted"])
                    summary.stale_tmp_removed += prune_res["stale_tmp_removed"]
                except CSVExportLockBusy as exc:
                    busy_errors.append(exc)
                    summary.errors.append(f"retention_lock_busy device={dev_id}: {exc}")
                except Exception as exc:
                    summary.errors.append(f"retention device={dev_id}: {exc}")
                    logger.exception("Retention failed for device=%s", dev_id)

        if busy_errors:
            raise busy_errors[0]

        return summary

    # ------------------------------------------------------------------
    # Situation 2: Historical Dates & Date-Range Export (/aqs/OSPM/batch/ & CLI)
    # ------------------------------------------------------------------

    def export_station_dates(
        self,
        device_id: int,
        dates: Iterable[date | str],
        *,
        rebuild: bool = False,
        apply_retention: bool = True,
    ) -> ExportSummary:
        """
        Export (or rebuild) daily CSV files for a single station across specific
        historical dates (e.g. triggered after ``/aqs/OSPM/batch/`` commits).

        Optimizations:
        - Collapses contiguous dates into minimal TimescaleDB range queries.
        - Iterates spans newest-to-oldest and skips older dates guaranteed to be
          evicted by count-based retention (zero wasted DB/disk I/O for 4+ month old
          backfills when 90 newer daily files already exist).
        - Runs per-station retention once at the end if new files were created.
        """
        device_id = int(device_id)
        parsed_dates = sorted({parse_iso_date(d) for d in dates})
        summary = ExportSummary()
        if not parsed_dates:
            return summary

        target_date_set = set(parsed_dates)
        spans = collapse_date_spans(parsed_dates)

        existing_dates = (
            {info.date for info in self.list_station_files(device_id)}
            if apply_retention and self.retention_files > 0
            else set()
        )
        known_real_dates = set(existing_dates)
        created_any = False

        # Process newest spans first so retention early-cutoff is mathematically exact.
        for span_start, span_end in reversed(spans):
            if (
                apply_retention
                and self.retention_files > 0
                and len(known_real_dates) >= self.retention_files
            ):
                cutoff = sorted(known_real_dates)[-self.retention_files]
                if span_end < cutoff:
                    skipped_in_span = sum(
                        1 for d in target_date_set if span_start <= d <= span_end
                    )
                    summary.dates_skipped_by_retention += skipped_in_span
                    logger.info(
                        "Skipping historical CSV span %s..%s for device=%s "
                        "(older than %d-file retention cutoff %s).",
                        span_start,
                        span_end,
                        device_id,
                        self.retention_files,
                        cutoff,
                    )
                    continue
                if span_start < cutoff:
                    skipped_in_span = sum(
                        1 for d in target_date_set if span_start <= d < cutoff
                    )
                    summary.dates_skipped_by_retention += skipped_in_span
                    span_start = cutoff

            span_target_dates = sorted(
                d for d in target_date_set if span_start <= d <= span_end
            )
            if not span_target_dates:
                continue

            start_dt, end_dt = self._day_bounds(span_start, span_end)
            rows_by_day: dict[date, list[tuple[datetime, list[str]]]] = {
                d: [] for d in span_target_dates
            }

            for raw_row in self._query_ospm_rows(
                start_dt=start_dt,
                end_dt=end_dt,
                device_ids=[device_id],
            ):
                utc_key, local_day, cells = _format_db_row(raw_row, self.tz)
                bucket = rows_by_day.get(local_day)
                if bucket is not None:
                    bucket.append((utc_key, cells))

            # Write newest day first within the span too
            for day in reversed(span_target_dates):
                if (
                    apply_retention
                    and self.retention_files > 0
                    and len(known_real_dates) >= self.retention_files
                ):
                    cutoff = sorted(known_real_dates)[-self.retention_files]
                    if day < cutoff:
                        summary.dates_skipped_by_retention += 1
                        continue

                day_rows = rows_by_day[day]
                if not day_rows and not rebuild:
                    continue

                result = self.write_station_day_rows(
                    device_id, day, day_rows, rebuild=rebuild
                )
                summary.record_write(result)
                summary.stations_touched.append(device_id)
                if result.removed:
                    known_real_dates.discard(day)
                elif result.total_rows > 0:
                    known_real_dates.add(day)
                    if result.created:
                        created_any = True

        if (
            apply_retention
            and self.retention_files > 0
            and (created_any or len(known_real_dates) > self.retention_files)
        ):
            prune_res = self.enforce_station_retention(device_id)
            summary.files_pruned += len(prune_res["deleted"])
            summary.stale_tmp_removed += prune_res["stale_tmp_removed"]

        return summary

    def export_date_range(
        self,
        start_date: date | str,
        end_date: date | str,
        *,
        device_ids: Sequence[int] | None = None,
        rebuild: bool = False,
        apply_retention: bool = True,
    ) -> ExportSummary:
        """
        Export daily CSV files across an inclusive Gregorian date range
        ``[start_date, end_date]`` for specified devices (or all devices with data
        in that range). Ideal for initial seeding or manual historical backfill.
        """
        start = parse_iso_date(start_date)
        end = parse_iso_date(end_date)
        if end < start:
            raise InvalidCSVDateError("end_date must be >= start_date.")

        total_days = (end - start).days + 1
        all_dates = [start + timedelta(days=i) for i in range(total_days)]

        if device_ids is not None:
            target_devices = sorted({int(d) for d in device_ids})
        else:
            start_dt, end_dt = self._day_bounds(start, end)
            target_devices = sorted(
                OSPM.objects.filter(
                    created_datetime__gte=start_dt,
                    created_datetime__lt=end_dt,
                    status__in=self.statuses,
                )
                .values_list("device_id", flat=True)
                .distinct()
            )

        aggregate = ExportSummary()
        for dev_id in target_devices:
            sub = self.export_station_dates(
                dev_id,
                all_dates,
                rebuild=rebuild,
                apply_retention=apply_retention,
            )
            aggregate.files_created += sub.files_created
            aggregate.files_updated += sub.files_updated
            aggregate.files_unchanged += sub.files_unchanged
            aggregate.files_removed += sub.files_removed
            aggregate.rows_added += sub.rows_added
            aggregate.rows_skipped_conflict += sub.rows_skipped_conflict
            aggregate.dates_skipped_by_retention += sub.dates_skipped_by_retention
            aggregate.files_pruned += sub.files_pruned
            aggregate.stale_tmp_removed += sub.stale_tmp_removed
            aggregate.stations_touched.extend(sub.stations_touched)
            aggregate.errors.extend(sub.errors)

        return aggregate

    # ------------------------------------------------------------------
    # Count-Based Per-Station Retention Policy
    # ------------------------------------------------------------------

    def _cleanup_stale_tmp_files(self, device_id: int) -> int:
        """Remove orphaned `.tmp` files for ``device_id`` older than ``stale_tmp_seconds``."""
        directory = self.station_dir(device_id)
        if not directory.is_dir():
            return 0

        now_epoch = time.time()
        removed = 0
        marker = f"_{int(device_id)}.csv."

        try:
            entries = list(os.scandir(directory))
        except FileNotFoundError:
            return 0

        for entry in entries:
            name = entry.name
            if not (name.startswith(".") and name.endswith(".tmp") and marker in name):
                continue
            try:
                if not entry.is_file(follow_symlinks=False):
                    continue
                age = now_epoch - entry.stat(follow_symlinks=False).st_mtime
                if age >= self.stale_tmp_seconds:
                    os.unlink(entry.path)
                    removed += 1
            except FileNotFoundError:
                pass
            except OSError:
                logger.warning(
                    "Could not delete stale temp file %s", entry.path, exc_info=True
                )
        return removed

    def enforce_station_retention(
        self, device_id: int, *, max_files: int | None = None
    ) -> dict:
        """
        Keep at most ``max_files`` (default ``CSV_EXPORT_RETENTION_FILES``, 90)
        newest daily CSV files for ``device_id``, deleting the oldest files first
        ordered strictly by parsed filename date (NOT filesystem mtime).
        """
        device_id = int(device_id)
        limit = self.retention_files if max_files is None else int(max_files)
        if limit <= 0:
            raise ValueError("max_files retention limit must be a positive integer.")

        lock_file = self._lock_dir() / f"station_{device_id}.lock"
        deleted_filenames: list[str] = []

        with _distributed_and_file_lock(
            self._station_lock_key(device_id),
            lock_file,
            ttl_seconds=self.lock_ttl_seconds,
        ):
            stale_removed = self._cleanup_stale_tmp_files(device_id)
            files_asc = self.list_station_files(device_id, descending=False)
            excess = len(files_asc) - limit

            if excess > 0:
                for file_info in files_asc[:excess]:
                    try:
                        os.unlink(file_info.path)
                        deleted_filenames.append(file_info.filename)
                    except FileNotFoundError:
                        pass
                    except OSError:
                        logger.exception(
                            "Failed to delete expired CSV file %s", file_info.path
                        )

            kept_count = max(0, len(files_asc) - len(deleted_filenames))
            if deleted_filenames:
                logger.info(
                    "Retention pruned %d oldest CSV file(s) for device=%s (limit=%d, kept=%d): %s",
                    len(deleted_filenames),
                    device_id,
                    limit,
                    kept_count,
                    deleted_filenames,
                )

            return {
                "device_id": device_id,
                "limit": limit,
                "kept": kept_count,
                "deleted": deleted_filenames,
                "stale_tmp_removed": stale_removed,
            }

    def enforce_retention_all(self, *, max_files: int | None = None) -> dict:
        """Sweep all station folders on disk and apply per-station count retention."""
        station_ids = self.discover_station_ids()
        total_deleted = 0
        total_stale = 0
        per_station: list[dict] = []
        errors: list[str] = []

        for dev_id in station_ids:
            try:
                res = self.enforce_station_retention(dev_id, max_files=max_files)
                total_deleted += len(res["deleted"])
                total_stale += res["stale_tmp_removed"]
                per_station.append(res)
            except Exception as exc:
                errors.append(f"device={dev_id}: {exc}")
                logger.exception("Retention sweep failed for device=%s", dev_id)

        return {
            "stations_checked": len(station_ids),
            "files_pruned": total_deleted,
            "stale_tmp_removed": total_stale,
            "errors": errors,
            "details": per_station,
        }
