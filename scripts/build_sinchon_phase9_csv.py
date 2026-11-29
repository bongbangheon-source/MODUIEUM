"""Audit a downloaded OA-23030 listing and export its Sinchon facility points."""

import argparse
from collections import Counter, defaultdict
import csv
from datetime import date, datetime, timedelta, timezone
import hashlib
from io import StringIO
import json
from math import asin, cos, isfinite, radians, sin, sqrt
from pathlib import Path
import unicodedata


ROOT = Path(__file__).resolve().parents[1]
DATA = ROOT / "data" / "phase1" / "sinchon-expansion"
SOURCE_ID = "seoul-OA-23030"
SOURCE_URL = "https://data.seoul.go.kr/dataList/OA-23030/S/1/datasetView.do"
UPSTREAM_URL = "https://www.data.go.kr/data/15092317/openapi.do"
CATALOG_DATE = "2026-11-29"
LICENSE = "이용허락범위 제한 없음"
COLUMNS = (
    "설립일자", "순번", "시설위도", "시설경도", "시설명", "시설대표자성명", "시설유형", "시설기본주소",
    "영업상태구분코드", "영업상태구분명", "복지로관리시설구분코드", "시설ID",
)
COLUMN_TYPES = dict(zip(COLUMNS, (
    "date YYYYMMDD", "management serial (string identifier)", "decimal latitude degrees",
    "decimal longitude degrees", "text", "text (excluded from output)", "text category",
    "address text", "code (string)", "text label", "code (string, leading zero retained)", "facility ID (string)",
)))
UNKNOWN_ACCESS_ATTRIBUTES = (
    "wheelchairAccess", "entrancePosition", "entranceNumber", "entranceWidth", "clearWidth",
    "rampInstalled", "stairs", "stepHeight", "slope", "elevatorInstalled", "elevatorLayers",
    "elevatorOperation", "openingHours", "pedestrianRestriction", "otherAccessibilityFacilities",
    "surveyDate", "recordUpdatedAt",
)
SOURCES = [{
    "sourceId": SOURCE_ID, "datasetName": "서울시 장애인편의시설 목록정보(한국사회보장정보원)",
    "provider": "한국사회보장정보원", "portal": "서울 열린데이터광장",
    "sourceUrl": SOURCE_URL, "upstreamUrl": UPSTREAM_URL, "license": LICENSE,
    "portalPublishedDate": "2026-07-03", "portalDataUpdatedAt": CATALOG_DATE,
    "portalMetadataUpdatedAt": "2026-11-23", "portalDeclaredUpdateFrequency": "daily",
    "observedAt": None, "recordUpdatedAt": None,
    "sourceScope": "facility listing",
}]


def parse_csv(raw):
    decoded = {}
    for label, codec in [
        ("utf-8-sig" if raw.startswith(b"\xef\xbb\xbf") else "utf-8", "utf-8-sig"),
        ("cp949", "cp949"), ("euc-kr", "euc-kr"),
    ]:
        try:
            decoded[label] = raw.decode(codec)
        except UnicodeDecodeError:
            continue
    if not decoded:
        raise ValueError("CSV did not decode as UTF-8, CP949, or EUC-KR")
    encoding = next(iter(decoded))
    reader = csv.reader(StringIO(decoded[encoding], newline=""), strict=True)
    try:
        fields = next(reader)
    except StopIteration:
        raise ValueError("CSV header is missing") from None
    if len(set(fields)) != len(fields) or any(field not in fields for field in COLUMNS):
        raise ValueError("CSV header does not identify the expected OA-23030 listing")
    rows = []
    for values in reader:
        if not values:
            continue
        if len(values) != len(fields):
            raise ValueError(f"CSV row width does not match header at line {reader.line_num}")
        rows.append(dict(zip(fields, (value.strip() for value in values), strict=True)))
    if not rows:
        raise ValueError("CSV has no facility rows")
    return fields, rows, encoding, list(decoded)


def parse_date(value):
    if len(value) != 8 or not value.isascii() or not value.isdigit():
        return None
    try:
        return date(int(value[:4]), int(value[4:6]), int(value[6:8])).isoformat()
    except ValueError:
        return None


def parse_position(row):
    raw = [row["시설경도"], row["시설위도"]]
    if not all(raw):
        return "missing", None
    try:
        lon, lat = map(float, raw)
    except ValueError:
        return "invalid", None
    if not isfinite(lon) or not isfinite(lat) or abs(lon) > 180 or abs(lat) > 90:
        return "invalid", None
    if lon == lat == 0:
        return "zero_zero", None
    return "usable", [lon, lat]


