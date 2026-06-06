/**
 * The functionality of GraphLoader -> parse an OSM .pbf file into a GraphStore
 *
 * Two-pass approach:
 *  Pass 1: Collect all nodes that are referenced by road ways (we cant store all OSM Nodes)
 *  Pass 2: Process ways -> Create directed edges with travel time weights
 *  After loading : we will find largest connected component and discard the rest (because India has many isolated village
 *  road islands not connected to the main graph)
 */


import fs from 'fs';
import path from 'path';
import { createOSMStream} from 'osm-pbf-parser-node'
import { GraphStore }  from './GraphStore.js'
import { haversineMeters} from '/geo.js'

// ---- Road type filter -------------------
// only these highways tags are included in the routing graph
// Footways, cycleways, steps are excluded

const ROUTABLE = new Set([
    'motorway', 'motorway_link',
    'trunk',    'trunk_link',
    'primary',  'primary_link',
    'secondary','secondary_link',
    'tertiary', 'tertiary_link',
    'unclassified',
    'residential',
    'living_street',
    'service',
    'road',
])

// ── Fallback speed table (km/h) ───────────────────────────────────────────────
// Used when OSM way has no maxspeed tag.
// Tuned for India-like mixed road quality.
const SPEED_KMH = {
    motorway:        100,
    motorway_link:    60,
    trunk:            80,
    trunk_link:       50,
    primary:          60,
    primary_link:     40,
    secondary:        50,
    secondary_link:   30,
    tertiary:         40,
    tertiary_link:    25,
    unclassified:     25,
    residential:      20,
    living_street:    10,
    service:          15,
    road:             30,
}

// One-way detection
function isOneWay(tags) {
    if (tags.oneway === 'yes' || tags.oneway === '1' || tags.oneway === 'true') return true
    if (tags.junction === 'roundabout') return true
    return tags.highway === 'motorway' || tags.highway === 'motorway_link';

}


// Parse max speed tag → km/h number
function parseMaxSpeed(raw) {
    if (!raw) return null
    const n = parseInt(raw)
    if (!isNaN(n) && n > 0 && n < 200) return n
    if (raw.includes('mph')) {
        const mph = parseInt(raw)
        if (!isNaN(mph)) return Math.round(mph * 1.609)
    }
    return null
}

// Edge weight in seconds = distance_meters / speed_mps
function edgeWeight(nodeA, nodeB, tags, graph) {
    const distM   = haversineMeters(
        graph.lat[nodeA], graph.lon[nodeA],
        graph.lat[nodeB], graph.lon[nodeB]
    )
    const speedKmh = parseMaxSpeed(tags.maxspeed) ?? SPEED_KMH[tags.highway] ?? 30
    const speedMps = speedKmh / 3.6
    return distM / speedMps   // seconds (Float32 is fine, sub-second precision lost but ok)
}

// ── Main loader ───────────────────────────────────────────────────────────────

export class GraphLoader {
    constructor(options = {}) {
        this.verbose = options.verbose ?? true
    }

    log(msg) {
        if (this.verbose) process.stdout.write(msg + '\n')
    }

    progress(msg) {
        if (this.verbose) process.stdout.write('\r' + msg.padEnd(70))
    }

