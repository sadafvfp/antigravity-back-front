import csv
import io
import json
import math
import os
import tempfile
import threading
import time
from datetime import date, datetime, timedelta, timezone as dt_timezone
from pathlib import Path
from types import SimpleNamespace
from unittest.mock import MagicMock, patch
from zoneinfo import ZoneInfo

from django.conf import settings
from django.core.cache import cache
from django.core.management import call_command
from django.core.management.base import CommandError
from django.db import OperationalError
from django.test import SimpleTestCase, override_settings
from django.urls import resolve
from django.utils import timezone
from rest_framework.test import APIRequestFactory, force_authenticate

from backend.apps.api_public.views.csv_export import (
    StationCSVDownloadAPIView,
    StationCSVListAPIView,
)
from backend.apps.device.models import DataStatus
from backend.apps.device.services import HistoryDataService
from backend.apps.device.tasks import (
    CSV_HOURLY_RUN_LOCK_KEY,
    enforce_csv_retention_all,
    export_recent_ospm_to_csv,
    export_station_dates_to_csv,
    flush_pending_ospm_csv_export,
)
from backend.apps.export.csv_exporter import (
    CSV_COLUMNS,
    CSVExportLockBusy,
    InvalidCSVDateError,
    OSPMCSVExporter,
    _format_db_row,
    build_csv_filename,
    collapse_date_spans,
    normalize_csv_delimiter,
    parse_csv_filename,
    parse_iso_date,
)

TEHRAN_TZ = dt_timezone(timedelta(hours=3, minutes=30))


def _make_db_row(
    dt: datetime,
    device_id: int = 110,
    pm10: float = 25.5,
    pm25: float = 12.2,
    temperature: float = 21.0,
    humidity: float = 40.0,
    flow: float | None = 2.5,
    error_code: int | None = 0,
    status: int = int(DataStatus.PRODUCTION),
):
    return (
        dt,
        device_id,
        pm10,
        pm25,
        temperature,
        humidity,
        flow,
        error_code,
        status,
    )


def _read_csv_rows(path: Path) -> tuple[list[str], list[list[str]]]:
    with open(path, "r", encoding="utf-8", newline="") as f:
        reader = csv.reader(f)
        header = next(reader)
        return header, list(reader)


@override_settings(
    CACHES={"default": {"BACKEND": "django.core.cache.backends.locmem.LocMemCache"}}
)
class CSVParsingAndUtilityTests(SimpleTestCase):
    def test_parse_iso_date_strict(self):
        self.assertEqual(parse_iso_date("2026-12-08"), date(2026, 12, 8))
        self.assertEqual(parse_iso_date(date(2026, 12, 8)), date(2026, 12, 8))
        for bad in (
            "../etc/passwd",
            "2026-2-8",
            "2026-02-30",
            "2026/12/08",
            "2026-12-08_110.csv",
            "",
            None,
        ):
            with self.assertRaises(InvalidCSVDateError):
                parse_iso_date(bad)

    def test_parse_csv_filename(self):
        self.assertEqual(
            parse_csv_filename("2026-12-08_110.csv"), (date(2026, 12, 8), 110)
        )
        for bad in (
            ".2026-12-08_110.csv.123.tmp",
            "2026-12-08_abc.csv",
            "2026-02-30_110.csv",
            "2026-12-08_110.xlsx",
            "notes.txt",
        ):
            self.assertIsNone(parse_csv_filename(bad))

    def test_collapse_date_spans(self):
        dates = [
            date(2026, 9, 1),
            date(2026, 9, 2),
            date(2026, 9, 3),
            date(2026, 10, 15),
            date(2026, 11, 1),
            date(2026, 11, 2),
        ]
        self.assertEqual(
            collapse_date_spans(dates),
            [
                (date(2026, 9, 1), date(2026, 9, 3)),
                (date(2026, 10, 15), date(2026, 10, 15)),
                (date(2026, 11, 1), date(2026, 11, 2)),
            ],
        )

    def test_collapse_date_spans_splits_long_ranges(self):
        start = date(2026, 1, 1)
        dates = [start + timedelta(days=i) for i in range(65)]
        spans = collapse_date_spans(dates, max_span_days=31)
        self.assertEqual(
            spans,
            [
                (date(2026, 1, 1), date(2026, 1, 31)),
                (date(2026, 2, 1), date(2026, 3, 3)),
                (date(2026, 3, 4), date(2026, 3, 6)),
            ],
        )

    def test_format_db_row_preserves_exact_db_utc_datetime_and_sanitizes_nulls(self):
        # Exact PostgreSQL/TimescaleDB timestamptz value (UTC, Gregorian, no Persian conversion)
        utc_dt = datetime(2026, 12, 8, 21, 0, 0, tzinfo=dt_timezone.utc)
        raw = _make_db_row(
            utc_dt,
            device_id=110,
            pm10=math.nan,
            pm25=math.inf,
            flow=None,
            error_code=None,
            status=int(DataStatus.SUSPICIOUS),
        )
        utc_key, file_day, cells = _format_db_row(raw, dt_timezone.utc)
        self.assertEqual(file_day, date(2026, 12, 8))
        self.assertEqual(utc_key, utc_dt)
        self.assertEqual(cells[0], "2026-12-08 21:00:00+00:00")
        self.assertEqual(cells[1], "110")
        self.assertEqual(cells[2], "")  # NaN sanitized
        self.assertEqual(cells[3], "")  # Inf sanitized
        self.assertEqual(cells[6], "")  # flow=None
        self.assertEqual(cells[7], "")  # error_code=None
        self.assertEqual(cells[8], "2")  # SUSPICIOUS

    def test_default_exporter_uses_tehran_timezone_and_comma_delimiter(self):
        with tempfile.TemporaryDirectory() as tmp:
            exp = OSPMCSVExporter(export_root=tmp)
            self.assertEqual(exp.tz, ZoneInfo("Asia/Tehran"))
            self.assertEqual(exp.delimiter, ",")

    def test_normalize_csv_delimiter_supports_comma_semicolon_colon_and_aliases(self):
        self.assertEqual(normalize_csv_delimiter(None), ",")
        self.assertEqual(normalize_csv_delimiter(","), ",")
        self.assertEqual(normalize_csv_delimiter("comma"), ",")
        self.assertEqual(normalize_csv_delimiter(";"), ";")
        self.assertEqual(normalize_csv_delimiter("semicolon"), ";")
        self.assertEqual(normalize_csv_delimiter(":"), ":")
        self.assertEqual(normalize_csv_delimiter("colon"), ":")
        self.assertEqual(normalize_csv_delimiter("\t"), "\t")
        self.assertEqual(normalize_csv_delimiter("tab"), "\t")
        for bad in ("", "|", ",,", "invalid"):
            with self.assertRaises(ValueError):
                normalize_csv_delimiter(bad)