def name_key(value):
    return " ".join(unicodedata.normalize("NFKC", value or "").casefold().split())


def key_groups(rows, column):
    groups = defaultdict(list)
    for row in rows:
        if row[column]:
            groups[row[column]].append(row)
    return groups


def identity_signature(row):
    return name_key(row["시설명"]), name_key(row["시설기본주소"]), parse_position(row)[1], name_key(row["시설유형"])


def identity_conflict(group):
    return any(identity_signature(row) != identity_signature(group[0]) for row in group[1:])


def location_identity_conflict(group):
    return any(identity_signature(row)[:3] != identity_signature(group[0])[:3] for row in group[1:])


def inspect_dataset(columns, rows):
    count = len(rows)
    missing = {field: sum(not row[field] for row in rows) for field in columns}
    positions = [parse_position(row) for row in rows]
    parsed_positions = [coords for status, coords in positions if status == "usable"]
    coordinate_states = Counter(status for status, _ in positions)
    duplicate_facilities = [group for group in key_groups(rows, "시설ID").values() if len(group) > 1]
    serials = key_groups(rows, "순번")
    date_values = [parsed for row in rows if (parsed := parse_date(row["설립일자"])) is not None]
    return {
        "rows": count, "columns": len(columns),
        "fieldQuality": [{"name": field, "valueType": COLUMN_TYPES.get(field, "unmapped text"),
                          "missingRows": missing[field], "missingRatio": missing[field] / count} for field in columns],
        "unmappedColumns": [field for field in columns if field not in COLUMNS],
        "coordinates": {
            "sourceAxisLabels": ["시설위도", "시설경도"],
            "datumDeclared": None,
            "handling": "Read numeric longitude and latitude as decimal degrees in [lon,lat] order; no reprojection or geocoding.",
            "usablePairs": coordinate_states["usable"], "zeroZeroPlaceholders": coordinate_states["zero_zero"],
            "missingPairs": coordinate_states["missing"], "invalidPairs": coordinate_states["invalid"],
            "usableExtent": [
                min(p[0] for p in parsed_positions), min(p[1] for p in parsed_positions),
                max(p[0] for p in parsed_positions), max(p[1] for p in parsed_positions),
            ] if parsed_positions else None,
        },
        "duplicates": {
            "exactRowExcess": count - len({tuple(row.get(field) for field in columns) for row in rows}),
            "managementSerialGroups": sum(len(group) > 1 for group in serials.values()),
            "uniqueNonemptyManagementSerials": len(serials),
            "repeatedFacilityIdGroups": len(duplicate_facilities),
            "repeatedFacilityIdRows": sum(len(group) for group in duplicate_facilities),
            "repeatedFacilityIdExcessRows": sum(len(group) - 1 for group in duplicate_facilities),
            "facilityIdConflictGroups": sum(identity_conflict(group) for group in duplicate_facilities),
            "facilityIdNameAddressPositionConflictGroups": sum(location_identity_conflict(group) for group in duplicate_facilities),
            "conflictFields": ["facility name", "address", "position", "facility type"],
            "treatment": "Store unique management serials and original facility IDs; repeated facility IDs do not serve as cross-source identity keys.",
        },
        "registration": {"businessStatusCounts": dict(Counter(row["영업상태구분코드"] for row in rows)),
                         "dateFieldMeaning": "establishment date, not a survey, publication, or opening-hours date",
                         "validEstablishmentDateRows": len(date_values),
                         "invalidNonemptyEstablishmentDateRows": count - missing["설립일자"] - len(date_values),
                         "validEstablishmentDateExtent": [min(date_values), max(date_values)] if date_values else None},
        "missingAccessibilityAttributes": list(UNKNOWN_ACCESS_ATTRIBUTES),
        "rowsWithDirectAccessibilityAssessment": 0,
    }


