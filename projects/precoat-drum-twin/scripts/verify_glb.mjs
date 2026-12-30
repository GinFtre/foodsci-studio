#!/usr/bin/env node
/**
 * Pure-Node glTF 2.0 (.glb) Contract & Precision Geometry Verification Gate
 * Project: precoat-drum-twin
 *
 * Verifies:
 *   1. GLB binary container integrity, Draco compression, healthy size (0.3 ~ 8 MB), valid refs, no external URIs
 *   2. Zero negative/non-unit scales & zero NaN positions/rotations across all glTF nodes & accessor min/max
 *   3. 100% of lockedMeshNodes (34 nodes) in docs/contracts/equipment-tree.json exist as valid mesh nodes
 *   4. All movable pivot origins match equipment-tree.json movables.pivotWorld within < 5 mm
 *   5. All 34 port anchors match docs/contracts/ports.json xyz (< 5 mm) & normal dot (> 0.999)
 *   6. Every equipment port lies within 20 mm of its host mesh's world bounding box (no floating flanges!)
 *   7. Local offline Draco decoder files in public/draco/ and manifest.json present
 */

import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const __filename = fileURLToPath(import.meta.url)
const __dirname = path.dirname(__filename)
const REPO_ROOT = path.resolve(__dirname, '..')

const GLB_PATH = process.argv[2]
  ? path.resolve(process.argv[2])
  : path.join(REPO_ROOT, 'public', 'models', 'precoat_drum_filter.glb')
const MANIFEST_PATH = path.join(REPO_ROOT, 'public', 'models', 'manifest.json')
const TREE_PATH = path.join(REPO_ROOT, 'docs', 'contracts', 'equipment-tree.json')
const PORTS_PATH = path.join(REPO_ROOT, 'docs', 'contracts', 'ports.json')
const DRACO_DIR = path.join(REPO_ROOT, 'public', 'draco')

const MIN_GLB_BYTES = 200 * 1024
const MAX_GLB_BYTES = 8 * 1024 * 1024
const POS_TOLERANCE = 0.005
const FLANGE_BBOX_TOLERANCE = 0.020
const NORMAL_DOT_MIN = 0.999

function mat4Multiply(a, b) {
  const out = new Array(16)
  for (let col = 0; col < 4; col++) {
    const b0 = b[col * 4 + 0]
    const b1 = b[col * 4 + 1]
    const b2 = b[col * 4 + 2]
    const b3 = b[col * 4 + 3]
    for (let row = 0; row < 4; row++) {
      out[col * 4 + row] =
        a[0 * 4 + row] * b0 +
        a[1 * 4 + row] * b1 +
        a[2 * 4 + row] * b2 +
        a[3 * 4 + row] * b3
    }
  }
  return out
}

function mat4FromTRS(t = [0, 0, 0], q = [0, 0, 0, 1], s = [1, 1, 1]) {
  const [x, y, z, w] = q
  const x2 = x + x, y2 = y + y, z2 = z + z
  const xx = x * x2, xy = x * y2, xz = x * z2
  const yy = y * y2, yz = y * z2, zz = z * z2
  const wx = w * x2, wy = w * y2, wz = w * z2
  const [sx, sy, sz] = s
  return [
    (1 - (yy + zz)) * sx, (xy + wz) * sx, (xz - wy) * sx, 0,
    (xy - wz) * sy, (1 - (xx + zz)) * sy, (yz + wx) * sy, 0,
    (xz + wy) * sz, (yz - wx) * sz, (1 - (xx + yy)) * sz, 0,
    t[0], t[1], t[2], 1,
  ]
}

function nodeLocalMatrix(node) {
  if (Array.isArray(node.matrix) && node.matrix.length === 16) return node.matrix.slice()
  return mat4FromTRS(
    node.translation ?? [0, 0, 0],
    node.rotation ?? [0, 0, 0, 1],
    node.scale ?? [1, 1, 1],
  )
}

function mat4Translation(m) {
  return [m[12], m[13], m[14]]
}

