from django.utils.dateparse import parse_datetime
from django.utils import timezone
from django.core.cache import cache
from django.db import OperationalError
from datetime import timedelta, datetime
from celery import shared_task
from django.core.serializers.json import DjangoJSONEncoder
from django.db import transaction
import json
import logging


from .services import HistoryDataService, CAGG_MIN_AGE
from backend.apps.export.csv_exporter import (
    CSVExportLockBusy,
    OSPMCSVExporter,
    _release_cache_lock,
)
from backend.apps.mytimescale.cagg_refresh import (
    ContinuousAggregateRefreshBusy,
    refresh_ospm_aggregates_for_deletion,
)
import uuid

logger = logging.getLogger(__name__)

CSV_HOURLY_RUN_LOCK_KEY = "ospm_csv_export:hourly_run_lock"
CSV_HOURLY_RUN_LOCK_TTL_SECONDS = 50 * 60  # 50 minutes guard against overlapping hourly runs

MAX_RETRIES = 3
HOURLY_RETRY_DELAY = 30 * 60  # 5 minutes (adjust to your CAGG refresh policy)
DAILY_RETRY_DELAY = 60 * 60  # 1 hour: daily CAGGs are built on the hourly CAGG


@shared_task(
    bind=True,
    max_retries=3,
    default_retry_delay=5,
    acks_late=True,
    reject_on_worker_lost=True,
)
def history_data_store(self, payload):
    payload = {
        **payload,
        "created_datetime": parse_datetime(payload["created_datetime"]),
    }
    try:
        HistoryDataService.store_reading(payload)
    except OperationalError as exc:
        raise self.retry(exc=exc)


@shared_task(
    bind=True,
    max_retries=5,
    default_retry_delay=60,
    acks_late=True,
    reject_on_worker_lost=True,
)
def refresh_ospm_continuous_aggregates(self, start_iso, end_iso):
    start = parse_datetime(start_iso)
    end = parse_datetime(end_iso)
    try:
        refresh_ospm_aggregates_for_deletion(start, end)
    except ContinuousAggregateRefreshBusy as exc:
        logger.warning("OSPM aggregate refresh busy, retrying: %s", exc)
        raise self.retry(exc=exc)
    except OperationalError as exc:
        logger.exception("OSPM aggregate refresh failed")
        raise self.retry(exc=exc)


@shared_task(
    bind=True,
    max_retries=3,
    default_retry_delay=30,
    acks_late=True,
    reject_on_worker_lost=True,
)
def flush_pending_ospm_cagg_refresh(self, device_id, expected_version):
    """
    Fallback task: If a multi-batch upload is interrupted before batch_id == total_batch
    arrives, this runs after 5 minutes of inactivity for `device_id`.
    If `version` matches `expected_version` (meaning no newer batch arrived in the meantime),
    it flushes the accumulated [min_ts, max_ts] window and triggers CAGG refresh.
    """
    win_key = HistoryDataService._cagg_window_key(device_id)
    state = cache.get(win_key)
    if not state:
        return

    if state.get("version") != expected_version:
        # A newer batch arrived after this timer was scheduled; the newer timer or final batch will handle it.
        return

    cache.delete(win_key)
    min_ts = state.get("min_ts")
    max_ts = state.get("max_ts")
    if not min_ts or not max_ts:
        return

    min_dt = parse_datetime(min_ts)
    now = timezone.localtime(timezone.now())
    if min_dt is not None and (now - min_dt) >= CAGG_MIN_AGE:
        logger.info(
            "Fallback CAGG refresh triggered for interrupted backfill on device %s (%s -> %s)",
            device_id,
            min_ts,
            max_ts,
        )
        refresh_ospm_continuous_aggregates.delay(min_ts, max_ts)


