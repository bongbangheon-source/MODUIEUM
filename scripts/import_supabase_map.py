"""Import Phase 1 CSVs atomically using psql and a server-side PostgreSQL URL."""
import argparse
import csv
from decimal import Decimal
import hashlib
import json
import math
import os
from pathlib import Path
import re
import subprocess
from urllib.parse import unquote, urlsplit

ROOT = Path(__file__).resolve().parents[1]
DATA = ROOT / "data" / "phase1"
OSM = ROOT / "\uc6d0\ubcf8_OSM_\ub370\uc774\ud130.json"
TABLES = ("moduieum_sources", "moduieum_verification_statuses", "moduieum_buildings",
          "moduieum_walk_nodes", "moduieum_walk_edges", "moduieum_accessibility_facilities")
INSPECT = """
BEGIN READ ONLY;
SELECT schemaname, relname, n_live_tup AS estimated_rows
FROM pg_stat_user_tables ORDER BY 1, 2;
SELECT n.nspname AS schema_name, c.relname, c.relkind
FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
WHERE n.nspname = 'public' AND c.relname LIKE 'moduieum\\_%'
ORDER BY 2;
COMMIT;
"""


def read_csv(name):
    with (DATA / name).open(encoding="utf-8-sig", newline="") as file:
        return list(csv.DictReader(file))


def payload():
    original = OSM.read_bytes()
    digest = hashlib.sha256(original).hexdigest()
    report = (DATA / "data_validation_report.md").read_text(encoding="utf-8")
    if digest not in report:
        raise ValueError("Original source does not match the Phase 1 report")
    osm = json.loads(original.decode("utf-8-sig"))
    ways = {way["id"]: way for way in osm["elements"]}
    source = {"source_id": "osm:" + digest, "provider": "OpenStreetMap via Overpass",
              "source_file": OSM.name, "sha256": digest,
              "snapshot_at": osm["osm3s"]["timestamp_osm_base"],
              "license_url": "https://opendatacommons.org/licenses/odbl/1-0/",
              "attribution": "© OpenStreetMap contributors"}
    nodes = {}
    for row in read_csv("map_nodes.csv"):
        node_id = int(row["osm_node_id"])
        if node_id in nodes or row["source"] != OSM.name:
            raise ValueError(f"Invalid source or duplicate node {node_id}")
        nodes[node_id] = {
            "osm_node_id": node_id, "source_id": source["source_id"],
            "longitude": float(row["longitude"]), "latitude": float(row["latitude"]),
            "zone": row["zone"], "component_id": int(row["component_id"]),
        }
    edges = {}
    for row in read_csv("map_edges.csv"):
        way_id, index = int(row["osm_way_id"]), int(row["segment_index"])
        start, end = int(row["from_node_id"]), int(row["to_node_id"])
        component = int(row["component_id"])
        tags = json.loads(row["osm_tags"])
        way = ways[way_id]
        distance = float(row["distance_m"])
        if (
            (way_id, index) in edges or index < 0 or row["edge_id"] != f"{way_id}:{index}"
            or row["source"] != OSM.name or tags != way["tags"]
            or row["highway"] != tags.get("highway") or not math.isfinite(distance) or distance <= 0
            or way["nodes"][index:index + 2] != [start, end]
        ):
            raise ValueError(f"Invalid or duplicate edge {row['edge_id']}")
        for offset, node_id in enumerate((start, end)):
            node = nodes[node_id]
            point = way["geometry"][index + offset]
            if (node["longitude"], node["latitude"], node["component_id"]) != (
                point["lon"], point["lat"], component
            ):
                raise ValueError(f"Node coordinates/component mismatch on {row['edge_id']}")
        incline = tags.get("incline", "")
        slope = (str(Decimal(incline[:-1]))
                 if re.fullmatch(r"[+-]?(?:\d+(?:\.\d+)?|\.\d+)%", incline) else None)
        edges[way_id, index] = {
            "osm_way_id": way_id, "segment_index": index, "source_id": source["source_id"],
            "from_node_id": start, "to_node_id": end, "component_id": component,
            "highway": row["highway"], "distance_m": distance, "zone": row["zone"],
            "pedestrian_access": row["pedestrian_access"], "osm_tags": tags,
            "wheelchair_passable": {"yes": True, "no": False}.get(tags.get("wheelchair")),
            "slope_percent": slope, "step_height_raw": tags.get("step:height"),
        }
    if not nodes or not edges:
        raise ValueError("Phase 1 inputs must contain both nodes and edges")
    return [source], list(nodes.values()), list(edges.values())