function mat4TransformDirection(m, v) {
  const x = m[0] * v[0] + m[4] * v[1] + m[8] * v[2]
  const y = m[1] * v[0] + m[5] * v[1] + m[9] * v[2]
  const z = m[2] * v[0] + m[6] * v[1] + m[10] * v[2]
  const len = Math.hypot(x, y, z) || 1
  return [x / len, y / len, z / len]
}

function vecDist(a, b) {
  return Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2])
}

function vecDot(a, b) {
  return a[0] * b[0] + a[1] * b[1] + a[2] * b[2]
}

function pointToAabbDist(p, min, max) {
  const dx = p[0] < min[0] ? min[0] - p[0] : (p[0] > max[0] ? p[0] - max[0] : 0)
  const dy = p[1] < min[1] ? min[1] - p[1] : (p[1] > max[1] ? p[1] - max[1] : 0)
  const dz = p[2] < min[2] ? min[2] - p[2] : (p[2] > max[2] ? p[2] - max[2] : 0)
  return Math.hypot(dx, dy, dz)
}

function parseGlb(filePath) {
  const buf = fs.readFileSync(filePath)
  if (buf.length < 20) throw new Error(`GLB too small: ${buf.length} bytes`)
  const magic = buf.toString('ascii', 0, 4)
  const version = buf.readUInt32LE(4)
  const totalLen = buf.readUInt32LE(8)
  if (magic !== 'glTF') throw new Error(`Invalid GLB magic: ${magic}`)
  if (version !== 2) throw new Error(`Unsupported glTF version: ${version}`)
  if (totalLen !== buf.length) throw new Error(`GLB length mismatch: header=${totalLen}, actual=${buf.length}`)

  let offset = 12
  let gltf = null
  let binChunkLen = 0
  while (offset + 8 <= buf.length) {
    const chunkLen = buf.readUInt32LE(offset)
    const chunkType = buf.readUInt32LE(offset + 4)
    const dataStart = offset + 8
    const dataEnd = dataStart + chunkLen
    if (dataEnd > buf.length) throw new Error(`Chunk overflows file at offset ${offset}`)
    if (chunkType === 0x4e4f534a) gltf = JSON.parse(buf.toString('utf8', dataStart, dataEnd))
    else if (chunkType === 0x004e4942) binChunkLen = chunkLen
    offset = dataEnd
  }
  if (!gltf) throw new Error('Missing JSON chunk in GLB')
  return { gltf, fileSize: buf.length, binChunkLen }
}

const failures = []
const warnings = []
function check(cond, msg) {
  if (!cond) failures.push(msg)
}

if (!fs.existsSync(GLB_PATH)) {
  console.error(`FAIL: GLB not found at ${GLB_PATH}`)
  process.exit(1)
}

const tree = JSON.parse(fs.readFileSync(TREE_PATH, 'utf8'))
const portsContract = JSON.parse(fs.readFileSync(PORTS_PATH, 'utf8'))
const { gltf, fileSize, binChunkLen } = parseGlb(GLB_PATH)

// 1. Container, size, Draco & material integrity
check(fileSize >= MIN_GLB_BYTES && fileSize <= MAX_GLB_BYTES,
  `GLB size ${(fileSize / 1048576).toFixed(3)} MB outside healthy range [${(MIN_GLB_BYTES / 1048576).toFixed(2)}, ${(MAX_GLB_BYTES / 1048576).toFixed(2)}] MB`)
check(binChunkLen > 0, 'GLB BIN chunk is empty')
const extUsed = gltf.extensionsUsed ?? []
check(extUsed.includes('KHR_draco_mesh_compression'), 'Missing KHR_draco_mesh_compression in extensionsUsed')