@shared_task(
    bind=True,
    max_retries=5,
    default_retry_delay=30,
    acks_late=True,
    reject_on_worker_lost=True,
    time_limit=600,
)
def export_recent_ospm_to_csv(
    self, lookback_hours=None, overlap_minutes=None, device_id=None
):
    """
    Periodic task (Situation 1): exports raw 3-minute OSPM rows from the past
    ``lookback_hours`` (+ ``overlap_minutes``) into per-station daily CSV files
    using ON CONFLICT DO NOTHING semantics and enforces count-based retention.
    """
    exporter = OSPMCSVExporter()
    device_ids = [int(device_id)] if device_id is not None else None

    lock_token = None
    if device_ids is None:
        token = uuid.uuid4().hex
        try:
            if not cache.add(
                CSV_HOURLY_RUN_LOCK_KEY, token, CSV_HOURLY_RUN_LOCK_TTL_SECONDS
            ):
                logger.info(
                    "Skipping hourly CSV export because another full-fleet run is already active."
                )
                return {"skipped": "already_running"}
            lock_token = token
        except Exception:
            logger.warning(
                "Cache unavailable for hourly CSV singleton lock; continuing with per-file locks."
            )

    try:
        summary = exporter.export_recent_window(
            lookback_hours=lookback_hours,
            overlap_minutes=overlap_minutes,
            device_ids=device_ids,
            apply_retention=True,
        )
        result = summary.to_dict()
        logger.info("Hourly OSPM CSV export completed: %s", result)
        return result
    except CSVExportLockBusy as exc:
        logger.warning("Hourly OSPM CSV export lock busy, retrying: %s", exc)
        raise self.retry(exc=exc, countdown=min(15 * (self.request.retries + 1), 120))
    except OperationalError as exc:
        logger.exception("Hourly OSPM CSV export DB error, retrying")
        raise self.retry(exc=exc, countdown=min(30 * (self.request.retries + 1), 300))
    finally:
        if lock_token is not None:
            _release_cache_lock(CSV_HOURLY_RUN_LOCK_KEY, lock_token)


@shared_task(
    bind=True,
    max_retries=5,
    default_retry_delay=30,
    acks_late=True,
    reject_on_worker_lost=True,
    time_limit=600,
)
def export_station_dates_to_csv(
    self, device_id, date_strs, rebuild=False, apply_retention=True
):
    """
    Historical/batch task (Situation 2): exports or merges daily CSV files for
    ``device_id`` across the given YYYY-MM-DD dates (triggered by ``/aqs/OSPM/batch/``
    or manual backfill) and enforces per-station count-based retention.
    """
    if not date_strs:
        return {"device_id": int(device_id), "skipped": "no_dates"}

    exporter = OSPMCSVExporter()
    try:
        summary = exporter.export_station_dates(
            device_id=int(device_id),
            dates=date_strs,
            rebuild=bool(rebuild),
            apply_retention=bool(apply_retention),
        )
        result = summary.to_dict()
        logger.info(
            "Historical OSPM CSV export completed for device=%s (%d dates): %s",
            device_id,
            len(date_strs),
            result,
        )
        return result
    except CSVExportLockBusy as exc:
        logger.warning(
            "Historical CSV export lock busy for device=%s, retrying: %s",
            device_id,
            exc,
        )
        raise self.retry(exc=exc, countdown=min(15 * (self.request.retries + 1), 120))
    except OperationalError as exc:
        logger.exception(
            "Historical CSV export DB error for device=%s, retrying", device_id
        )
        raise self.retry(exc=exc, countdown=min(30 * (self.request.retries + 1), 300))


@shared_task(
    bind=True,
    max_retries=3,
    default_retry_delay=30,
    acks_late=True,
    reject_on_worker_lost=True,
)
def flush_pending_ospm_csv_export(self, device_id, expected_version):
    """
    Fallback task: if a multi-batch ``/aqs/OSPM/batch/`` upload is interrupted
    before ``batch_id == total_batch`` arrives, flush all accumulated dates
    after the inactivity countdown and trigger historical CSV export.
    """
    dates = HistoryDataService.pop_pending_csv_dates(
        device_id=int(device_id), expected_version=expected_version
    )
    if not dates:
        return

    logger.info(
        "Fallback CSV export triggered for interrupted batch upload on device=%s (%d dates)",
        device_id,
        len(dates),
    )
    export_station_dates_to_csv.delay(int(device_id), dates)


