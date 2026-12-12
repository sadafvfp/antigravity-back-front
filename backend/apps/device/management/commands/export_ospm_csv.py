import json
from django.core.management.base import BaseCommand, CommandError
from django.utils import timezone

from backend.apps.device.models import OSPM
from backend.apps.export.csv_exporter import (
    CSVExportError,
    InvalidCSVDateError,
    OSPMCSVExporter,
    ensure_export_datetime,
    parse_iso_date,
)


def _parse_statuses(raw: str | None) -> tuple[int, ...] | None:
    if raw is None:
        return None
    parts = [p.strip() for p in raw.split(",") if p.strip()]
    if not parts:
        raise CommandError("--statuses must be a comma-separated list of integers (e.g. 0,2).")
    try:
        return tuple(int(p) for p in parts)
    except ValueError as exc:
        raise CommandError(
            "--statuses must be a comma-separated list of integers (e.g. 0,2)."
        ) from exc


class Command(BaseCommand):
    help = (
        "Export TimescaleDB OSPM 3-minute readings into per-station daily CSV files "
        "(hourly lookback, historical date range, explicit dates) and enforce "
        "count-based per-station retention."
    )

    def add_arguments(self, parser):
        parser.add_argument(
            "--hours",
            type=float,
            default=None,
            help=(
                "Past hours to export in incremental lookback mode "
                "(defaults to CSV_EXPORT_LOOKBACK_HOURS)."
            ),
        )
        parser.add_argument(
            "--overlap-minutes",
            type=float,
            default=None,
            help=(
                "Extra overlap minutes added to the lookback window "
                "(defaults to CSV_EXPORT_OVERLAP_MINUTES)."
            ),
        )
        parser.add_argument(
            "--start-date",
            type=str,
            default=None,
            help="Inclusive start date (YYYY-MM-DD, in CSV_EXPORT_TIMEZONE / default Asia/Tehran) for historical export.",
        )
        parser.add_argument(
            "--end-date",
            type=str,
            default=None,
            help=(
                "Inclusive end date (YYYY-MM-DD, in CSV_EXPORT_TIMEZONE / default Asia/Tehran) for historical export "
                "(defaults to today when --start-date is provided)."
            ),
        )
        parser.add_argument(
            "--dates",
            nargs="+",
            default=None,
            help="Explicit Gregorian dates (YYYY-MM-DD ...) to export.",
        )
        parser.add_argument(
            "--device-id",
            dest="device_ids",
            action="append",
            type=int,
            default=None,
            help="Limit export/retention to specific device_id(s); repeatable.",
        )
        parser.add_argument(
            "--rebuild",
            action="store_true",
            help=(
                "Rebuild full daily CSV file(s) from DB instead of ON CONFLICT DO NOTHING merge. "
                "Only valid with --start-date or --dates."
            ),
        )
        parser.add_argument(
            "--prune-only",
            action="store_true",
            help="Only enforce count-based retention and clean up stale temp files.",
        )
        parser.add_argument(
            "--no-retention",
            action="store_true",
            help="Skip retention pruning after exporting.",
        )
        parser.add_argument(
            "--max-files",
            type=int,
            default=None,
            help="Override CSV_EXPORT_RETENTION_FILES count limit per station.",
        )
        parser.add_argument(
            "--statuses",
            type=str,
            default=None,
            help="Comma-separated DataStatus integers to include (default: CSV_EXPORT_STATUSES).",
        )
        parser.add_argument(
            "--output-dir",
            type=str,
            default=None,
            help="Override CSV_EXPORT_ROOT output directory.",
        )
        parser.add_argument(
            "--delimiter",
            type=str,
            default=None,
            help="Override CSV_EXPORT_DELIMITER (',', ';', ':', '\\t', or comma/semicolon/colon/tab).",
        )
        parser.add_argument(
            "--json",
            dest="as_json",
            action="store_true",
            help="Emit machine-readable JSON output.",
        )

    def _emit(self, payload: dict, as_json: bool) -> None:
        if as_json:
            self.stdout.write(json.dumps(payload, ensure_ascii=False))
        else:
            self.stdout.write(self.style.SUCCESS(json.dumps(payload, indent=2)))

    def handle(self, *args, **options):
        prune_only = options["prune_only"]
        start_date_str = options["start_date"]
        end_date_str = options["end_date"]
        explicit_dates = options["dates"]
        hours = options["hours"]
        overlap_minutes = options["overlap_minutes"]
        device_ids = options["device_ids"]
        rebuild = options["rebuild"]
        apply_retention = not options["no_retention"]
        max_files = options["max_files"]
        statuses = _parse_statuses(options["statuses"])
        output_dir = options["output_dir"]
        as_json = options["as_json"]

        # Validate mutually exclusive mode arguments
        selected_modes = sum(
            [
                bool(prune_only),
                bool(start_date_str or end_date_str),
                bool(explicit_dates),
                hours is not None,
            ]
        )
        if selected_modes > 1:
            raise CommandError(
                "Choose only one mode: --prune-only, --hours, --start-date/--end-date, or --dates."
            )

        if end_date_str and not start_date_str:
            raise CommandError("--end-date requires --start-date.")

        if max_files is not None and max_files <= 0:
            raise CommandError("--max-files must be a positive integer.")

        if rebuild and not (start_date_str or explicit_dates):
            raise CommandError(
                "--rebuild is only allowed with --start-date or --dates "
                "(full-day queries) to avoid truncating partial-day files."
            )

        exporter = OSPMCSVExporter(
            export_root=output_dir,
            retention_files=max_files,
            statuses=statuses,
            delimiter=options["delimiter"],
        )

        try:
            # Mode A: Retention sweep only
            if prune_only:
                if device_ids:
                    details = [
                        exporter.enforce_station_retention(dev_id, max_files=max_files)
                        for dev_id in sorted(set(device_ids))
                    ]
                    result = {
                        "mode": "prune_only",
                        "stations_checked": len(details),
                        "files_pruned": sum(len(d["deleted"]) for d in details),
                        "stale_tmp_removed": sum(d["stale_tmp_removed"] for d in details),
                        "details": details,
                    }
                else:
                    result = {"mode": "prune_only", **exporter.enforce_retention_all(max_files=max_files)}
                self._emit(result, as_json)
                return

            # Mode B: Historical date range
            if start_date_str:
                start_day = parse_iso_date(start_date_str)
                end_day = (
                    parse_iso_date(end_date_str)
                    if end_date_str
                    else ensure_export_datetime(timezone.now(), exporter.tz).date()
                )
                summary = exporter.export_date_range(
                    start_day,
                    end_day,
                    device_ids=device_ids,
                    rebuild=rebuild,
                    apply_retention=apply_retention,
                )
                self._emit({"mode": "date_range", **summary.to_dict()}, as_json)
                return

            # Mode C: Explicit dates
            if explicit_dates:
                parsed_dates = sorted({parse_iso_date(d) for d in explicit_dates})
                if device_ids:
                    target_devices = sorted(set(device_ids))
                else:
                    start_dt, end_dt = exporter._day_bounds(
                        parsed_dates[0], parsed_dates[-1]
                    )
                    target_devices = sorted(
                        OSPM.objects.filter(
                            created_datetime__gte=start_dt,
                            created_datetime__lt=end_dt,
                            status__in=exporter.statuses,
                        )
                        .values_list("device_id", flat=True)
                        .distinct()
                    )

                combined = None
                for dev_id in target_devices:
                    sub = exporter.export_station_dates(
                        dev_id,
                        parsed_dates,
                        rebuild=rebuild,
                        apply_retention=apply_retention,
                    )
                    if combined is None:
                        combined = sub
                    else:
                        combined.files_created += sub.files_created
                        combined.files_updated += sub.files_updated
                        combined.files_unchanged += sub.files_unchanged
                        combined.files_removed += sub.files_removed
                        combined.rows_added += sub.rows_added
                        combined.rows_skipped_conflict += sub.rows_skipped_conflict
                        combined.dates_skipped_by_retention += (
                            sub.dates_skipped_by_retention
                        )
                        combined.files_pruned += sub.files_pruned
                        combined.stale_tmp_removed += sub.stale_tmp_removed
                        combined.stations_touched.extend(sub.stations_touched)
                        combined.errors.extend(sub.errors)

                payload = (
                    combined.to_dict()
                    if combined is not None
                    else {
                        "files_created": 0,
                        "files_updated": 0,
                        "files_unchanged": 0,
                        "files_removed": 0,
                        "rows_added": 0,
                        "rows_skipped_conflict": 0,
                        "dates_skipped_by_retention": 0,
                        "files_pruned": 0,
                        "stale_tmp_removed": 0,
                        "stations_touched": [],
                        "errors": [],
                    }
                )
                self._emit({"mode": "dates", **payload}, as_json)
                return

            # Mode D: Periodic / hourly lookback window (default)
            summary = exporter.export_recent_window(
                lookback_hours=hours,
                overlap_minutes=overlap_minutes,
                device_ids=device_ids,
                apply_retention=apply_retention,
            )
            self._emit({"mode": "recent_window", **summary.to_dict()}, as_json)

        except (InvalidCSVDateError, CSVExportError, ValueError) as exc:
            raise CommandError(str(exc)) from exc
