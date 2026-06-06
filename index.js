/**
 * This is the CLI entry point
 *
 * Commands:
 * inspect -- parse PBF and print stats without building full graph (fast)
 * load  -- fully load, build graph , run connected component and save to cache
 * stats -- load cached graph and print stats
 */


import fs from 'fs'
import path from 'path'
import { fileURLToPath } from 'url'

import { GraphLoader} from './src/graph/GraphLoader.js'
import { GraphStore } from './src/graph/GraphStore.js'
import {GraphStats} from "./src/graph/GraphStats.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const ROOT      = path.resolve(__dirname, '../../')
const CACHE_DIR = path.join(ROOT, 'cache')
const DATA_DIR  = path.join(ROOT, 'data')

fs.mkdirSync(CACHE_DIR, { recursive: true })

// ── Argument parsing ─────────────────────────────────────────────────────────
const [,, command, ...args] = process.argv

function getArg(flag, defaultVal = null) {
    const i = args.indexOf(flag)
    return i !== -1 ? args[i + 1] : defaultVal
}

function resolveFile(fileArg) {
    if (!fileArg) {
        console.error(' --file <path> is required')
        process.exit(1)
    }
    // Allow bare name like "andorra" → data/andorra.osm.pbf
    if (!fileArg.includes('/') && !fileArg.endsWith('.pbf')) {
        fileArg = path.join(DATA_DIR, `${fileArg}.osm.pbf`)
    }
    if (!fs.existsSync(fileArg)) {
        console.error(` File not found: ${fileArg}`)
        process.exit(1)
    }
    return fileArg
}

function cachePath(pbfPath) {
    const base = path.basename(pbfPath).replace('.osm.pbf', '')
    return path.join(CACHE_DIR, `${base}.graph`)
}

// ── Commands ──────────────────────────────────────────────────────────────────

async function cmdInspect() {
    const filePath = resolveFile(getArg('--file') ?? args[0])
    console.log(`\n🔍 Inspecting: ${filePath}`)
    console.log(`   Size: ${(fs.statSync(filePath).size / 1e6).toFixed(1)} MB`)
    console.log('   Loading graph...\n')
    const loader = new GraphLoader({ verbose: true })
    const graph  = await loader.load(filePath)
    const stats  = new GraphStats(graph)
    stats.print()
}

async function cmdLoad() {
    const filePath = resolveFile(getArg('--file') ?? args[0])
    const outPath  = cachePath(filePath)

    const t0     = Date.now()
    const loader = new GraphLoader({ verbose: true })
    const graph  = await loader.load(filePath)

    console.log(`\n💾 Saving to cache: ${outPath}`)
    const buf = graph.serialise()
    fs.writeFileSync(outPath, buf)
    const elapsed = ((Date.now() - t0) / 1000).toFixed(1)
    console.log(`   Saved ${(buf.length / 1e6).toFixed(1)} MB`)
    console.log(`   Total time: ${elapsed}s`)
    console.log(`\n✅ Graph cached. Next runs will load instantly.\n`)
    console.log(`   Run stats:  node src/cli/index.js stats --file ${path.basename(filePath, '.osm.pbf')}`)
}

async function cmdStats() {
    const name    = (getArg('--file') ?? args[0] ?? '').replace('.osm.pbf', '').replace(/.*\//, '')
    const cPath   = path.join(CACHE_DIR, `${name}.graph`)

    if (!fs.existsSync(cPath)) {
        console.error(`❌  No cached graph for "${name}". Run: node src/cli/index.js load --file ${name}`)
        process.exit(1)
    }

    console.log(`\n📂 Loading cached graph: ${cPath}`)
    const t0  = Date.now()
    const buf = fs.readFileSync(cPath)
    const g   = GraphStore.deserialise(buf)
    console.log(`   Loaded in ${Date.now() - t0}ms`)

    new GraphStats(g).print()
}

function printUsage() {
    console.log(`
maps-benchmark — routing graph loader & benchmarker
 
USAGE:
  node src/cli/index.js <command> [options]
 
  Or via npm scripts:
  npm run inspect -- --file andorra
  npm run load    -- --file andorra
  npm run load    -- --file switzerland
  npm run load    -- --file india
 
COMMANDS:
  inspect --file <name|path>   Load PBF, print stats, do NOT cache
  load    --file <name|path>   Load PBF, build graph, save to cache/
  stats   --file <name>        Print stats for an already-cached graph
 
EXAMPLES:
  node src/cli/index.js inspect --file andorra
  node src/cli/index.js load    --file andorra
  node src/cli/index.js load    --file data/india.osm.pbf
  node src/cli/index.js stats   --file andorra
`)
}

// ── Dispatch ──────────────────────────────────────────────────────────────────
switch (command) {
    case 'inspect': await cmdInspect(); break
    case 'load':    await cmdLoad();    break
    case 'stats':   await cmdStats();   break
    default:        printUsage();
}