from django.urls import reverse
from rest_framework import serializers

from backend.apps.export.csv_exporter import InvalidCSVDateError, parse_iso_date


class CSVExportListQuerySerializer(serializers.Serializer):
    start_date = serializers.CharField(required=False, allow_blank=False)
    end_date = serializers.CharField(required=False, allow_blank=False)
    ordering = serializers.ChoiceField(
        choices=("asc", "desc"), required=False, default="desc"
    )

    def validate_start_date(self, value):
        try:
            return parse_iso_date(value)
        except InvalidCSVDateError as exc:
            raise serializers.ValidationError(str(exc))

    def validate_end_date(self, value):
        try:
            return parse_iso_date(value)
        except InvalidCSVDateError as exc:
            raise serializers.ValidationError(str(exc))

    def validate(self, attrs):
        start = attrs.get("start_date")
        end = attrs.get("end_date")
        if start and end and end < start:
            raise serializers.ValidationError(
                {"end_date": "end_date must be greater than or equal to start_date."}
            )
        return attrs


class CSVExportFileSerializer(serializers.Serializer):
    date = serializers.DateField(format="%Y-%m-%d")
    filename = serializers.CharField()
    size_bytes = serializers.IntegerField()
    modified_at = serializers.DateTimeField()
    download_url = serializers.SerializerMethodField()

    def get_download_url(self, obj):
        request = self.context.get("request")
        lookup_mode = self.context.get("lookup_mode", "slug")
        date_str = obj.date.isoformat()

        if lookup_mode == "device_id":
            path = reverse(
                "csv-download-by-device",
                kwargs={"device_id": obj.device_id, "date": date_str},
            )
        else:
            slug = self.context.get("slug")
            path = reverse(
                "csv-download-by-slug",
                kwargs={"slug": slug, "date": date_str},
            )

        return request.build_absolute_uri(path) if request is not None else path
