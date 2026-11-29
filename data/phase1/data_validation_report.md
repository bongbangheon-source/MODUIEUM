# ModuIeum walking network validation

Regenerate from the workspace root with `python scripts/build_walk_network.py`.
Use `--output PATH` to select a different output directory.

## Input and reference comparison

- OSM snapshot 2026-11-28T09:23:39Z.
- `원본_OSM_데이터.json` SHA-256 `684fd7e8a478c2408972cd934982f91d393dda06c3ec90b8222b2bccaa100a36`
- `JSON_Data.geojson` SHA-256 `f2a26dab2816936654758b8f0b56b8bfd112c0b95eafb25792247fca65ddddec`
- `KML_data.kml` SHA-256 `59b05bc3d8225a27ef80064f38973e5cdcc77457997584e5492c7d73efddad86`
- GeoJSON has 1939 ways, 0 missing IDs, 0 extra IDs and 0 geometry mismatches among shared IDs. Geometry comparison uses unordered segment multisets with longitude and latitude rounded to seven decimal places.
- KML has 1939 ways, 0 missing IDs, 0 extra IDs and 0 geometry mismatches among shared IDs. Geometry comparison uses unordered segment multisets with longitude and latitude rounded to seven decimal places.

## Output and exclusions

- 7,847 graph nodes out of 8,039 source node IDs and 8,247 edges from 1,915 of 1,939 ways.
- 192 source node IDs occur only on excluded ways.
- 24 ways have no exported edge.
- Excluded 23 ways (area). IDs: 540934055, 596370955, 596370957, 596370959, 596370962, 675327874, 1179640219, 1180118235, 1182081742, 1356764772, 1356777074, 1356777082, 1356777126, 1356777138, 1356780467, 1358894366, 1444448657, 1444448665, 1446200437, 1451337731, 1471540933, 1504818921, 1506541650.
- Excluded 1 ways (unsupported_highway). IDs: 242897924.
- Skipped segments: none.
- All 8,247 edge endpoint pairs reference exported OSM node IDs. The edge ID is the OSM way ID and zero-based source segment index.
- All 287 steps ways are represented by 540 edges.
- Edge classes: {'footway': 2560, 'living_street': 37, 'path': 3471, 'pedestrian': 39, 'residential': 9, 'service': 1591, 'steps': 540}.
- Service edges by pedestrian access review status: {'permissive': 26, 'prohibited': 6, 'restricted': 2, 'service_review': 1529, 'yes': 28}.
- Missing data marked unknown on 8,246 wheelchair, 8,219 measured slope and 8,247 step-height edges.

## Topology

- 161 undirected components, largest 6,752 nodes. Outside the largest component there are 160 components and 1,095 nodes. Size histogram (nodes: count) {2: 77, 3: 25, 4: 17, 5: 4, 6: 7, 7: 5, 8: 3, 9: 3, 10: 2, 11: 4, 13: 2, 16: 1, 24: 1, 26: 1, 27: 1, 28: 1, 34: 1, 39: 1, 48: 2, 56: 1, 214: 1, 6752: 1}.
- 0 isolated nodes. IDs: none. 736 degree-one nodes and 1,904 nodes shared by multiple retained ways.
- 1 repeated undirected node pairs with 1 extra edges. 0 repeated pairs within the same way. Parallel records preserve way and segment provenance.
  - Repeated pair (12557471883, 12557471884): 1356780461:0, 1358895721:0
- 0 exact-coordinate groups span separate components. These remain disconnected. Inspect smaller components and dangling ends using component_id in the CSV and GeoJSON.
- Adjacency uses consecutive OSM node IDs. An intersection between shapes or nearby endpoints creates no junction. Connectivity includes all retained linework, including access-restricted edges.

## Classification and review envelope

- Pedestrian areas are excluded because the perimeter does not describe a traversable path. Use the original GeoJSON or KML as display context for those areas. The generated GeoJSON displays exported graph edges.
- Explicit foot tags take precedence over general access tags. Conditional tags require review. Access-restricted ways remain visible in the topology. Untagged service ways require review. Exclude prohibited edges and resolve restricted/conditional edges before using the network for routing.
- The edge order follows the original way. Tags are preserved, including oneway and oneway:foot. Directions have not been resolved into routing rules. Raw incline values can describe direction without a measured grade, and wheelchair values are copied directly from OSM.
- Distances use a local WGS84 ellipsoid approximation based on meridional and prime vertical curvature at mean latitude, suitable for short local segments. They represent horizontal length.
- Proposed pilot review box (west, south, east, north) (126.9315, 37.5598, 126.945, 37.5745). This is an approximate working envelope for the core campus and its approaches. Confirm a campus polygon and entrances with campus facilities data before using it as a boundary.
- Edge zoning: {'boundary_review': 55, 'pilot_review': 5860, 'surrounding': 2332}. The box contains both endpoints for pilot_review. A segment partially intersecting the box has boundary_review. Remaining edges are surrounding. The graph is not clipped.

## License and attribution

- © OpenStreetMap contributors. Source data and the derived graph and overlay are available under [ODbL 1.0](https://opendatacommons.org/licenses/odbl/1-0/). Keep this notice and the license link with distributed data. Public distribution of an adapted database is subject to ODbL share-alike. For public use of a Produced Work from an adapted database, offer recipients a machine-readable copy of the adapted database or its alterations under ODbL section 4.6.
- Display legible attribution near the public interactive map or routing result and link it to the [OSM copyright page](https://www.openstreetmap.org/copyright). See the [OSMF attribution guidelines](https://osmfoundation.org/wiki/Licence/Attribution_Guidelines).