@shared_task(
    bind=True,
    max_retries=3,
    default_retry_delay=60,
    acks_late=True,
    reject_on_worker_lost=True,
    time_limit=300,
)
def enforce_csv_retention_all(self, max_files=None):
    """Daily safety-net sweep enforcing per-station file count retention and stale tmp cleanup."""
    exporter = OSPMCSVExporter()
    try:
        result = exporter.enforce_retention_all(max_files=max_files)
        logger.info("Daily CSV retention sweep completed: %s", result)
        return result
    except CSVExportLockBusy as exc:
        logger.warning("CSV retention sweep lock busy, retrying: %s", exc)
        raise self.retry(exc=exc)


# def _sync_latest(source_model, granularity, time_add=0) -> int:
#     """
#     Copy the newest row per device from `source_model` into LatestData.
#     Returns the number of LatestData rows created or updated.
#     """
#     now = datetime.now()
#     latest_rows = (
#         source_model.objects.filter(created_datetime__gte=now - timedelta(days=2))
#         .order_by("device_id", "-created_datetime")
#         .distinct("device_id")  # PostgreSQL DISTINCT ON
#         .values()
#     )

#     existing = {
#         ld.deviceinfo_id: ld
#         for ld in LatestData.objects.filter(
#             granularity=granularity, status=DataStatus.PRODUCTION
#         )
#     }

#     to_create, to_update = [], []
#     for row in latest_rows:
#         device_id = row["device_id"]
#         created_dt = row["created_datetime"] + timedelta(hours=time_add)
#         # make the row JSON-safe (datetimes, Decimals, ...)
#         data = json.loads(json.dumps(row, cls=DjangoJSONEncoder))
#         data.pop("created_datetime")
#         current = existing.get(device_id)
#         if current is None:
#             to_create.append(
#                 LatestData(
#                     deviceinfo_id=device_id,
#                     status=DataStatus.PRODUCTION,
#                     granularity=granularity,
#                     created_datetime=created_dt,
#                     data=data,
#                 )
#             )
#         elif current.created_datetime != created_dt or current.data != data:
#             current.created_datetime = created_dt
#             current.data = data
#             to_update.append(current)

#     with transaction.atomic():
#         if to_create:
#             LatestData.objects.bulk_create(to_create)
#         if to_update:
#             LatestData.objects.bulk_update(to_update, ["created_datetime", "data"])

#     return len(to_create) + len(to_update)


# def _run(task, source_model, granularity, retry_delay, time_add):
#     changed = _sync_latest(source_model, granularity, time_add)
#     if changed:
#         logger.info("LatestData[%s]: %s rows created/updated", granularity, changed)
#         return changed

#     if task.request.retries >= MAX_RETRIES:
#         logger.error(
#             "LatestData[%s]: nothing new after %s retries, giving up",
#             granularity,
#             MAX_RETRIES,
#         )
#         return 0

#     logger.warning(
#         "LatestData[%s]: nothing new, retry %s/%s in %ss",
#         granularity,
#         task.request.retries + 1,
#         MAX_RETRIES,
#         retry_delay,
#     )
#     raise task.retry(countdown=retry_delay, max_retries=MAX_RETRIES)


# @shared_task(bind=True)
# def sync_latest_hourly(self):
#     return _run(self, OSPMHourly, Granularity.HOURLY, HOURLY_RETRY_DELAY, time_add=1)


# @shared_task(bind=True)
# def sync_latest_daily(self):
#     return _run(self, OSPMDaily, Granularity.DAILY, DAILY_RETRY_DELAY, time_add=25)


# @shared_task(bind=True)
# def sync_latest_daily_temperature(self):
#     return _run(
#         self,
#         OSPMDailyTemperature,
#         Granularity.DAILY_TEMPERATURE,
#         DAILY_RETRY_DELAY,
#         time_add=25,
#     )
