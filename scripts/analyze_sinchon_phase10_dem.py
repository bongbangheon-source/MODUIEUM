"""Use Rasterio to audit the supplied DEM without deriving route slope from coarse cells."""
import argparse
import hashlib
import json
from pathlib import Path

import rasterio
import numpy as np
from rasterio.warp import transform, transform_bounds

from build_sinchon_phase10_evidence import OUT, REGIONS, BOX


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("dem", type=Path)
    args = parser.parse_args()
    OUT.mkdir(parents=True, exist_ok=True)
    graph = json.loads((OUT.parent / "phase5_5/pedestrian_edges.geojson").read_text(encoding="utf-8"))
    with rasterio.open(args.dem) as dem:
        data = dem.read(1, masked=True)
        points = list(REGIONS.values())
        xx, yy = transform("EPSG:4326", dem.crs, [p[0] for p in points], [p[1] for p in points])
        samples = dict(zip(REGIONS, (None if np.ma.is_masked(sample[0]) else float(sample[0])
                                    for sample in dem.sample(zip(xx, yy), masked=True))))
        center = (BOX[0]+BOX[2])/2, (BOX[1]+BOX[3])/2
        bounds = transform_bounds(dem.crs, "EPSG:4326", *dem.bounds)
        source_crs = dem.crs.to_string()
        sample_x, sample_y = transform("EPSG:4326",dem.crs,[center[0]],[center[1]])
        from math import cos, radians
        if dem.crs.is_geographic:
            cell_meters = [abs(dem.res[0])*111320*cos(radians(sample_y[0])), abs(dem.res[1])*111132]
        else:
            cell_meters = [abs(value)*dem.crs.linear_units_factor[1] for value in dem.res]
        geometries = [f["geometry"]["coordinates"] for f in graph["features"]]
        endpoints = [point for line in geometries for point in (line[0],line[-1])]
        ex,ey=transform("EPSG:4326",dem.crs,[p[0] for p in endpoints],[p[1] for p in endpoints])
        cells=[dem.index(x,y) for x,y in zip(ex,ey)]
        mask = np.ma.getmaskarray(data)
        valid=lambda p: 0 <= p[0] < dem.height and 0 <= p[1] < dem.width and not mask[p]
        within=0
        same_cell=0
        for first,second in zip(cells[::2],cells[1::2]):
            if valid(first) and valid(second):
                within+=1
                same_cell+=first==second
        with args.dem.open("rb") as handle:
            sha=hashlib.file_digest(handle,"sha256").hexdigest()
        report={"source":"https://www.data.go.kr/data/15059920/fileData.do","file":args.dem.name,
            "bytes":args.dem.stat().st_size,"sha256":sha,"driver":dem.driver,"crs":source_crs,
            "sizePixels":[dem.width,dem.height],"pixelResolution":list(dem.res),"approxCellMetersAtCenter":cell_meters,
            "bboxWgs84":list(bounds),"containsEntireReviewBox":bounds[0]<=BOX[0] and bounds[1]<=BOX[1] and bounds[2]>=BOX[2] and bounds[3]>=BOX[3],
            "dtype":dem.dtypes[0],"verticalUnitMetadata":dem.units[0],"noData":dem.nodata,"validCells":int(data.count()),
            "validElevationRange":[float(data.min()),float(data.max())],"landmarkGridElevations":samples,
            "comparisonEdges":len(geometries),"bothEndpointsWithValidElevation":within,"samePixelEdges":same_cell,
            "routeSlopeApplied":0,"reason":"Coarse terrain grid. Equal cells can hide substantial local grades. No measured sidewalk grade."}
    (OUT / "dem_slope_assessment.json").write_text(json.dumps(report,ensure_ascii=False,indent=2)+"\n",encoding="utf-8")
    print(json.dumps(report,ensure_ascii=True))


if __name__=="__main__":
    main()