@override_settings(
    CACHES={"default": {"BACKEND": "django.core.cache.backends.locmem.LocMemCache"}}
)
class CSVExporterCoreTests(SimpleTestCase):
    def setUp(self):
        cache.clear()
        self.tmpdir = tempfile.TemporaryDirectory()
        self.root = Path(self.tmpdir.name)
        self.exporter = OSPMCSVExporter(
            export_root=self.root,
            retention_files=5,
            statuses=(0, 2),
            subdir_per_station=True,
            tz=TEHRAN_TZ,
        )

    def tearDown(self):
        cache.clear()
        self.tmpdir.cleanup()

    def _formatted_rows(self, raw_rows):
        out = []
        for r in raw_rows:
            utc_key, _, cells = _format_db_row(r, TEHRAN_TZ)
            out.append((utc_key, cells))
        return out

    def test_write_merge_on_conflict_do_nothing_sorted_and_noop(self):
        day = date(2026, 12, 8)
        t1 = datetime(2026, 12, 8, 10, 0, 0, tzinfo=TEHRAN_TZ)
        t2 = datetime(2026, 12, 8, 10, 6, 0, tzinfo=TEHRAN_TZ)
        t_mid = datetime(2026, 12, 8, 10, 3, 0, tzinfo=TEHRAN_TZ)

        res1 = self.exporter.write_station_day_rows(
            110,
            day,
            self._formatted_rows(
                [
                    _make_db_row(t1, pm10=10.0),
                    _make_db_row(t2, pm10=20.0),
                ]
            ),
        )
        self.assertTrue(res1.created)
        self.assertTrue(res1.written)
        self.assertEqual(res1.rows_added, 2)
        self.assertEqual(res1.total_rows, 2)

        # Second write: duplicate t1 with DIFFERENT pm10 (must DO NOTHING) + out-of-order t_mid
        res2 = self.exporter.write_station_day_rows(
            110,
            day,
            self._formatted_rows(
                [
                    _make_db_row(t1, pm10=999.0),
                    _make_db_row(t_mid, pm10=15.0),
                ]
            ),
        )
        self.assertFalse(res2.created)
        self.assertTrue(res2.written)
        self.assertEqual(res2.rows_added, 1)
        self.assertEqual(res2.rows_skipped_conflict, 1)
        self.assertEqual(res2.total_rows, 3)

        header, rows = _read_csv_rows(res1.path)
        self.assertEqual(header, list(CSV_COLUMNS))
        self.assertEqual(
            [r[0] for r in rows],
            [str(t1), str(t_mid), str(t2)],
        )
        # Original t1 pm10=10.0 preserved (ON CONFLICT DO NOTHING)
        self.assertEqual(rows[0][2], "10.0")
        self.assertEqual(rows[1][2], "15.0")

        # Third write: all duplicates -> no-op short-circuit, mtime untouched
        mtime_before = res1.path.stat().st_mtime_ns
        res3 = self.exporter.write_station_day_rows(
            110,
            day,
            self._formatted_rows([_make_db_row(t1, pm10=888.0)]),
        )
        self.assertFalse(res3.written)
        self.assertEqual(res3.rows_added, 0)
        self.assertEqual(res3.rows_skipped_conflict, 1)
        self.assertEqual(res1.path.stat().st_mtime_ns, mtime_before)

    def test_corrupted_or_empty_existing_file_is_recovered(self):
        day = date(2026, 12, 8)
        target = self.exporter.get_file_path(110, day)
        target.parent.mkdir(parents=True, exist_ok=True)
        target.write_text("bad,header\ncorrupt", encoding="utf-8")

        t1 = datetime(2026, 12, 8, 11, 0, 0, tzinfo=TEHRAN_TZ)
        res = self.exporter.write_station_day_rows(
            110, day, self._formatted_rows([_make_db_row(t1, pm10=42.0)])
        )
        self.assertTrue(res.written)
        self.assertTrue(res.rebuilt_from_corrupt)
        header, rows = _read_csv_rows(target)
        self.assertEqual(header, list(CSV_COLUMNS))
        self.assertEqual(len(rows), 1)
        self.assertEqual(rows[0][2], "42.0")

    def test_rebuild_mode_replaces_or_removes_empty_day(self):
        day = date(2026, 12, 8)
        t1 = datetime(2026, 12, 8, 10, 0, 0, tzinfo=TEHRAN_TZ)
        t2 = datetime(2026, 12, 8, 10, 3, 0, tzinfo=TEHRAN_TZ)

        self.exporter.write_station_day_rows(
            110,
            day,
            self._formatted_rows([_make_db_row(t1, pm10=10.0), _make_db_row(t2, pm10=20.0)]),
        )
        # Rebuild with only t2 (e.g. after admin deleted t1)
        res = self.exporter.write_station_day_rows(
            110,
            day,
            self._formatted_rows([_make_db_row(t2, pm10=20.0)]),
            rebuild=True,
        )
        self.assertTrue(res.written)
        self.assertEqual(res.total_rows, 1)

        # Rebuild with empty rows removes obsolete file
        res_empty = self.exporter.write_station_day_rows(110, day, [], rebuild=True)
        self.assertTrue(res_empty.removed)
        self.assertFalse(res_empty.path.exists())

    def test_hourly_export_splits_across_midnight_and_multi_station(self):
        # Reference time 2026-12-09 00:05 Tehran; lookback 1h + 5m -> 23:00..00:05
        ref = datetime(2026, 12, 9, 0, 5, 0, tzinfo=TEHRAN_TZ)
        raw_rows = [
            _make_db_row(datetime(2026, 12, 8, 23, 54, 0, tzinfo=TEHRAN_TZ), device_id=101, pm10=11.0),
            _make_db_row(datetime(2026, 12, 8, 23, 57, 0, tzinfo=TEHRAN_TZ), device_id=101, pm10=12.0),
            _make_db_row(datetime(2026, 12, 9, 0, 0, 0, tzinfo=TEHRAN_TZ), device_id=101, pm10=13.0),
            _make_db_row(datetime(2026, 12, 9, 0, 3, 0, tzinfo=TEHRAN_TZ), device_id=102, pm10=21.0, status=2),
        ]

        with patch.object(self.exporter, "_query_ospm_rows", return_value=iter(raw_rows)) as query_mock:
            summary = self.exporter.export_recent_window(
                lookback_hours=1, overlap_minutes=5, reference_time=ref
            )

        query_mock.assert_called_once()
        kwargs = query_mock.call_args.kwargs
        self.assertEqual(kwargs["start_dt"], datetime(2026, 12, 8, 23, 0, 0, tzinfo=TEHRAN_TZ))
        self.assertEqual(kwargs["end_dt"], ref)

        self.assertEqual(summary.files_created, 3)
        self.assertEqual(summary.rows_added, 4)

        _, rows_101_d1 = _read_csv_rows(self.exporter.get_file_path(101, date(2026, 12, 8)))
        _, rows_101_d2 = _read_csv_rows(self.exporter.get_file_path(101, date(2026, 12, 9)))
        _, rows_102_d2 = _read_csv_rows(self.exporter.get_file_path(102, date(2026, 12, 9)))
        self.assertEqual(len(rows_101_d1), 2)
        self.assertEqual(len(rows_101_d2), 1)
        self.assertEqual(len(rows_102_d2), 1)
        self.assertEqual(rows_102_d2[0][8], "2")

    def test_count_based_retention_deletes_oldest_by_filename_date_not_mtime(self):
        # Retention limit is 5 in setUp. Create 5 recent days first.
        base = date(2026, 12, 4)
        for i in range(5):
            d = base + timedelta(days=i)  # Dec 4..8
            dt = datetime(d.year, d.month, d.day, 12, 0, 0, tzinfo=TEHRAN_TZ)
            self.exporter.write_station_day_rows(110, d, self._formatted_rows([_make_db_row(dt)]))

        # Now write an OLDER historical day (Dec 6 is newer; write Dec 1 AFTER Dec 8 so Dec 1 has NEWEST mtime)
        time.sleep(0.02)
        old_day = date(2026, 12, 1)
        old_dt = datetime(2026, 12, 1, 12, 0, 0, tzinfo=TEHRAN_TZ)
        self.exporter.write_station_day_rows(110, old_day, self._formatted_rows([_make_db_row(old_dt)]))

        # Now enforce retention -> MUST delete Dec 1 (oldest date), NOT Dec 4 (oldest mtime)!
        res = self.exporter.enforce_station_retention(110)
        self.assertEqual(res["deleted"], ["2026-12-01_110.csv"])
        self.assertEqual(res["kept"], 5)
        remaining = [f.date for f in self.exporter.list_station_files(110, descending=False)]
        self.assertEqual(remaining, [base + timedelta(days=i) for i in range(5)])

    def test_retention_90_files_prunes_first_on_day_91(self):
        exporter_90 = OSPMCSVExporter(
            export_root=self.root / "r90",
            retention_files=90,
            tz=TEHRAN_TZ,
        )
        start = date(2026, 9, 1)
        # Create 91 daily files
        for i in range(91):
            d = start + timedelta(days=i)
            p = exporter_90.get_file_path(200, d)
            p.parent.mkdir(parents=True, exist_ok=True)
            p.write_text(",".join(CSV_COLUMNS) + "\n", encoding="utf-8")

        res = exporter_90.enforce_station_retention(200)
        self.assertEqual(res["kept"], 90)
        self.assertEqual(res["deleted"], ["2026-09-01_200.csv"])

    def test_retention_flat_directory_mode_isolates_stations(self):
        flat_exporter = OSPMCSVExporter(
            export_root=self.root / "flat",
            retention_files=2,
            subdir_per_station=False,
            tz=TEHRAN_TZ,
        )
        for dev in (10, 20):
            for day_num in (1, 2, 3):
                d = date(2026, 12, day_num)
                dt = datetime(2026, 12, day_num, 9, 0, 0, tzinfo=TEHRAN_TZ)
                flat_exporter.write_station_day_rows(
                    dev, d, self._formatted_rows([_make_db_row(dt, device_id=dev)])
                )

        res = flat_exporter.enforce_retention_all()
        self.assertEqual(res["stations_checked"], 2)
        self.assertEqual(res["files_pruned"], 2)
        self.assertEqual(
            [f.filename for f in flat_exporter.list_station_files(10, descending=False)],
            ["2026-12-02_10.csv", "2026-12-03_10.csv"],
        )
        self.assertEqual(
            [f.filename for f in flat_exporter.list_station_files(20, descending=False)],
            ["2026-12-02_20.csv", "2026-12-03_20.csv"],
        )

    def test_stale_tmp_file_cleanup_preserves_fresh_tmp(self):
        station_dir = self.exporter.station_dir(110)
        station_dir.mkdir(parents=True, exist_ok=True)
        stale_tmp = station_dir / ".2026-12-08_110.csv.999.abcd1234.tmp"
        fresh_tmp = station_dir / ".2026-12-08_110.csv.999.ef567890.tmp"
        stale_tmp.write_text("partial", encoding="utf-8")
        fresh_tmp.write_text("active", encoding="utf-8")

        old_mtime = time.time() - 7200
        os.utime(stale_tmp, (old_mtime, old_mtime))

        res = self.exporter.enforce_station_retention(110)
        self.assertEqual(res["stale_tmp_removed"], 1)
        self.assertFalse(stale_tmp.exists())
        self.assertTrue(fresh_tmp.exists())

    def test_historical_export_skips_dates_beyond_retention_without_querying(self):
        # Pre-populate 5 files: Dec 4..8 (retention limit = 5)
        for day_num in range(4, 9):
            d = date(2026, 12, day_num)
            dt = datetime(2026, 12, day_num, 12, 0, 0, tzinfo=TEHRAN_TZ)
            self.exporter.write_station_day_rows(110, d, self._formatted_rows([_make_db_row(dt)]))

        # Backfill request for 2 months ago (Oct 1..5): must be skipped with 0 DB queries!
        old_dates = [date(2026, 10, d) for d in range(1, 6)]
        with patch.object(self.exporter, "_query_ospm_rows") as query_mock:
            summary = self.exporter.export_station_dates(110, old_dates)

        query_mock.assert_not_called()
        self.assertEqual(summary.dates_skipped_by_retention, 5)
        self.assertEqual(summary.files_created, 0)

    def test_historical_export_fills_gap_and_prunes_oldest(self):
        # Pre-populate 5 files with a gap at Dec 6: Dec 3, 4, 5, 7, 8 (retention limit = 5)
        for day_num in (3, 4, 5, 7, 8):
            d = date(2026, 12, day_num)
            dt = datetime(2026, 12, day_num, 12, 0, 0, tzinfo=TEHRAN_TZ)
            self.exporter.write_station_day_rows(110, d, self._formatted_rows([_make_db_row(dt)]))

        gap_row = [_make_db_row(datetime(2026, 12, 6, 14, 0, 0, tzinfo=TEHRAN_TZ))]
        with patch.object(self.exporter, "_query_ospm_rows", return_value=iter(gap_row)):
            summary = self.exporter.export_station_dates(110, [date(2026, 12, 6)])

        self.assertEqual(summary.files_created, 1)
        self.assertEqual(summary.files_pruned, 1)
        remaining = [f.date for f in self.exporter.list_station_files(110, descending=False)]
        self.assertEqual(
            remaining,
            [date(2026, 12, 4), date(2026, 12, 5), date(2026, 12, 6), date(2026, 12, 7), date(2026, 12, 8)],
        )

    def test_historical_export_empty_recent_days_do_not_hide_older_data(self):
        # Station has 0 files; backfill Dec 1..10 where ONLY Dec 1..3 have DB rows.
        db_by_day = {
            date(2026, 12, 1): [_make_db_row(datetime(2026, 12, 1, 10, 0, 0, tzinfo=TEHRAN_TZ))],
            date(2026, 12, 2): [_make_db_row(datetime(2026, 12, 2, 10, 0, 0, tzinfo=TEHRAN_TZ))],
            date(2026, 12, 3): [_make_db_row(datetime(2026, 12, 3, 10, 0, 0, tzinfo=TEHRAN_TZ))],
        }

        def fake_query(*, start_dt, end_dt, device_ids=None):
            rows = []
            for d, d_rows in sorted(db_by_day.items()):
                for r in d_rows:
                    if start_dt <= r[0] < end_dt:
                        rows.append(r)
            return iter(rows)

        with patch.object(self.exporter, "_query_ospm_rows", side_effect=fake_query):
            summary = self.exporter.export_station_dates(
                110, [date(2026, 12, d) for d in range(1, 11)]
            )

        self.assertEqual(summary.files_created, 3)
        self.assertEqual(summary.dates_skipped_by_retention, 0)

    def test_distributed_lock_busy_raises_and_redis_failure_falls_back_to_file_lock(self):
        day = date(2026, 12, 8)
        lock_key = self.exporter._file_lock_key(110, day)
        cache.set(lock_key, "other-worker-token", timeout=60)

        t1 = datetime(2026, 12, 8, 10, 0, 0, tzinfo=TEHRAN_TZ)
        with patch("backend.apps.export.csv_exporter.DEFAULT_LOCK_WAIT_SECONDS", 0.1):
            with self.assertRaises(CSVExportLockBusy):
                self.exporter.write_station_day_rows(
                    110, day, self._formatted_rows([_make_db_row(t1)])
                )

        # Redis failure degrades cleanly to local OS file lock and still writes
        with patch("backend.apps.export.csv_exporter.cache.add", side_effect=ConnectionError("redis down")):
            res = self.exporter.write_station_day_rows(
                110, day, self._formatted_rows([_make_db_row(t1)])
            )
            self.assertTrue(res.created)
            self.assertEqual(res.total_rows, 1)

    def test_concurrent_thread_writes_merge_without_data_loss(self):
        day = date(2026, 12, 8)
        errors = []

        def worker(idx: int):
            try:
                dt = datetime(2026, 12, 8, 8, idx * 3, 0, tzinfo=TEHRAN_TZ)
                self.exporter.write_station_day_rows(
                    110, day, self._formatted_rows([_make_db_row(dt, pm10=float(idx))])
                )
            except Exception as exc:
                errors.append(exc)

        threads = [threading.Thread(target=worker, args=(i,)) for i in range(8)]
        for t in threads:
            t.start()
        for t in threads:
            t.join()

        self.assertEqual(errors, [])
        _, rows = _read_csv_rows(self.exporter.get_file_path(110, day))
        self.assertEqual(len(rows), 8)

    def test_custom_delimiter_write_merge_and_migration(self):
        day = date(2026, 12, 8)
        t1 = datetime(2026, 12, 8, 10, 0, 0, tzinfo=TEHRAN_TZ)
        t2 = datetime(2026, 12, 8, 10, 3, 0, tzinfo=TEHRAN_TZ)

        semi_exporter = OSPMCSVExporter(
            export_root=self.root / "semi",
            delimiter=";",
            tz=TEHRAN_TZ,
        )
        res1 = semi_exporter.write_station_day_rows(
            110, day, self._formatted_rows([_make_db_row(t1, pm10=12.5)])
        )
        self.assertTrue(res1.written)
        raw_text = res1.path.read_text(encoding="utf-8")
        self.assertIn(";".join(CSV_COLUMNS), raw_text)
        self.assertIn(";12.5;", raw_text)

        # Switching delimiter to colon migrates existing rows on merge without losing t1
        colon_exporter = OSPMCSVExporter(
            export_root=self.root / "semi",
            delimiter=":",
            tz=TEHRAN_TZ,
        )
        res2 = colon_exporter.write_station_day_rows(
            110, day, self._formatted_rows([_make_db_row(t2, pm10=18.5)])
        )
        self.assertTrue(res2.written)
        self.assertEqual(res2.total_rows, 2)
        migrated_text = res2.path.read_text(encoding="utf-8")
        self.assertIn(":".join(CSV_COLUMNS), migrated_text)
        self.assertIn(":12.5:", migrated_text)
        self.assertIn(":18.5:", migrated_text)