def normalize_records(rows, bounds, collected_at):
    west, south, east, north = bounds
    facilities = key_groups(rows, "시설ID")
    serials = key_groups(rows, "순번")
    records = []
    for row in rows:
        _, position = parse_position(row)
        if position is None or not west <= position[0] <= east or not south <= position[1] <= north:
            continue
        serial, facility = row["순번"], row["시설ID"]
        if not serial or len(serials[serial]) != 1:
            raise ValueError("An in-scope row has no unique official management serial")
        facility_group = facilities.get(facility, [])
        identifiers = [{"namespace": "seoul-oa23030-management-serial", "value": serial}]
        if len(facility_group) == 1:
            identifiers.append({"namespace": "seoul-oa23030-facility-id", "value": facility})
        records.append({
            "id": "oa23030:" + serial, "originalId": serial, "managementSerial": serial, "facilityId": facility or None,
            "identifiers": identifiers, "facilityIdConflict": len(facility_group) > 1 and identity_conflict(facility_group),
            "name": row["시설명"], "address": row["시설기본주소"] or None, "category": row["시설유형"] or None,
            "facilityType": row["시설유형"] or None, "position": position, "positionRole": "representative",
            "source": "seoul_csv", "sourceId": SOURCE_ID, "sourceUrl": SOURCE_URL,
            "datasetName": SOURCES[0]["datasetName"], "license": LICENSE, "collectedAt": collected_at,
            "observedAt": None, "dataUpdatedAt": CATALOG_DATE, "dataUpdatedAtScope": "portal catalogue date, not source-row date",
            "facilityRecord": {
                "establishedOn": parse_date(row["설립일자"]), "establishedOnRaw": row["설립일자"] or None,
                "businessStatusCode": row["영업상태구분코드"] or None, "businessStatusLabel": row["영업상태구분명"] or None,
                "welfareFacilityClassCode": row["복지로관리시설구분코드"] or None,
            },
            "entranceId": None, "evidenceStatus": "authoritative_record", "accessibilityAssessment": "unknown",
            "attributes": dict.fromkeys(UNKNOWN_ACCESS_ATTRIBUTES), "admittedAsConnector": False,
        })
    return sorted(records, key=lambda record: record["managementSerial"])


def distance_m(a, b):
    lat_a, lat_b = radians(a[1]), radians(b[1])
    h = sin((lat_b - lat_a) / 2) ** 2 + cos(lat_a) * cos(lat_b) * sin(radians(b[0] - a[0]) / 2) ** 2
    return 12742017.6 * asin(min(1.0, sqrt(h)))


def compare_phase8(rows, observations):
    by_serial = key_groups(rows, "순번")
    by_name = defaultdict(list)
    for row in rows:
        by_name[name_key(row["시설명"])].append(row)
    compared = []
    for observation in observations:
        value = observation.get("value")
        details = value if isinstance(value, dict) else {}
        phase8_id = observation["id"]
        same_source = observation.get("sourceId") == SOURCE_ID
        serial = phase8_id.removeprefix("oa23030-") if same_source and phase8_id.startswith("oa23030-") else None
        previous_name = name_key(details.get("name") or observation.get("placeName"))
        previous_address = name_key(details.get("address"))
        previous_type = name_key(details.get("type"))
        previous_pos = observation.get("coordinate")
        direct = by_serial.get(serial, [])
        matches = []
        for row in direct or by_name.get(previous_name, []):
            _, current_pos = parse_position(row)
            separation = distance_m(previous_pos, current_pos) if previous_pos and current_pos else None
            name_equal = previous_name == name_key(row["시설명"])
            address_equal = previous_address == name_key(row["시설기본주소"]) if previous_address else None
            type_equal = previous_type == name_key(row["시설유형"]) if previous_type else None
            if not direct and not (name_equal and separation is not None and separation <= 30 and
                                   address_equal is not False and type_equal is not False):
                continue
            matches.append({
                "currentManagementSerial": row["순번"], "currentFacilityId": row["시설ID"],
                "sameDataset": same_source, "sameOfficialManagementSerial": bool(direct),
                "nameEqual": name_equal, "addressEqual": address_equal, "facilityTypeEqual": type_equal,
                "coordinateDistanceMeters": round(separation, 3) if separation is not None else None,
                "currentPosition": current_pos,
            })
        if direct:
            equal = len(matches) == 1 and matches[0]["nameEqual"] and matches[0]["addressEqual"] is not False and \
                matches[0]["facilityTypeEqual"] is not False and matches[0]["coordinateDistanceMeters"] in (None, 0)
            status = "confirmed_repeat_same_listing_record" if equal else "conflicting_record"
        else:
            status = "likely_match_not_merged" if matches else "unmatched"
        compared.append({
            "phase8ObservationId": phase8_id, "phase8SourceId": observation.get("sourceId"),
            "phase8Scope": observation.get("facilityScope"), "phase8RecordUpdatedAt": observation.get("lastUpdatedAt"),
            "phase8ObservedAt": observation.get("observedAt"), "csvObservedAt": None,
            "currentPortalDataUpdatedAt": CATALOG_DATE, "status": status, "matches": matches,
            "autoMerged": False, "admittedAsConnector": False,
        })
    return compared