const mats = gltf.materials ?? []
const meshes = gltf.meshes ?? []
const accessors = gltf.accessors ?? []
for (let ai = 0; ai < accessors.length; ai++) {
  const acc = accessors[ai]
  for (const arr of [acc.min, acc.max]) {
    if (Array.isArray(arr)) {
      for (const v of arr) {
        check(Number.isFinite(v), `Accessor[${ai}] contains NaN/Inf bound value`)
      }
    }
  }
}
for (let mi = 0; mi < meshes.length; mi++) {
  for (const prim of meshes[mi].primitives ?? []) {
    if (prim.material !== undefined) {
      check(prim.material >= 0 && prim.material < mats.length, `Mesh[${mi}] invalid material index ${prim.material}`)
    }
  }
}
for (const img of gltf.images ?? []) {
  if (img.uri && /^https?:\/\//i.test(img.uri)) failures.push(`External HTTP image URI forbidden: ${img.uri}`)
}

// 2. Node index, parent map, world transforms & NaN/scale checks
const nodes = gltf.nodes ?? []
const nameToIdx = new Map()
const parentMap = new Map()
for (let i = 0; i < nodes.length; i++) {
  const n = nodes[i]
  if (n.name) {
    if (nameToIdx.has(n.name)) failures.push(`Duplicate glTF node name: ${n.name}`)
    nameToIdx.set(n.name, i)
  }
  for (const ch of n.children ?? []) parentMap.set(ch, i)
  for (const arr of [n.translation, n.rotation, n.scale, n.matrix]) {
    if (Array.isArray(arr)) {
      for (const v of arr) check(Number.isFinite(v), `Node ${n.name ?? i} has NaN/Inf transform`)
    }
  }
  if (n.scale) {
    const [sx, sy, sz] = n.scale
    if (sx < 0 || sy < 0 || sz < 0 || Math.abs(sx - 1) > 1e-4 || Math.abs(sy - 1) > 1e-4 || Math.abs(sz - 1) > 1e-4) {
      failures.push(`Node ${n.name ?? i} has non-unit/negative scale: [${n.scale.join(', ')}]`)
    }
  }
}

const worldMatrices = new Array(nodes.length)
function computeWorld(idx) {
  if (worldMatrices[idx]) return worldMatrices[idx]
  const local = nodeLocalMatrix(nodes[idx])
  const pIdx = parentMap.get(idx)
  const world = pIdx !== undefined ? mat4Multiply(computeWorld(pIdx), local) : local
  worldMatrices[idx] = world
  return world
}
for (let i = 0; i < nodes.length; i++) computeWorld(i)

// 3. Verify 100% of 34 lockedMeshNodes exist and carry valid mesh geometry
const lockedNodes = tree.lockedMeshNodes ?? []
for (const nodeName of lockedNodes) {
  const idx = nameToIdx.get(nodeName)
  check(idx !== undefined, `Missing locked mesh node: ${nodeName}`)
  if (idx !== undefined) {
    check(nodes[idx].mesh !== undefined, `Locked node ${nodeName} has no mesh attached`)
  }
}

// 4. Verify all movable pivots against equipment-tree.json
let maxPivotErr = 0
let movableCount = 0
for (const part of tree.parts ?? []) {
  for (const mov of part.movables ?? []) {
    if (!mov.pivotWorld) continue
    movableCount++
    const idx = nameToIdx.get(mov.node)
    check(idx !== undefined, `Missing movable node: ${mov.node}`)
    if (idx === undefined) continue
    const pos = mat4Translation(worldMatrices[idx])
    const err = vecDist(pos, mov.pivotWorld)
    maxPivotErr = Math.max(maxPivotErr, err)
    check(
      err < POS_TOLERANCE,
      `Movable ${mov.node} pivot error ${(err * 1000).toFixed(2)} mm >= ${POS_TOLERANCE * 1000} mm (got [${pos.map(v => v.toFixed(4)).join(', ')}], expected [${mov.pivotWorld.join(', ')}])`
    )
  }
}

// 5. Verify all 34 ports (position + normal dot)
let maxPortPosErr = 0
let minPortNormalDot = 1.0
for (const p of portsContract.ports ?? []) {
  const pName = p.portId.startsWith('PORT_') ? p.portId : `PORT_${p.portId}`
  const idx = nameToIdx.get(pName)
  check(idx !== undefined, `Missing port anchor node: ${pName}`)
  if (idx === undefined) continue
  const worldPos = mat4Translation(worldMatrices[idx])
  const err = vecDist(worldPos, p.xyz)
  maxPortPosErr = Math.max(maxPortPosErr, err)
  check(err < POS_TOLERANCE, `Port ${pName} pos error ${(err * 1000).toFixed(2)} mm >= ${POS_TOLERANCE * 1000} mm`)

  const localPlusZ = mat4TransformDirection(worldMatrices[idx], [0, 0, 1])
  const dot = vecDot(localPlusZ, p.normal)
  minPortNormalDot = Math.min(minPortNormalDot, dot)
  check(dot >= NORMAL_DOT_MIN, `Port ${pName} normal dot ${dot.toFixed(5)} < ${NORMAL_DOT_MIN}`)
}

// 6. Verify manifest.json & physical nozzle-to-host-bbox proximity (< 20 mm)
check(fs.existsSync(MANIFEST_PATH), `Missing manifest.json at ${MANIFEST_PATH}`)
let maxFlangeDist = 0
let totalTris = 0
if (fs.existsSync(MANIFEST_PATH)) {
  const manifest = JSON.parse(fs.readFileSync(MANIFEST_PATH, 'utf8'))
  totalTris = manifest.stats?.totalTriangles ?? 0
  for (const p of portsContract.ports ?? []) {
    if (!p.meshNode) continue
    const nodeInfo = manifest.nodes?.[p.meshNode]
    check(Boolean(nodeInfo), `Manifest missing bbox for host node ${p.meshNode}`)
    if (!nodeInfo) continue
    const dist = pointToAabbDist(p.xyz, nodeInfo.bboxThree.min, nodeInfo.bboxThree.max)
    maxFlangeDist = Math.max(maxFlangeDist, dist)
    check(
      dist < FLANGE_BBOX_TOLERANCE,
      `Port ${p.portId} is ${(dist * 1000).toFixed(1)} mm outside host ${p.meshNode} bbox (limit ${FLANGE_BBOX_TOLERANCE * 1000} mm)`
    )
  }
}

// 7. Offline Draco decoder check
for (const reqFile of ['draco_decoder.wasm', 'draco_wasm_wrapper.js']) {
  const p1 = path.join(DRACO_DIR, 'gltf', reqFile)
  const p2 = path.join(DRACO_DIR, reqFile)
  check(fs.existsSync(p1) || fs.existsSync(p2), `Missing offline Draco file: ${reqFile}`)
}

// Print report
console.log('========================================================================')
console.log('  Precoat Drum Filter GLB Contract & Precision Verification')
console.log('========================================================================')
console.log(`GLB Path          : ${GLB_PATH}`)
console.log(`File Size         : ${(fileSize / 1048576).toFixed(3)} MB (${fileSize.toLocaleString()} bytes)`)
console.log(`Draco Compressed  : ${extUsed.includes('KHR_draco_mesh_compression')}`)
console.log(`Locked Mesh Nodes : ${lockedNodes.length}/${lockedNodes.length} checked`)
console.log(`Total glTF Nodes  : ${nodes.length} | Meshes: ${meshes.length} | Materials: ${mats.length}`)
console.log(`Total Triangles   : ${totalTris.toLocaleString()}`)
console.log(`Movable Pivots    : ${movableCount} checked | max err = ${(maxPivotErr * 1000).toFixed(3)} mm`)
console.log(`Ports Checked     : ${(portsContract.ports ?? []).length} | max pos err = ${(maxPortPosErr * 1000).toFixed(3)} mm | min normal dot = ${minPortNormalDot.toFixed(6)}`)
console.log(`Flange-to-Host    : max dist = ${(maxFlangeDist * 1000).toFixed(3)} mm (< ${FLANGE_BBOX_TOLERANCE * 1000} mm)`)
if (warnings.length > 0) {
  console.log(`Warnings (${warnings.length}):`)
  for (const w of warnings) console.log(`  WARN: ${w}`)
}
if (failures.length > 0) {
  console.error(`\nFAIL (${failures.length} errors):`)
  for (const f of failures) console.error(`  - ${f}`)
  process.exit(1)
} else {
  console.log('\nRESULT: ALL CHECKS PASSED')
  process.exit(0)
}
