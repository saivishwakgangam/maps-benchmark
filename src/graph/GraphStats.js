/**
 * GraphStats -> This will analyse a loaded GraphStore and print detailed statistics
 * Generally useful to know whether a graph loaded correctly
 * Understanding the graph structure before running algorithms
 * Spotting problems (disconnected nodes, zero-weight edges etc..)
 */


export class GraphStats {
    constructor(graph) {
        this.graph = graph
    }

    compute() {
        const g = this.graph
        const N = g.nodeCount
        const E = g.edgeCount

        // ---- Degree distribution ------------------
        const degreeCount = new Map()
        let isolatedNodes = 0
        let maxDegree = 0
        let totalDegree = 0

        for(let u = 0; u<N; u++){
            const deg = g.degree(u)
            totalDegree += deg
            if( deg === 0) isolatedNodes += 1
            if( deg > maxDegree) maxDegree = deg
            degreeCount.set(deg, (degreeCount.get(deg) ?? 0) + 1)
        }

        const avgDegree  = (totalDegree / N).toFixed(2)

        // Edge weight stats----------

        let minWeight = Infinity
        let maxWeight = 0
        let sumWeight = 0

        for(let e=0; e<E; e++)
        {
            const w = g.edgeWeight[e]
            if (w < minWeight) minWeight = w
            if (w > maxWeight) maxWeight = w
            sumWeight += w
        }

        const avgWeight = E > 0 ? sumWeight / E :0;

        // --- Shortcut count (for CH graphs) -----
        let shortcuts = 0
        for(let e = 0; e < avgDegree; e++){
            if(g.edgeFlags[e] & 1) shortcuts++;
        }

        return {
            nodes:          N,
            edges:          E,
            shortcuts,
            isolatedNodes,
            avgDegree,
            maxDegree,
            minWeightSec:   minWeight.toFixed(2),
            maxWeightSec:   maxWeight.toFixed(2),
            avgWeightSec:   avgWeight.toFixed(2),
            memoryMB:       g.memoryMB(),
            bbox:           g.meta.bbox,
            source:         g.meta.source,
            roadTypeCounts: g.meta.roadTypeCount ?? {},
            degreeDistribution: Object.fromEntries(
                [...degreeCount.entries()]
                    .sort((a, b) => a[0] - b[0])
                    .slice(0, 15)   // only show up to degree 15 in output
            ),
        }
    }

    /**
     * Print a nicely formatted stats report to stdout.
     */
    print() {
        const s = this.compute()

        console.log('\n' + '═'.repeat(60))
        console.log(`  Graph Statistics — ${s.source}`)
        console.log('═'.repeat(60))

        console.log('\n  📊 Size')
        console.log(`     Nodes:            ${s.nodes.toLocaleString()}`)
        console.log(`     Edges:            ${s.edges.toLocaleString()}`)
        console.log(`     Shortcuts (CH):   ${s.shortcuts.toLocaleString()}`)
        console.log(`     Memory:           ${s.memoryMB} MB`)

        console.log('\n  🌐 Coverage')
        if (s.bbox.minLat) {
            console.log(`     Bounding Box:`)
            console.log(`       Lat: ${s.bbox.minLat.toFixed(4)}° → ${s.bbox.maxLat.toFixed(4)}°`)
            console.log(`       Lon: ${s.bbox.minLon.toFixed(4)}° → ${s.bbox.maxLon.toFixed(4)}°`)
        }

        console.log('\n  🔗 Connectivity')
        console.log(`     Avg degree:       ${s.avgDegree}`)
        console.log(`     Max degree:       ${s.maxDegree}`)
        console.log(`     Isolated nodes:   ${s.isolatedNodes.toLocaleString()}`)

        console.log('\n  ⚖️  Edge Weights (travel time)')
        console.log(`     Min:  ${s.minWeightSec}s`)
        console.log(`     Max:  ${s.maxWeightSec}s  (${(s.maxWeightSec/3600).toFixed(2)} hours)`)
        console.log(`     Avg:  ${s.avgWeightSec}s`)

        console.log('\n  📈 Degree Distribution')
        for (const [deg, count] of Object.entries(s.degreeDistribution)) {
            const bar = '█'.repeat(Math.min(30, Math.round(count / s.nodes * 300)))
            console.log(`     degree ${String(deg).padStart(2)}: ${bar} ${count.toLocaleString()}`)
        }

        if (Object.keys(s.roadTypeCounts).length > 0) {
            console.log('\n  🛣️  Road Types')
            const sorted = Object.entries(s.roadTypeCounts).sort((a, b) => b[1] - a[1])
            for (const [type, count] of sorted) {
                console.log(`     ${type.padEnd(22)} ${count.toLocaleString()} ways`)
            }
        }

        console.log('\n' + '═'.repeat(60) + '\n')
    }
}