def bbox_from_phase8():
    node_path = DATA / "phase5_5" / "pedestrian_nodes.geojson"
    nodes = json.loads(node_path.read_text(encoding="utf-8"))["features"]
    points = [node["geometry"]["coordinates"] for node in nodes]
    a, b = zip(*points, strict=True)
    return [min(a), min(b), max(a), max(b)]


def audit_targets(rows):
    names = ("이대역", "신촌역", "서강대학교")
    audits = []
    for name in names:
        matched = [r for r in rows if name in r["시설명"]]
        audits.append({
            "searchText": name, "listingNameMatches": len(matched),
            "facilityRecords": [{"managementSerial": r["순번"], "name": r["시설명"], "category": r["시설유형"],
                                 "position": parse_position(r)[1]} for r in matched],
            "entranceConnectorRecords": 0,
        })
    return audits


def write_json(destination, name, content):
    with (destination / name).open("w", encoding="utf-8", newline="\n") as file:
        json.dump(content, file, ensure_ascii=False, indent=2, allow_nan=False)
        file.write("\n")


def main():
    ap = argparse.ArgumentParser(description=__doc__)
    ap.add_argument("--csv", type=Path, required=True, help="Exact downloaded OA-23030 listing file")
    ap.add_argument("--collected-at", type=date.fromisoformat,
                    default=datetime.now(timezone(timedelta(hours=9))).date(),
                    help="Collection date in Asia/Seoul (YYYY-MM-DD)")
    args = ap.parse_args()
    raw = args.csv.read_bytes()
    cols, rows, encoding, accepted = parse_csv(raw)
    quality = inspect_dataset(cols, rows)
    bounds = bbox_from_phase8()
    collected = args.collected_at.isoformat()
    records = normalize_records(rows, bounds, collected)
    phase8 = json.loads((DATA / "phase8" / "public_accessibility_data.json").read_text(encoding="utf-8"))
    comparisons = compare_phase8(rows, phase8["observations"])
    summary = {
        "regionalRecords": len(records), "rowsWithDirectAccessibilityAssessment": 0, "admittedConnectors": 0,
        "coordinates": {"bboxWestSouthEastNorth": bounds, "exportAxisOrder": "[longitude, latitude] decimal degrees",
                        "selectionBasis": "envelope of the phase5_5 baseline node graph reused by Phase 8",
                        "outsideEnvelopeExcluded": quality["coordinates"]["usablePairs"] - len(records)},
        "phase8ComparisonCounts": dict(Counter(row["status"] for row in comparisons)),
    }
    destination = DATA / "phase9"
    destination.mkdir(exist_ok=True)
    source_metadata = [{**source, "collectedAt": collected} for source in SOURCES]
    write_json(destination, "phase9_data_source_inventory.json", {
        "schemaVersion": 1, "sources": source_metadata,
        "csvAudit": {"fileName": args.csv.name, "sizeBytes": len(raw), "sha256": hashlib.sha256(raw).hexdigest(),
                     "decoderUsed": encoding, "alsoStrictlyDecodableWith": [item for item in accepted if item != encoding],
                     "sourceRowsCopiedOutsideRegion": False, **quality},
        "summary": summary, "phase8Comparison": comparisons, "targetNameReview": audit_targets(rows),
        "notes": [
            "The Seoul portal description references installation flags, but neither this CSV nor the upstream listing response schema exposes them.",
            "The registry business status is distinct from hours of operation, entry permission, and elevator operation.",
            "Same-listing repeats and geographically near records do not establish an entrance or route connector.",
        ],
    })
    write_json(destination, "phase9_accessibility_evidence.json", {
        "schemaVersion": 1, "sources": source_metadata, "summary": summary, "records": records,
        "fieldMapping": {"evidenceScope": "official facility registry; not building entrances or field access",
                         "sourceDateScope": "catalogue-level update; source row did not supply survey or update timestamp",
                         "publishedFacilityAttributes": ["설립일자", "영업상태구분코드", "영업상태구분명", "복지로관리시설구분코드"],
                         "missingPhysicalAttributes": list(UNKNOWN_ACCESS_ATTRIBUTES)},
    })
    print(json.dumps({"rows": len(rows), "columns": len(cols), "decoder": encoding,
                      "regionalRecords": len(records), "phase8Comparison": summary["phase8ComparisonCounts"],
                      "admittedConnectors": 0}))


if __name__ == "__main__":
    main()