def stage_sql(table, rows, key, ignore_on_compare=()):
    columns = list(rows[0])
    fields = ", ".join(columns)
    values = ", ".join("incoming." + column for column in columns)
    identity = ", ".join(key)
    comparisons = " OR ".join(
        f"stored.{column} IS DISTINCT FROM incoming.{column}"
        for column in columns if column not in key and column not in ignore_on_compare
    )
    raw = json.dumps(rows, ensure_ascii=False, allow_nan=False, separators=(",", ":"))
    tag = "$payload$"
    while tag in raw:
        tag = tag[:-1] + "_$"
    target = "public." + table
    return f"""
CREATE TEMP TABLE incoming_{table} ON COMMIT DROP AS
SELECT {fields} FROM jsonb_populate_recordset(NULL::{target}, {tag}{raw}{tag}::jsonb);

WITH inserted AS (
    INSERT INTO {target} ({fields})
    SELECT {values} FROM incoming_{table} AS incoming
    ON CONFLICT ({identity}) DO NOTHING
    RETURNING 1
)
SELECT '{table}' AS table_name, {len(rows)} AS input_rows,
       count(*) AS inserted_rows, {len(rows)} - count(*) AS existing_rows
FROM inserted;

DO $validate$
BEGIN
    IF EXISTS (
        SELECT 1 FROM incoming_{table} AS incoming
        LEFT JOIN {target} AS stored USING ({identity})
        WHERE stored.{key[0]} IS NULL OR {comparisons}
    ) THEN
        RAISE EXCEPTION 'Missing or conflicting phase 1 rows in {table}';
    END IF;
END
$validate$;
"""


def import_sql(data):
    source, nodes, edges = data
    return (
        "BEGIN;\nSET LOCAL lock_timeout = '5s';\n"
        "LOCK TABLE public.moduieum_sources, public.moduieum_walk_nodes, "
        "public.moduieum_walk_edges IN SHARE ROW EXCLUSIVE MODE;\n"
        + stage_sql(TABLES[0], source, ("source_id",))
        + stage_sql(TABLES[3], nodes, ("osm_node_id",))
        + stage_sql(TABLES[4], edges, ("osm_way_id", "segment_index"),
                    ("wheelchair_passable", "slope_percent", "step_height_raw"))
        + """
SELECT (SELECT count(*) FROM public.moduieum_walk_nodes) AS total_nodes,
       count(*) AS total_edges,
       count(*) FILTER (WHERE highway = 'steps') AS step_edges,
       count(*) FILTER (WHERE wheelchair_passable IS NULL) AS unknown_wheelchair,
       count(*) FILTER (WHERE slope_percent IS NULL) AS unknown_slope
FROM public.moduieum_walk_edges;
COMMIT;
"""
    )


def database_environment():
    url = os.environ.get("SUPABASE_DB_URL")
    if not url:
        raise ValueError("Set SUPABASE_DB_URL in the server process environment")
    try:
        parts = urlsplit(url)
        if (parts.scheme not in ("postgres", "postgresql") or not parts.hostname
                or not parts.username or parts.password is None or parts.fragment):
            raise ValueError()
        env = {name: value for name, value in os.environ.items()
               if not name.upper().startswith("PG") and name.upper() != "SUPABASE_DB_URL"}
        env.update(PGHOST=parts.hostname, PGPORT=str(parts.port or 5432),
                   PGUSER=unquote(parts.username), PGPASSWORD=unquote(parts.password),
                   PGDATABASE=unquote(parts.path.lstrip("/") or "postgres"),
                   PGSSLMODE="require", PGCONNECT_TIMEOUT="10", PGCLIENTENCODING="UTF8")
        return env
    except ValueError:
        raise ValueError("Invalid server PostgreSQL connection URI") from None


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    actions = parser.add_mutually_exclusive_group(required=True)
    actions.add_argument("--inspect", action="store_true", help="list existing tables read-only")
    actions.add_argument("--dry-run", action="store_true", help="validate Phase 1 files without a database")
    actions.add_argument("--emit-sql", type=Path, help="write transactional import SQL to a new file")
    actions.add_argument("--import", action="store_true", help="import into the migrated database")
    args = parser.parse_args()
    if args.inspect:
        sql = INSPECT
    else:
        data = payload()
        print(f"Phase 1 input rows: {len(data[0])} source, {len(data[1])} nodes, {len(data[2])} edges.")
        if args.dry_run:
            return
        sql = import_sql(data)
        if args.emit_sql:
            with args.emit_sql.open("x", encoding="utf-8", newline="\n") as file:
                file.write(sql)
            return
    try:
        result = subprocess.run(["psql", "--no-psqlrc", "--no-password", "-v", "ON_ERROR_STOP=1"],
                                env=database_environment(), input=sql.encode("utf-8"), check=False)
    except FileNotFoundError:
        parser.exit(1, "psql is required for live database operations.\n")
    except ValueError as error:
        parser.exit(1, f"{error}\n")
    if result.returncode:
        raise SystemExit(result.returncode)


if __name__ == "__main__":
    main()

