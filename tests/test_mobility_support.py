import unittest

from scripts.build_mobility_support import normalize


class MobilitySupportNormalizationTest(unittest.TestCase):
    def test_preserves_dates_and_unknowns_and_rejects_bad_contact_fields(self):
        row = {
            "TFCWKER_MVMN_CNTER_NM": "센터",
            "RDNMADR": "서울특별시 서대문구 주소",
            "LATITUDE": "126.94",
            "LONGITUDE": "37.56",
            "RCEPT_PHONE_NUMBER": "문의바람",
            "RCEPT_ITNADR": "javascript:alert(1)",
            "REFERENCE_DATE": "2026-11-30",
            "SLOPE_VHCLE_CO": "0",
            "WEEKDAY_RCEPT_OPEN_HHMM": "09:00",
            "WKEND_OPER_OPEN_HHMM": "07:00",
        }
        centers, audit = normalize([row, row.copy()])
        self.assertEqual(len(centers), 1)
        self.assertEqual(audit["duplicates"], 1)
        self.assertEqual(audit["invalidReservationPhone"], 2)
        self.assertEqual(audit["invalidReservationUrl"], 2)
        center = centers[0]
        self.assertIsNone(center["position"])
        self.assertIsNone(center["website"])
        self.assertEqual(center["phones"], [])
        self.assertEqual(center["slope"], 0)
        self.assertIsNone(center["lift"])
        self.assertEqual(center["reservationWeekday"], ["09:00", None])
        self.assertEqual(center["operationWeekend"], ["07:00", None])
        self.assertEqual(center["date"], "2026-11-30")