@override_settings(
    CACHES={"default": {"BACKEND": "django.core.cache.backends.locmem.LocMemCache"}},
    CSV_EXPORT_STATUSES=(0, 2),
)
class BatchHookAndCeleryTaskTests(SimpleTestCase):
    def setUp(self):
        cache.clear()

    def tearDown(self):
        cache.clear()

    @patch("backend.apps.device.tasks.flush_pending_ospm_csv_export.apply_async")
    @patch("backend.apps.device.tasks.export_station_dates_to_csv.delay")
    @patch("backend.apps.device.tasks.flush_pending_ospm_cagg_refresh.apply_async")
    @patch("backend.apps.device.tasks.refresh_ospm_continuous_aggregates.delay")
    def test_multi_batch_coalesces_dates_across_data_h_and_data_s(
        self, cagg_delay, cagg_flush, csv_delay, csv_flush
    ):
        # Batch 1 of 2: healthy Oct 10 08:00+03:30 + suspicious Oct 11 02:00+03:30
        # Verify batch date extraction aligns with default Asia/Tehran local dates (2026-10-10 & 2026-10-11)!
        HistoryDataService._post_commit_hooks(
            device_id=110,
            batch_key="bk1",
            batch_id=1,
            total_batch=2,
            data_h=[{"created_datetime": datetime(2026, 10, 10, 8, 0, tzinfo=TEHRAN_TZ)}],
            data_s=[{"created_datetime": datetime(2026, 10, 11, 2, 0, tzinfo=TEHRAN_TZ)}],
        )
        csv_delay.assert_not_called()
        csv_flush.assert_called_once()
        self.assertEqual(csv_flush.call_args.kwargs["args"], [110, 1])

        # Batch 2 of 2 (final): healthy Oct 12 10:00+03:30 -> flushes merged Tehran dates!
        HistoryDataService._post_commit_hooks(
            device_id=110,
            batch_key="bk2",
            batch_id=2,
            total_batch=2,
            data_h=[{"created_datetime": datetime(2026, 10, 12, 10, 0, tzinfo=TEHRAN_TZ)}],
            data_s=[],
        )
        csv_delay.assert_called_once_with(
            110, ["2026-10-10", "2026-10-11", "2026-10-12"]
        )
        self.assertIsNone(cache.get(HistoryDataService._csv_window_key(110)))

    @patch("backend.apps.device.tasks.export_station_dates_to_csv.delay")
    def test_interrupted_batch_fallback_flush_respects_version(self, csv_delay):
        win_key = HistoryDataService._csv_window_key(110)
        cache.set(win_key, {"dates": ["2026-10-01", "2026-10-02"], "version": 2}, 3600)

        # Stale version 1 -> ignored
        flush_pending_ospm_csv_export.run(110, 1)
        csv_delay.assert_not_called()
        self.assertIsNotNone(cache.get(win_key))

        # Matching version 2 -> flushed
        flush_pending_ospm_csv_export.run(110, 2)
        csv_delay.assert_called_once_with(110, ["2026-10-01", "2026-10-02"])
        self.assertIsNone(cache.get(win_key))

    @patch("backend.apps.device.tasks.export_station_dates_to_csv.delay")
    @patch("backend.apps.device.services.cache.add", side_effect=ConnectionError("redis down"))
    def test_redis_down_in_batch_hook_dispatches_directly(self, _cache_add, csv_delay):
        HistoryDataService._schedule_batch_csv_export(
            device_id=110,
            batch_id=1,
            total_batch=3,
            data_h=[{"created_datetime": datetime(2026, 10, 5, 12, 0, tzinfo=TEHRAN_TZ)}],
            data_s=[],
        )
        csv_delay.assert_called_once_with(110, ["2026-10-05"])

    @patch("backend.apps.device.tasks.OSPMCSVExporter.export_recent_window")
    def test_hourly_task_skips_when_singleton_lock_held(self, export_recent):
        cache.set(CSV_HOURLY_RUN_LOCK_KEY, "other-run", timeout=300)
        res = export_recent_ospm_to_csv.run()
        self.assertEqual(res, {"skipped": "already_running"})
        export_recent.assert_not_called()

    @patch("backend.apps.device.tasks.OSPMCSVExporter.export_station_dates")
    def test_historical_task_retries_on_lock_busy_and_db_error(self, export_dates):
        for exc in (CSVExportLockBusy("busy"), OperationalError("db reset")):
            export_dates.side_effect = exc
            with patch.object(
                export_station_dates_to_csv, "retry", side_effect=RuntimeError("retrying")
            ) as retry_mock:
                with self.assertRaises(RuntimeError):
                    export_station_dates_to_csv.run(110, ["2026-10-01"])
                retry_mock.assert_called_once()

    @patch("backend.apps.device.tasks.OSPMCSVExporter.enforce_retention_all")
    def test_retention_task_runs(self, enforce_all):
        enforce_all.return_value = {"stations_checked": 2, "files_pruned": 1}
        res = enforce_csv_retention_all.run()
        self.assertEqual(res["files_pruned"], 1)


