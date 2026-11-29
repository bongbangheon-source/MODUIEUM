"""Refresh the public data.go.kr 15028207 snapshot without credentials."""
import argparse
import hashlib
import json
import re
from datetime import date, datetime
from pathlib import Path
from urllib.parse import urlencode, urlsplit
from urllib.request import urlopen


ROOT = Path(__file__).resolve().parents[1]
OUTPUT = ROOT / "data/phase1/sinchon-expansion/phase9-6/centers.json"
PORTAL = "https://www.data.go.kr"
DATASET = "15028207"
SOURCE = f"{PORTAL}/data/{DATASET}/standard.do"


def portal_json(path, params):
    with urlopen(f"{PORTAL}{path}?{urlencode(params, doseq=True)}", timeout=12) as response:
        return json.load(response)


def download():
    header = portal_json("/download/columList.json", {"pk": DATASET, "ext": "JSON"})
    table = header["tableVO"]
    total = int(header["totalCount"])
    if not 0 < total <= 10000:
        raise ValueError("Unexpected center count")
    rows = portal_json("/download/standard.json", {
        "publicDataPk": DATASET, "totalCount": total, "svcTableNm": table["svcTableNm"],
        "perPage": 10000, "page": 1, "colNmList": table["colNmList"],
    })
    if not isinstance(rows, list) or len(rows) != total:
        raise ValueError("Incomplete center download")
    return rows


def clean(value):
    value = str(value).strip() if value is not None else ""
    return None if value in ("", "해당없음", "해당 없음", "-", "null") else value


def number(value):
    return int(value) if value and value.isascii() and value.isdecimal() and len(value) < 8 else None


def coordinates(row):
    try:
        lat, lon = float(row["LATITUDE"]), float(row["LONGITUDE"])
        return [lon, lat] if 32 <= lat <= 39 and 124 <= lon <= 132 else None
    except (ValueError, TypeError, KeyError):
        return None


def phones(value):
    if not value:
        return []
    result = []
    for raw in re.split(r"\s*[+,;/]\s*", value):
        if not re.fullmatch(r"[\d() -]+", raw, re.ASCII):
            continue
        digits = re.sub(r"\D", "", raw)
        if re.fullmatch(r"(?:0[1-9]\d{7,9}|1[568]\d{6})", digits) and digits not in result:
            result.append(digits)
    return result


def website(value):
    if not value or re.search(r"\s", value):
        return None
    if value.startswith("www."):
        value = "https://" + value
    try:
        parsed = urlsplit(value)
        if (parsed.scheme in ("https", "http") and parsed.hostname
                and "." in parsed.hostname and not parsed.username and not parsed.password
                and "\\" not in value and not re.search(r"[\x00-\x1f\x7f]", value)):
            return value
    except ValueError:
        pass
    return None


def iso_day(value):
    try:
        return date.fromisoformat(value).isoformat() if value else None
    except ValueError:
        return None


def normalize(rows):
    centers = {}
    audit = dict(rawRows=len(rows), missingName=0, duplicates=0, duplicateConflicts=0,
                 missingCoordinates=0, invalidReservationPhone=0, invalidReservationUrl=0)
    for raw in rows:
        if "TFCWKER_MVMN_CNTER_NM" not in raw:
            raise ValueError("Center schema changed")
        row = {key: clean(value) for key, value in raw.items()}
        name = row.get("TFCWKER_MVMN_CNTER_NM")
        if not name:
            audit["missingName"] += 1
            continue
        road, lot = row.get("RDNMADR"), row.get("LNMADR")
        address = road or lot
        key_parts = [name, address or "", row.get("INSTT_CODE") or row.get("INSTITUTION_NM") or ""]
        key = "|".join(re.sub(r"\s+", "", part).casefold() for part in key_parts)
        center = {field: row.get(column) for field, column in {
            "vehicleTypes": "CAR_HOLD_KND", "app": "APP_SVC_NM", "advance": "BEFFAT_RESVE_PD",
            "restrictions": "USE_LMTT", "inside": "INSIDE_OPRAT_AREA", "outside": "OUTSIDE_OPRAT_AREA",
            "eligibility": "USE_TRGET", "fare": "USE_CHARGE", "agency": "INSTITUTION_NM",
            "provider": "INSTT_NM", "providerCode": "INSTT_CODE",
        }.items()}
        center.update(
            id=hashlib.sha256(key.encode()).hexdigest()[:20], name=name, address=address,
            roadAddress=road, lotAddress=lot, position=coordinates(row),
            total=number(row.get("CAR_HOLD_CO")), slope=number(row.get("SLOPE_VHCLE_CO")),
            lift=number(row.get("LIFT_VHCLE_CO")), phones=phones(row.get("RCEPT_PHONE_NUMBER")),
            phoneText=row.get("RCEPT_PHONE_NUMBER"), website=website(row.get("RCEPT_ITNADR")),
            websiteText=row.get("RCEPT_ITNADR"), agencyPhone=row.get("PHONE_NUMBER"),
            reservationWeekday=[row.get("WEEKDAY_RCEPT_OPEN_HHMM"), row.get("WEEKDAY_RCEPT_COLSE_HHMM")],
            reservationWeekend=[row.get("WKEND_RCEPT_OPEN_HHMM"), row.get("WKEND_RCEPT_CLOSE_HHMM")],
            operationWeekday=[row.get("WEEKDAY_OPER_OPEN_HHMM"), row.get("WEEKDAY_OPER_COLSE_HHMM")],
            operationWeekend=[row.get("WKEND_OPER_OPEN_HHMM"), row.get("WKEND_OPER_CLOSE_HHMM")],
            date=iso_day(row.get("REFERENCE_DATE")),
        )
        audit["missingCoordinates"] += center["position"] is None
        audit["invalidReservationPhone"] += bool(center["phoneText"] and not center["phones"])
        audit["invalidReservationUrl"] += bool(center["websiteText"] and not center["website"])
        if key in centers:
            audit["duplicates"] += 1
            previous = centers[key]
            audit["duplicateConflicts"] += center != previous
            old_date, new_date = previous["date"] or "", center["date"] or ""
            if new_date < old_date:
                continue
            if new_date == old_date:
                for field in ("position", "inside", "outside", "eligibility", "restrictions", "slope", "lift"):
                    if center[field] != previous[field]:
                        center[field] = None
        centers[key] = center
    return sorted(centers.values(), key=lambda center: (center["name"], center["id"])), audit


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--input", type=Path, help="Local JSON rows with portal service column codes")
    args = parser.parse_args()
    if args.input:
        payload = json.loads(args.input.read_text(encoding="utf-8-sig"))
        rows = payload["records"] if isinstance(payload, dict) else payload
        if rows and isinstance(payload, dict) and "TFCWKER_MVMN_CNTER_NM" not in rows[0]:
            raise ValueError("Use the portal JSON service columns, or refresh from the portal")
    else:
        rows = download()
    centers, audit = normalize(rows)
    if not centers:
        raise ValueError("No usable centers")
    OUTPUT.parent.mkdir(parents=True, exist_ok=True)
    payload = {"source": SOURCE, "collectedAt": datetime.now().astimezone().isoformat(),
               "audit": audit, "centers": centers}
    temporary = OUTPUT.with_suffix(".tmp")
    temporary.write_text(json.dumps(payload, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    temporary.replace(OUTPUT)
    print(json.dumps({**audit, "centers": len(centers)}))


if __name__ == "__main__":
    main()
