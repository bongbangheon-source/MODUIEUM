const tileSize = 600, buffer = 25, partitionSeed = 6011;
const origin = [126.93, 37.55];
const projection = [88_200, 111_000];
// The requested fixed benchmarks and the campus regression are kept outside OD sampling.
const reserved = new Set(["5799952872","3404915395","3404904818","4421562840","4421552537"]);
const categories = [
  "short","medium","long","disconnected","subway","gate","crossing","steps","accessibility_unknown",
];

export function seededRandom(seed) {
  if (!Number.isSafeInteger(seed)) throw new RangeError("seed must be an integer");
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let value = Math.imul(state ^ (state >>> 15), 1 | state);
    value ^= value + Math.imul(value ^ (value >>> 7), 61 | value);
    return ((value ^ (value >>> 14)) >>> 0) / 4294967296;
  };
}

function shuffled(items, random) {
  const result = [...items];
  for (let i = result.length - 1; i > 0; i--) {
    const j = Math.floor(random() * (i + 1));
    [result[i],result[j]] = [result[j],result[i]];
  }
  return result;
}

function pairsInBlock(points, incident, quota, random, offset) {
  const rows = [], consumed = new Set();
  const ordered = shuffled(points, random);
  const roles = {
    subway:point=>point.tags.railway==="subway_entrance",
    gate:point=>["gate","lift_gate","wicket_gate"].includes(point.tags.barrier) || point.tags.entrance==="main",
    crossing:point=>incident.get(point.id)?.every(edge=>edge.type==="crossing"),
    steps:point=>incident.get(point.id)?.every(edge=>edge.highway==="steps"),
    accessibility_unknown:point=>incident.get(point.id)?.every(edge=>!("wheelchair" in edge.tags)),
  };
  const roleOrder = [...categories.slice(offset), ...categories.slice(0,offset)];
  const pick = category => {
    const role = roles[category];
    for (const a of ordered) {
      if (role && !role(a)) continue;
      for (const b of ordered) {
        if (a===b || (category==="disconnected") === (a.component===b.component)) continue;
        if (category==="accessibility_unknown" && !role(b)) continue;
        const meters = Math.hypot(a.metric[0]-b.metric[0],a.metric[1]-b.metric[1]);
        if (meters < 20 ||
          (category==="short" && meters >= 120) ||
          (category==="medium" && (meters < 120 || meters >= 275)) ||
          (category==="long" && meters < 275)) continue;
        const id = [a.id,b.id].sort().join("~");
        if (consumed.has(id)) continue;
        consumed.add(id);
        rows.push({id,from:a.id,to:b.id,category,airDistanceMeters:Math.round(meters*100)/100});
        return true;
      }
    }
    return false;
  };
  // Protect rare structural categories when the quota is smaller than the category count.
  for (const category of [...roleOrder.filter(c=>roles[c]),...roleOrder.filter(c=>!roles[c])]) {
    if (rows.length===quota) break;
    pick(category);
  }
  while (rows.length<quota && pick("same_component_other")) { /* fill from genuine connected endpoints */ }
  while (rows.length<quota && pick("disconnected")) { /* retain documented disconnections */ }
  return rows;
}

function extentOrder(blocks) {
  const remaining = shuffled(blocks, seededRandom(partitionSeed));
  const chosen = [remaining.shift()];
  const separation = (a,b) => (a.grid[0]-b.grid[0])**2 + (a.grid[1]-b.grid[1])**2;
  while (remaining.length && chosen.length<20) {
    let position = 0, distance = -1;
    for (const [i,block] of remaining.entries()) {
      const nearest = Math.min(...chosen.map(prior=>separation(block,prior)));
      if (nearest>distance) {
        position = i;
        distance = nearest;
      }
    }
    chosen.push(remaining.splice(position,1)[0]);
  }
  return chosen;
}

function setOverlap(a,b) {
  return [...a].filter(id=>b.has(id)).length;
}