    /**
     * Load a .pbf file and return a fully built GraphStore.
     * @param {string} filePath  path to .osm.pbf file
     */
    async load(filePath) {
        const graph = new GraphStore()
        graph.meta.source  = path.basename(filePath)
        graph.meta.loadedAt = new Date().toISOString()

        this.log(`\n📂 Loading: ${filePath}`)
        this.log(`   File size: ${(fs.statSync(filePath).size / 1e6).toFixed(1)} MB`)

        // ── Pass 1: find which nodes are used by road ways ──────────────────────
        this.log('\n🔍 Pass 1: scanning ways to find road nodes...')
        const roadNodeIds = new Set()   // OSM node IDs referenced by routable ways
        const wayData     = []          // store way info for pass 2

        let wayCount  = 0
        let roadWays  = 0
        const roadTypeCounts = {}

        await this._stream(filePath, (items) => {
            for (const item of items) {
                if (item.type !== 'way') continue
                wayCount++

                const hw = item.tags?.highway
                if (!hw || !ROUTABLE.has(hw)) continue

                roadWays++
                roadTypeCounts[hw] = (roadTypeCounts[hw] ?? 0) + 1

                // Record all node IDs this way references
                for (const ref of item.refs) roadNodeIds.add(ref)

                wayData.push({
                    refs: item.refs,
                    tags: item.tags,
                })

                if (roadWays % 50000 === 0) this.progress(`   Ways scanned: ${roadWays.toLocaleString()} road ways`)
            }
        })

        this.log(`\n   Total ways: ${wayCount.toLocaleString()}`)
        this.log(`   Road ways:  ${roadWays.toLocaleString()}`)
        this.log(`   Road nodes needed: ${roadNodeIds.size.toLocaleString()}`)
        graph.meta.roadTypeCount = roadTypeCounts

        // ── Pass 2: collect coordinates of road nodes ───────────────────────────
        this.log('\n📍 Pass 2: collecting road node coordinates...')
        let nodesSeen = 0
        let nodesKept = 0

        // Track bounding box
        let minLat =  90, maxLat = -90
        let minLon = 180, maxLon = -180

        await this._stream(filePath, (items) => {
            for (const item of items) {
                if (item.type !== 'node') continue
                nodesSeen++

                if (!roadNodeIds.has(item.id)) continue   // not a road node

                nodesKept++
                graph.registerNode(item.id, item.lat, item.lon)

                if (item.lat < minLat) minLat = item.lat
                if (item.lat > maxLat) maxLat = item.lat
                if (item.lon < minLon) minLon = item.lon
                if (item.lon > maxLon) maxLon = item.lon

                if (nodesKept % 200000 === 0) this.progress(`   Nodes kept: ${nodesKept.toLocaleString()}`)
            }
        })

        graph.meta.bbox = { minLat, maxLat, minLon, maxLon }

        this.log(`\n   OSM nodes seen:  ${nodesSeen.toLocaleString()}`)
        this.log(`   Road nodes kept: ${nodesKept.toLocaleString()}`)

        // ── Pass 3: build edges from ways ───────────────────────────────────────
        this.log('\n🔗 Pass 3: building edges from ways...')
        let edgesAdded = 0
        let skipped    = 0

        for (const way of wayData) {
            const { refs, tags } = way
            const oneWay = isOneWay(tags)

            for (let i = 0; i < refs.length - 1; i++) {
                const aOsm = refs[i]
                const bOsm = refs[i + 1]
                const aIdx = graph.internalId(aOsm)
                const bIdx = graph.internalId(bOsm)

                // Skip if either node wasn't in our road node set
                // (can happen for nodes at region boundaries)
                if (aIdx === undefined || bIdx === undefined) { skipped++; continue }
                if (aIdx === bIdx) continue  // degenerate edge

                const w = edgeWeight(aIdx, bIdx, tags, graph)
                if (w <= 0 || !isFinite(w)) { skipped++; continue }

                graph.addEdge(aIdx, bIdx, w)
                edgesAdded++

                if (!oneWay) {
                    graph.addEdge(bIdx, aIdx, w)
                    edgesAdded++
                }
            }

            if (edgesAdded % 500000 === 0) this.progress(`   Edges added: ${edgesAdded.toLocaleString()}`)
        }

        this.log(`\n   Edges added:   ${edgesAdded.toLocaleString()}`)
        this.log(`   Edges skipped: ${skipped.toLocaleString()}`)

        // ── Finalise: convert temp arrays → typed arrays ─────────────────────
        this.log('\n⚙️  Finalising typed arrays...')
        graph.finalise()

        // ── Find largest connected component ─────────────────────────────────
        this.log('\n🔎 Finding largest connected component...')
        const mainGraph = this._largestComponent(graph)

        this.log(`\n✅ Load complete!`)
        this.log(`   Nodes: ${mainGraph.nodeCount.toLocaleString()}`)
        this.log(`   Edges: ${mainGraph.edgeCount.toLocaleString()}`)
        this.log(`   Memory: ${mainGraph.memoryMB()} MB`)
        this.log(`   BBox: ${minLat.toFixed(4)}°N, ${minLon.toFixed(4)}°E → ${maxLat.toFixed(4)}°N, ${maxLon.toFixed(4)}°E`)
        this.log('')
        this.log('   Road type breakdown:')
        const sorted = Object.entries(roadTypeCounts).sort((a, b) => b[1] - a[1])
        for (const [type, count] of sorted) {
            this.log(`     ${type.padEnd(20)} ${count.toLocaleString()} ways`)
        }

        return mainGraph
    }

    // ── BFS to find largest connected component ────────────────────────────────
    // Unreachable islands are discarded.
    // Returns a NEW GraphStore with only the main component's nodes + edges.

    _largestComponent(graph) {
        const N       = graph.nodeCount
        const visited = new Uint8Array(N)
        let   largest = []

        for (let start = 0; start < N; start++) {
            if (visited[start]) continue

            // BFS from start
            const component = []
            const queue     = [start]
            visited[start]  = 1

            while (queue.length > 0) {
                const u = queue.shift()
                component.push(u)
                for (const { dst } of graph.edgesFrom(u)) {
                    if (!visited[dst]) {
                        visited[dst] = 1
                        queue.push(dst)
                    }
                }
            }

            if (component.length > largest.length) largest = component
        }

        const pct = ((largest.length / N) * 100).toFixed(1)
        this.log(`   Main component: ${largest.length.toLocaleString()} nodes (${pct}% of total)`)

        if (largest.length === N) {
            this.log('   Graph is fully connected — no pruning needed.')
            return graph   // already fully connected, skip rebuild
        }

        // Remap old indices → new sequential indices
        const remap = new Int32Array(N).fill(-1)
        largest.forEach((oldIdx, newIdx) => { remap[oldIdx] = newIdx })

        // Build a new GraphStore with only the main component
        const g2 = new GraphStore()
        g2.meta  = graph.meta

        for (const oldIdx of largest) {
            g2.registerNode(oldIdx, graph.lat[oldIdx], graph.lon[oldIdx])
        }

        for (const oldSrc of largest) {
            const newSrc = remap[oldSrc]
            for (const { dst, weight } of graph.edgesFrom(oldSrc)) {
                const newDst = remap[dst]
                if (newDst === -1) continue
                g2.addEdge(newSrc, newDst, weight)
            }
        }

        g2.finalise()
        return g2
    }

    // ── Generic PBF streaming helper ───────────────────────────────────────────
    // Calls onBatch(items[]) for each decoded batch of OSM primitives.

    _stream(filePath, onBatch) {
        return new Promise((resolve, reject) => {
            const fileStream = fs.createReadStream(filePath)
            const osmStream  = createOSMStream()

            osmStream.on('data', onBatch)
            osmStream.on('end',  resolve)
            osmStream.on('error', reject)
            fileStream.on('error', reject)

            fileStream.pipe(osmStream)
        })
    }
}