@override_settings(
    CACHES={"default": {"BACKEND": "django.core.cache.backends.locmem.LocMemCache"}}
)
class ManagementCommandTests(SimpleTestCase):
    def test_rebuild_rejected_with_hourly_mode(self):
        with self.assertRaises(CommandError):
            call_command("export_ospm_csv", "--hours", "1", "--rebuild")

    def test_mutually_exclusive_modes_rejected(self):
        with self.assertRaises(CommandError):
            call_command("export_ospm_csv", "--hours", "1", "--prune-only")
        with self.assertRaises(CommandError):
            call_command("export_ospm_csv", "--end-date", "2026-12-08")

    @patch("backend.apps.export.csv_exporter.OSPMCSVExporter.export_recent_window")
    def test_default_recent_window_json_output(self, export_recent):
        summary = MagicMock()
        summary.to_dict.return_value = {"files_created": 2, "rows_added": 40}
        export_recent.return_value = summary

        out = io.StringIO()
        call_command("export_ospm_csv", "--hours", "2", "--json", stdout=out)
        data = json.loads(out.getvalue())
        self.assertEqual(data["mode"], "recent_window")
        self.assertEqual(data["files_created"], 2)
        export_recent.assert_called_once_with(
            lookback_hours=2.0,
            overlap_minutes=None,
            device_ids=None,
            apply_retention=True,
        )

    @patch("backend.apps.export.csv_exporter.OSPMCSVExporter.enforce_retention_all")
    def test_prune_only_mode(self, enforce_all):
        enforce_all.return_value = {"stations_checked": 3, "files_pruned": 2, "stale_tmp_removed": 0}
        out = io.StringIO()
        call_command("export_ospm_csv", "--prune-only", "--json", stdout=out)
        data = json.loads(out.getvalue())
        self.assertEqual(data["mode"], "prune_only")
        self.assertEqual(data["files_pruned"], 2)


