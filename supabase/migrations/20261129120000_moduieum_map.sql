BEGIN;

CREATE TABLE public.moduieum_sources (
    source_id text PRIMARY KEY,
    provider text NOT NULL,
    source_file text NOT NULL,
    snapshot_at timestamptz NOT NULL,
    sha256 text NOT NULL CHECK (sha256 ~ '^[0-9a-f]{64}$'),
    license_url text NOT NULL,
    attribution text NOT NULL,
    UNIQUE (source_file, sha256)
);

CREATE TABLE public.moduieum_verification_statuses (
    status text PRIMARY KEY,
    description text NOT NULL
);

INSERT INTO public.moduieum_verification_statuses VALUES
    ('unverified', 'Imported or submitted without field verification'),
    ('verified', 'Reviewed and confirmed by an authorized operator'),
    ('rejected', 'Reviewed and rejected by an authorized operator');

CREATE TABLE public.moduieum_buildings (
    building_id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    source_id text NOT NULL REFERENCES public.moduieum_sources,
    osm_type text CHECK (osm_type IN ('node', 'way', 'relation')),
    osm_id bigint CHECK (osm_id > 0),
    name text,
    geometry jsonb NOT NULL,
    osm_tags jsonb NOT NULL DEFAULT '{}',
    verification_status text NOT NULL DEFAULT 'unverified' REFERENCES public.moduieum_verification_statuses,
    CHECK ((osm_type IS NULL) = (osm_id IS NULL)),
    UNIQUE (osm_type, osm_id)
);

CREATE TABLE public.moduieum_walk_nodes (
    osm_node_id bigint PRIMARY KEY CHECK (osm_node_id > 0),
    source_id text NOT NULL REFERENCES public.moduieum_sources,
    longitude double precision NOT NULL CHECK (longitude BETWEEN -180 AND 180),
    latitude double precision NOT NULL CHECK (latitude BETWEEN -90 AND 90),
    zone text NOT NULL CHECK (zone IN ('pilot_review', 'surrounding')),
    component_id integer NOT NULL CHECK (component_id > 0),
    verification_status text NOT NULL DEFAULT 'unverified' REFERENCES public.moduieum_verification_statuses
);

CREATE TABLE public.moduieum_walk_edges (
    osm_way_id bigint NOT NULL CHECK (osm_way_id > 0),
    segment_index integer NOT NULL CHECK (segment_index >= 0),
    source_id text NOT NULL REFERENCES public.moduieum_sources,
    from_node_id bigint NOT NULL REFERENCES public.moduieum_walk_nodes,
    to_node_id bigint NOT NULL REFERENCES public.moduieum_walk_nodes,
    highway text NOT NULL,
    distance_m double precision NOT NULL CHECK (distance_m > 0 AND distance_m < 'Infinity'::float8),
    zone text NOT NULL CHECK (zone IN ('pilot_review', 'boundary_review', 'surrounding')),
    component_id integer NOT NULL CHECK (component_id > 0),
    pedestrian_access text NOT NULL,
    wheelchair_passable boolean,
    slope_percent numeric,
    step_height_raw text,
    osm_tags jsonb NOT NULL,
    verification_status text NOT NULL DEFAULT 'unverified' REFERENCES public.moduieum_verification_statuses,
    PRIMARY KEY (osm_way_id, segment_index),
    CHECK (from_node_id <> to_node_id)
);
CREATE INDEX moduieum_walk_edges_from_idx ON public.moduieum_walk_edges (from_node_id);
CREATE INDEX moduieum_walk_edges_to_idx ON public.moduieum_walk_edges (to_node_id);

CREATE TABLE public.moduieum_accessibility_facilities (
    facility_id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    source_id text NOT NULL REFERENCES public.moduieum_sources,
    osm_type text CHECK (osm_type IN ('node', 'way', 'relation')),
    osm_id bigint CHECK (osm_id > 0),
    building_id bigint REFERENCES public.moduieum_buildings,
    osm_node_id bigint REFERENCES public.moduieum_walk_nodes,
    facility_type text NOT NULL,
    geometry jsonb,
    wheelchair_passable boolean,
    slope_percent numeric,
    osm_tags jsonb NOT NULL DEFAULT '{}',
    verification_status text NOT NULL DEFAULT 'unverified' REFERENCES public.moduieum_verification_statuses,
    CHECK ((osm_type IS NULL) = (osm_id IS NULL)),
    CHECK (geometry IS NOT NULL OR building_id IS NOT NULL OR osm_node_id IS NOT NULL),
    UNIQUE (osm_type, osm_id, facility_type)
);

DO $permissions$
DECLARE
    table_name text;
BEGIN
    FOREACH table_name IN ARRAY ARRAY[
        'moduieum_sources', 'moduieum_verification_statuses', 'moduieum_buildings',
        'moduieum_walk_nodes', 'moduieum_walk_edges', 'moduieum_accessibility_facilities'
    ] LOOP
        EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY', table_name);
        EXECUTE format('REVOKE ALL ON TABLE public.%I FROM PUBLIC, anon, authenticated, service_role', table_name);
        EXECUTE format('GRANT SELECT ON TABLE public.%I TO anon, authenticated', table_name);
        EXECUTE format('GRANT SELECT, INSERT, UPDATE ON TABLE public.%I TO service_role', table_name);
        EXECUTE format('CREATE POLICY map_read ON public.%I FOR SELECT TO anon, authenticated USING (true)', table_name);
    END LOOP;
END
$permissions$;

REVOKE ALL ON SEQUENCE public.moduieum_buildings_building_id_seq,
    public.moduieum_accessibility_facilities_facility_id_seq FROM PUBLIC, anon, authenticated, service_role;
GRANT USAGE ON SEQUENCE public.moduieum_buildings_building_id_seq,
    public.moduieum_accessibility_facilities_facility_id_seq TO service_role;

COMMIT;