export function makeDataset(nodes, edges, seed, perBlock=12) {
  const random = seededRandom(seed);
  if (!Number.isSafeInteger(perBlock) || perBlock < 1) throw new RangeError("perBlock must be a positive integer");
  const incident = new Map();
  for (const edge of edges) {
    for (const id of [edge.from,edge.to]) {
      const incidents = incident.get(id) ?? [];
      incidents.push(edge);
      incident.set(id,incidents);
    }
  }
  const buckets = new Map();
  for (const node of [...nodes.values()].sort((a,b)=>a.id.localeCompare(b.id))) {
    if (reserved.has(node.id) || !incident.has(node.id)) continue;
    const metric = node.position.map((value,axis)=>(value-origin[axis])*projection[axis]);
    const grid = metric.map(value=>Math.floor(value/tileSize));
    const interior = metric.every((value,axis)=>{
      const cell = value - grid[axis]*tileSize;
      return cell >= buffer && cell <= tileSize-buffer;
    });
    if (!interior) continue;
    const name = grid.join(":");
    const block = buckets.get(name) ?? {name,grid,points:[]};
    block.points.push({...node,tags:node.tags??{},metric});
    buckets.set(name,block);
  }
  const eligible = [...buckets.values()].filter(block=>block.points.length>=Math.max(8,perBlock));
  if (eligible.length<20) throw new Error("Need 20 populated spatial blocks for the 70/15/15 benchmark");
  const selected = extentOrder(eligible).sort((a,b)=>a.grid[0]-b.grid[0] || a.grid[1]-b.grid[1]);
  // Hold out separate west and east areas. Seeds only change samples inside these fixed blocks.
  const blocks = selected.map(({name,grid},i)=>({block:name,grid,
    split:i<3?"test":i>=17?"validation":"train"}));
  const splitByWay = new Map();
  for (const [i,block] of selected.entries()) {
    for (const point of block.points) {
      for (const edge of incident.get(point.id)) {
        if (!edge.way) continue;
        const splits = splitByWay.get(edge.way) ?? new Set();
        splits.add(blocks[i].split);
        splitByWay.set(edge.way,splits);
      }
    }
  }
  const spanningWays = new Set([...splitByWay].filter(([,splits])=>splits.size>1).map(([way])=>way));
  let excludedBoundaryEndpoints = 0;
  const rows = selected.flatMap((block,i)=>{
    const interior = block.points.filter(p=>!incident.get(p.id).some(edge=>spanningWays.has(edge.way)));
    excludedBoundaryEndpoints += block.points.length - interior.length;
    return pairsInBlock(interior,incident,perBlock,random,i%categories.length)
      .map(row=>({...row,block:block.name,split:blocks[i].split}));
  });
  const splitCounts = {train:0,validation:0,test:0};
  const categoryCounts = {};
  const used = Object.fromEntries(Object.keys(splitCounts).map(split=>[split,{nodes:new Set(),ways:new Set()}]));
  for (const row of rows) {
    splitCounts[row.split]++;
    categoryCounts[row.category] = (categoryCounts[row.category]??0) + 1;
    for (const id of [row.from,row.to]) {
      used[row.split].nodes.add(id);
      for (const edge of incident.get(id)) {
        if (edge.way) used[row.split].ways.add(edge.way);
      }
    }
  }
  const endpointOverlap = {}, incidentWayOverlap = {};
  for (const [a,b] of [["train","validation"],["train","test"],["validation","test"]]) {
    endpointOverlap[a+":"+b] = setOverlap(used[a].nodes,used[b].nodes);
    incidentWayOverlap[a+":"+b] = setOverlap(used[a].ways,used[b].ways);
  }
  if (Object.values(endpointOverlap).some(Boolean)) throw new Error("Spatial splits share endpoints");
  return {
    rows, seed, partitionSeed, tileSizeMeters:tileSize, endpointBufferMeters:buffer, origin, projection,
    blocks, splitCounts, categoryCounts, endpointOverlap, incidentWayOverlap, excludedBoundaryEndpoints,
    reservedBenchmarkNodes:[...reserved], multiEntranceRows:0,
    multiEntranceLimitation:"The supplied endpoints have no explicit proof that different entrance nodes serve exactly the same requested place.",
    distanceBinNote:"Distance strata use projected endpoint separation. Routed distance can differ.",
    routeLeakageNote:"Incident way overlap only. Routes may leave their endpoint blocks and share intermediate ways.",
  };
}
