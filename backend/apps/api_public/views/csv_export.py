import json
from functools import cached_property

from django.http import FileResponse
from rest_framework import status
from rest_framework.exceptions import NotFound, ValidationError
from rest_framework.permissions import IsAuthenticated
from rest_framework.renderers import BaseRenderer, JSONRenderer
from rest_framework.response import Response
from rest_framework.views import APIView

from backend.apps.device.permissions import DeviceExists
from backend.apps.device.services import InfoService
from backend.apps.export.csv_exporter import (
    InvalidCSVDateError,
    OSPMCSVExporter,
    parse_iso_date,
)

from ..serializers.csv_export import (
    CSVExportFileSerializer,
    CSVExportListQuerySerializer,
)


class CSVPassthroughRenderer(BaseRenderer):
    """
    Allows clients sending ``Accept: text/csv`` to pass DRF content negotiation
    before the view returns a streaming ``FileResponse``. Error dicts still serialize
    cleanly if negotiated under ``text/csv``.
    """

    media_type = "text/csv"
    format = "csv"
    charset = "utf-8"

    def render(self, data, accepted_media_type=None, renderer_context=None):
        if data is None:
            return b""
        if isinstance(data, (bytes, bytearray)):
            return bytes(data)
        if isinstance(data, str):
            return data.encode(self.charset)
        return json.dumps(data, ensure_ascii=False).encode(self.charset)


class BaseStationCSVAPIView(APIView):
    permission_classes = [IsAuthenticated, DeviceExists]

    @cached_property
    def device_info(self):
        if "device_id" in self.kwargs:
            return InfoService.get_device(self.kwargs["device_id"])
        return InfoService.get_device_by_slug(self.kwargs["slug"])

    @property
    def _lookup_mode(self) -> str:
        return "device_id" if "device_id" in self.kwargs else "slug"


class StationCSVListAPIView(BaseStationCSVAPIView):
    """
    List available daily CSV export files for a station.
    Supports optional ``start_date`` (YYYY-MM-DD), ``end_date`` (YYYY-MM-DD),
    and ``ordering`` (``desc`` default or ``asc``).
    """

    def get(self, request, *args, **kwargs):
        query_serializer = CSVExportListQuerySerializer(data=request.query_params)
        query_serializer.is_valid(raise_exception=True)
        params = query_serializer.validated_data

        exporter = OSPMCSVExporter()
        files = exporter.list_station_files(
            self.device_info.device_id,
            start_date=params.get("start_date"),
            end_date=params.get("end_date"),
            descending=params.get("ordering", "desc") == "desc",
        )

        serialized = CSVExportFileSerializer(
            files,
            many=True,
            context={
                "request": request,
                "lookup_mode": self._lookup_mode,
                "slug": self.device_info.slug,
            },
        ).data

        return Response(
            {
                "device_id": self.device_info.device_id,
                "slug": self.device_info.slug,
                "station_name": self.device_info.station_name,
                "retention_limit": exporter.retention_files,
                "count": len(serialized),
                "files": serialized,
            },
            status=status.HTTP_200_OK,
        )


class StationCSVDownloadAPIView(BaseStationCSVAPIView):
    """
    Stream a single daily CSV export file (``YYYY-MM-DD_<device_id>.csv``) for a station.
    """

    renderer_classes = (JSONRenderer, CSVPassthroughRenderer)

    def get(self, request, *args, **kwargs):
        raw_date = kwargs.get("date", "")
        try:
            target_date = parse_iso_date(raw_date)
        except InvalidCSVDateError as exc:
            raise ValidationError({"date": str(exc)})

        exporter = OSPMCSVExporter()
        file_info = exporter.get_station_file_info(
            self.device_info.device_id, target_date
        )
        if file_info is None:
            raise NotFound("CSV export file not found for this station and date.")

        try:
            file_handle = open(file_info.path, "rb")
        except FileNotFoundError:
            raise NotFound("CSV export file not found for this station and date.")

        response = FileResponse(
            file_handle,
            as_attachment=True,
            filename=file_info.filename,
            content_type="text/csv; charset=utf-8",
        )
        response["Cache-Control"] = "private, no-cache"
        response["X-Content-Type-Options"] = "nosniff"
        return response
