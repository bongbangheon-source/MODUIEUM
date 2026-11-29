import codecs
import csv
from io import StringIO
import unittest

from scripts.build_sinchon_phase9_csv import (
    COLUMNS, compare_phase8, inspect_dataset, normalize_records, parse_csv,
)


def sample(*sample_rows, encoding="utf-8"):
    stream = StringIO(newline="")
    writer = csv.writer(stream)
    writer.writerow(COLUMNS)
    writer.writerows(sample_rows)
    return stream.getvalue().encode(encoding)


def row(serial="100", facility="f-10", label="테스트 대학", lat="37.551", lon="126.943"):
    return ["20080112", serial, lat, lon, label, "", "대학교", "서울특별시 마포구 백범로 35",
            "Y", "영업", "017", facility]


class Phase9CsvTest(unittest.TestCase):
    def test_strict_encodings_and_bad_width(self):
        columns, rows, encoding, accepted = parse_csv(sample(row(), encoding="cp949"))
        self.assertEqual(columns, list(COLUMNS))
        self.assertEqual(rows[0]["시설명"], "테스트 대학")
        self.assertEqual(encoding, "cp949")
        self.assertIn("euc-kr", accepted)
        self.assertEqual(parse_csv(codecs.BOM_UTF8 + sample(row()))[2], "utf-8-sig")
        with self.assertRaisesRegex(ValueError, "row width"):
            parse_csv(sample(row()[:-1]))

    def test_sentinel_and_facility_id_collision_do_not_create_proof(self):
        columns, rows, *_ = parse_csv(sample(row(), row("102", label="다른 건물"), row("103", "unmapped", lat="0", lon="0")))
        quality = inspect_dataset(columns, rows)
        records = normalize_records(rows, [126.9, 37.5, 127, 37.6], "2026-11-30")
        self.assertEqual(len(records), 2)
        self.assertEqual(quality["coordinates"]["zeroZeroPlaceholders"], 1)
        self.assertEqual(quality["duplicates"]["facilityIdConflictGroups"], 1)
        self.assertTrue(all(record["accessibilityAssessment"] == "unknown" for record in records))
        self.assertTrue(all(record["attributes"]["elevatorOperation"] is None for record in records))
        self.assertTrue(all(len(record["identifiers"]) == 1 for record in records))

    def test_same_listing_serial_does_not_merge_conflicting_or_unrelated_source(self):
        _, rows, *_ = parse_csv(sample(row()))
        old = {"id":"oa23030-100", "sourceId":"seoul-OA-23030", "placeName":"테스트 대학",
               "value":{"name":"테스트 대학","address":"서울특별시 마포구 백범로 35","type":"대학교"},
               "coordinate":[126.943,37.551], "lastUpdatedAt":"2026-11-29"}
        same = compare_phase8(rows, [old])[0]
        self.assertEqual(same["status"], "confirmed_repeat_same_listing_record")
        self.assertFalse(same["admittedAsConnector"])
        changed = compare_phase8(rows, [{**old, "coordinate":[126.940,37.549]}])[0]
        self.assertEqual(changed["status"], "conflicting_record")
        other = compare_phase8(rows, [{**old, "sourceId":"other-dataset"}])[0]
        self.assertEqual(other["status"], "likely_match_not_merged")


if __name__ == "__main__":
    unittest.main()