@override_settings(
    ROOT_URLCONF="backend.urls.api",
    ALLOWED_HOSTS=["testserver", "127.0.0.1", "localhost"],
    CACHES={"default": {"BACKEND": "django.core.cache.backends.locmem.LocMemCache"}},
)
class StationCSVAPITests(SimpleTestCase):
    factory = APIRequestFactory()

    def setUp(self):
        cache.clear()
        self.tmpdir = tempfile.TemporaryDirectory()
        self.root = Path(self.tmpdir.name)
        self.user = SimpleNamespace(is_authenticated=True, is_superuser=False, id=1)
        self.device = SimpleNamespace(
            id=5,
            device_id=110,
            slug="تهران-تهران-هواشناسی",
            station_name="هواشناسی",
        )
        self.exporter = OSPMCSVExporter(
            export_root=self.root, retention_files=90, tz=TEHRAN_TZ
        )
        for day_num, pm10 in ((7, 22.5), (8, 33.5)):
            d = date(2026, 12, day_num)
            dt = datetime(2026, 12, day_num, 10, 0, 0, tzinfo=TEHRAN_TZ)
            utc_key, _, cells = _format_db_row(_make_db_row(dt, device_id=110, pm10=pm10), TEHRAN_TZ)
            self.exporter.write_station_day_rows(110, d, [(utc_key, cells)])

    def tearDown(self):
        cache.clear()
        self.tmpdir.cleanup()

    def test_unauthenticated_request_rejected(self):
        request = self.factory.get("/kwz/csv/device/110/")
        response = StationCSVListAPIView.as_view()(request, device_id=110)
        self.assertIn(response.status_code, (401, 403))

    @patch("backend.apps.api_public.views.csv_export.InfoService.get_device_by_slug")
    def test_list_by_persian_slug_and_date_filter(self, get_by_slug):
        get_by_slug.return_value = self.device
        with override_settings(CSV_EXPORT_ROOT=str(self.root)):
            request = self.factory.get(
                f"/kwz/csv/{self.device.slug}/",
                {"start_date": "2026-12-08", "ordering": "asc"},
            )
            force_authenticate(request, user=self.user)
            response = StationCSVListAPIView.as_view()(request, slug=self.device.slug)

        self.assertEqual(response.status_code, 200)
        self.assertEqual(response.data["device_id"], 110)
        self.assertEqual(response.data["count"], 1)
        self.assertEqual(response.data["files"][0]["filename"], "2026-12-08_110.csv")
        self.assertIn("/2026-12-08/", response.data["files"][0]["download_url"])

    @patch("backend.apps.api_public.views.csv_export.InfoService.get_device")
    def test_download_streams_csv_with_accept_text_csv(self, get_device):
        get_device.return_value = self.device
        with override_settings(CSV_EXPORT_ROOT=str(self.root)):
            request = self.factory.get(
                "/kwz/csv/device/110/2026-12-08/",
                HTTP_ACCEPT="text/csv",
            )
            force_authenticate(request, user=self.user)
            response = StationCSVDownloadAPIView.as_view()(
                request, device_id=110, date="2026-12-08"
            )
            content = b"".join(response.streaming_content).decode("utf-8")
            response.close()

        self.assertEqual(response.status_code, 200)
        self.assertIn("text/csv", response["Content-Type"])
        self.assertIn('filename="2026-12-08_110.csv"', response["Content-Disposition"])
        self.assertIn("created_datetime,device_id,pm10", content)
        self.assertIn("33.5", content)

    @patch("backend.apps.api_public.views.csv_export.InfoService.get_device")
    def test_download_rejects_bad_date_and_returns_404_when_missing(self, get_device):
        get_device.return_value = self.device
        with override_settings(CSV_EXPORT_ROOT=str(self.root)):
            # Traversal / bad date -> 400
            bad_req = self.factory.get("/kwz/csv/device/110/bad-date/")
            force_authenticate(bad_req, user=self.user)
            bad_resp = StationCSVDownloadAPIView.as_view()(
                bad_req, device_id=110, date="..2026-12-08"
            )
            self.assertEqual(bad_resp.status_code, 400)

            # Valid date without file -> 404
            miss_req = self.factory.get("/kwz/csv/device/110/2026-11-01/")
            force_authenticate(miss_req, user=self.user)
            miss_resp = StationCSVDownloadAPIView.as_view()(
                miss_req, device_id=110, date="2026-11-01"
            )
            self.assertEqual(miss_resp.status_code, 404)

    @patch("backend.apps.api_public.views.csv_export.InfoService.get_device")
    def test_unknown_device_returns_404(self, get_device):
        get_device.return_value = None
        request = self.factory.get("/kwz/csv/device/9999/")
        force_authenticate(request, user=self.user)
        response = StationCSVListAPIView.as_view()(request, device_id=9999)
        self.assertEqual(response.status_code, 404)

    def test_url_resolution_for_device_id_and_slug_routes(self):
        self.assertIs(
            resolve("/kwz/csv/device/110/").func.view_class, StationCSVListAPIView
        )
        self.assertIs(
            resolve("/kwz/csv/device/110/2026-12-08/").func.view_class,
            StationCSVDownloadAPIView,
        )
        self.assertIs(
            resolve("/kwz/csv/تهران-تهران-هواشناسی/").func.view_class,
            StationCSVListAPIView,
        )
        self.assertIs(
            resolve("/kwz/csv/تهران-تهران-هواشناسی/2026-12-08/").func.view_class,
            StationCSVDownloadAPIView,
        )

    def test_celery_beat_schedule_contains_hourly_and_retention_tasks(self):
        schedule = settings.CELERY_BEAT_SCHEDULE
        self.assertIn("export-recent-ospm-to-csv-hourly", schedule)
        self.assertEqual(
            schedule["export-recent-ospm-to-csv-hourly"]["task"],
            "backend.apps.device.tasks.export_recent_ospm_to_csv",
        )
        self.assertIn("enforce-csv-retention-daily", schedule)
        self.assertEqual(
            schedule["enforce-csv-retention-daily"]["task"],
            "backend.apps.device.tasks.enforce_csv_retention_all",
        )
