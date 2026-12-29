#!/usr/bin/env node
/**
 * Pure-Node glTF 2.0 (.glb) Contract & Geometry Verification Gate (R01)
 *
 * Verifies:
 *   1. GLB binary container integrity, Draco compression, size < 15 MB, valid refs
 *   2. Zero negative/unapplied scales across all glTF nodes
 *   3. All 8 UNIT_* root nodes world coordinates vs contracts/equipment-tree.json (< 0.005 m)
 *   4. All 23 PORT_* empty nodes world coordinates (< 0.005 m) & local +Z normal dot (> 0.999)
 *   5. All contract sub-nodes exist independently (R-201 4-layer split + neutral EXPLODE_TOP_R201
 *      with layer === null & 5 children, S-301/S-302 cutaway/sight/internals, all MOV_* pivots)
 *   6. Local offline Draco decoder files in public/draco/ and manifest.json present
 */

import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const __filename = fileURLToPath(import.meta.url)
const __dirname = path.dirname(__filename)
const REPO_ROOT = path.resolve(__dirname, '..')

const GLB_PATH = process.argv[2]
  ? path.resolve(process.argv[2])
  : path.join(REPO_ROOT, 'public', 'models', 'reactor_pilot_100l.glb')
const MANIFEST_PATH = path.join(REPO_ROOT, 'public', 'models', 'manifest.json')
const TREE_PATH = path.join(REPO_ROOT, 'docs', 'prompts', 'contracts', 'equipment-tree.json')
const PORTS_PATH = path.join(REPO_ROOT, 'docs', 'prompts', 'contracts', 'ports.json')
const DRACO_DIR = path.join(REPO_ROOT, 'public', 'draco')

const MAX_GLB_BYTES = 15 * 1024 * 1024
const POS_TOLERANCE = 0.005
const NORMAL_DOT_MIN = 0.999

// ---------------------------------------------------------------------------
// Minimal 4x4 Column-Major Matrix & Quaternion Math (glTF 2.0 spec)
// ---------------------------------------------------------------------------
function mat4Identity() {
  return [
    1, 0, 0, 0,
    0, 1, 0, 0,
    0, 0, 1, 0,
    0, 0, 0, 1,
  ]
}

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
  if (Array.isArray(node.matrix) && node.matrix.length === 16) {
    return node.matrix.slice()
  }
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

// ---------------------------------------------------------------------------
// Parse GLB Binary
// ---------------------------------------------------------------------------
function parseGlb(filePath) {
  const buf = fs.readFileSync(filePath)
  if (buf.length < 20) throw new Error(`GLB too small: ${buf.length} bytes`)

  const magic = buf.toString('ascii', 0, 4)
  const version = buf.readUInt32LE(4)
  const totalLen = buf.readUInt32LE(8)
  if (magic !== 'glTF') throw new Error(`Invalid GLB magic: ${magic}`)
  if (version !== 2) throw new Error(`Unsupported glTF version: ${version}`)
  if (totalLen !== buf.length) {
    throw new Error(`GLB length mismatch: header=${totalLen}, actual=${buf.length}`)
  }

  let offset = 12
  let gltf = null
  let binChunkLen = 0
  while (offset + 8 <= buf.length) {
    const chunkLen = buf.readUInt32LE(offset)
    const chunkType = buf.readUInt32LE(offset + 4)
    const dataStart = offset + 8
    const dataEnd = dataStart + chunkLen
    if (dataEnd > buf.length) throw new Error(`Chunk overflows file at offset ${offset}`)
    if (chunkType === 0x4e4f534a) {
      gltf = JSON.parse(buf.toString('utf8', dataStart, dataEnd))
    } else if (chunkType === 0x004e4942) {
      binChunkLen = chunkLen
    }
    offset = dataEnd
  }
  if (!gltf) throw new Error('Missing JSON chunk in GLB')
  return { gltf, fileSize: buf.length, binChunkLen }
}

// ---------------------------------------------------------------------------
// Main Verification
// ---------------------------------------------------------------------------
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

// 1. File size & Draco & Material references
check(fileSize > 0 && fileSize < MAX_GLB_BYTES, `GLB size ${(fileSize / 1048576).toFixed(2)} MB exceeds 15 MB limit`)
check(binChunkLen > 0, 'GLB BIN chunk is empty')
const extUsed = gltf.extensionsUsed ?? []
check(extUsed.includes('KHR_draco_mesh_compression'), 'Missing KHR_draco_mesh_compression in extensionsUsed')

const mats = gltf.materials ?? []
const meshes = gltf.meshes ?? []
for (let mi = 0; mi < meshes.length; mi++) {
  for (const prim of meshes[mi].primitives ?? []) {
    if (prim.material !== undefined) {
      check(prim.material >= 0 && prim.material < mats.length, `Mesh[${mi}] invalid material index ${prim.material}`)
    }
  }
}
for (const img of gltf.images ?? []) {
  if (img.uri && /^https?:\/\//i.test(img.uri)) {
    failures.push(`External HTTP image URI forbidden: ${img.uri}`)
  }
}

// 2. Build node index, parent map, and world matrices
const nodes = gltf.nodes ?? []
const nameToIdx = new Map()
const parentMap = new Map()
for (let i = 0; i < nodes.length; i++) {
  const n = nodes[i]
  if (n.name) {
    if (nameToIdx.has(n.name)) {
      failures.push(`Duplicate glTF node name: ${n.name}`)
    }
    nameToIdx.set(n.name, i)
  }
  for (const ch of n.children ?? []) {
    parentMap.set(ch, i)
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

// 3. Zero negative scales & scale == [1, 1, 1]
let badScaleCount = 0
for (let i = 0; i < nodes.length; i++) {
  const n = nodes[i]
  if (n.scale) {
    const [sx, sy, sz] = n.scale
    if (sx < 0 || sy < 0 || sz < 0 || Math.abs(sx - 1) > 1e-4 || Math.abs(sy - 1) > 1e-4 || Math.abs(sz - 1) > 1e-4) {
      badScaleCount++
      failures.push(`Node ${n.name ?? i} has non-unit/negative scale: [${n.scale.join(', ')}]`)
    }
  }
}

// 4. Verify 8 UNIT_* root nodes
let maxUnitErr = 0
for (const u of tree.units) {
  const idx = nameToIdx.get(u.rootNode)
  check(idx !== undefined, `Missing UNIT root node: ${u.rootNode}`)
  if (idx === undefined) continue
  const worldPos = mat4Translation(worldMatrices[idx])
  const err = vecDist(worldPos, u.originThree)
  maxUnitErr = Math.max(maxUnitErr, err)
  check(
    err < POS_TOLERANCE,
    `UNIT ${u.rootNode} position error ${err.toFixed(5)} m >= ${POS_TOLERANCE} m (got [${worldPos.map((v) => v.toFixed(4)).join(', ')}], expected [${u.originThree.join(', ')}])`,
  )
  const extras = nodes[idx].extras ?? {}
  check(extras.equipmentId === u.equipmentId, `UNIT ${u.rootNode} extras.equipmentId mismatch: ${extras.equipmentId}`)

  // Verify every listed child node in equipment-tree.json exists independently
  const childBuckets = ['shell', 'jacket', 'liquid', 'internals', 'instruments', 'ports']
  for (const bucket of childBuckets) {
    for (const childName of u.children[bucket] ?? []) {
      const cIdx = nameToIdx.get(childName)
      check(cIdx !== undefined, `Missing contract node ${childName} (under ${u.rootNode}.${bucket})`)
      if (cIdx !== undefined && bucket !== 'ports') {
        const cExtras = nodes[cIdx].extras ?? {}
        check(
          cExtras.equipmentId === u.equipmentId,
          `Node ${childName} extras.equipmentId=${cExtras.equipmentId}, expected ${u.equipmentId}`,
        )
        check(
          cExtras.layer === bucket,
          `Node ${childName} extras.layer=${cExtras.layer}, expected ${bucket}`,
        )
      }
    }
  }

  // Verify movables pivotLocal & movableAxis
  for (const mov of u.children.movables ?? []) {
    const mIdx = nameToIdx.get(mov.node)
    check(mIdx !== undefined, `Missing movable node: ${mov.node}`)
    if (mIdx === undefined) continue
    const mExtras = nodes[mIdx].extras ?? {}
    check(
      mExtras.movableAxis === mov.axis,
      `Movable ${mov.node} extras.movableAxis=${mExtras.movableAxis}, expected ${mov.axis}`,
    )
    if (mov.pivotLocal) {
      const mWorld = mat4Translation(worldMatrices[mIdx])
      const expectedWorld = [
        u.originThree[0] + mov.pivotLocal[0],
        u.originThree[1] + mov.pivotLocal[1],
        u.originThree[2] + mov.pivotLocal[2],
      ]
      const pErr = vecDist(mWorld, expectedWorld)
      check(
        pErr < POS_TOLERANCE,
        `Movable ${mov.node} pivot error ${pErr.toFixed(5)} m >= ${POS_TOLERANCE} m`,
      )
    }
  }

  // Verify R-201 explodeSpec neutral parent container
  if (u.explodeSpec) {
    const topName = u.explodeSpec.topGroupNode
    const tIdx = nameToIdx.get(topName)
    check(tIdx !== undefined, `Missing explode top group: ${topName}`)
    if (tIdx !== undefined) {
      const tNode = nodes[tIdx]
      const tExtras = tNode.extras ?? {}
      check(tNode.mesh === undefined, `${topName} must be a neutral transform Empty (not a merged mesh)`)
      check(
        Object.prototype.hasOwnProperty.call(tExtras, 'layer') && tExtras.layer === null,
        `${topName} extras.layer must explicitly be null (got ${JSON.stringify(tExtras.layer)})`,
      )
      const actualChildNames = (tNode.children ?? []).map((ci) => nodes[ci]?.name)
      for (const reqChild of u.explodeSpec.topGroupChildren) {
        check(
          actualChildNames.includes(reqChild),
          `${topName} missing required child ${reqChild} (actual children: ${actualChildNames.join(', ')})`,
        )
      }
    }
  }
}

// 5. Verify Skid & Platform nodes
const skidRootIdx = nameToIdx.get(tree.skidAndPlatform.rootNode)
check(skidRootIdx !== undefined, `Missing ${tree.skidAndPlatform.rootNode}`)
for (const part of tree.skidAndPlatform.parts) {
  const pIdx = nameToIdx.get(part)
  check(pIdx !== undefined, `Missing skid/platform part: ${part}`)
  if (pIdx !== undefined) {
    check(nodes[pIdx].extras?.nonPickable === true, `Skid/platform part ${part} should have extras.nonPickable === true`)
  }
}

// 6. Verify all 23 PORT_* empty nodes (world position & local +Z normal)
let maxPortPosErr = 0
let minPortNormalDot = 1
for (const p of portsContract.ports) {
  const pName = `PORT_${p.portId}`
  const idx = nameToIdx.get(pName)
  check(idx !== undefined, `Missing PORT node: ${pName}`)
  if (idx === undefined) continue
  const pNode = nodes[idx]
  check(pNode.mesh === undefined, `${pName} must be an Empty anchor (no mesh)`)

  const worldPos = mat4Translation(worldMatrices[idx])
  const posErr = vecDist(worldPos, p.xyz)
  maxPortPosErr = Math.max(maxPortPosErr, posErr)
  check(
    posErr < POS_TOLERANCE,
    `PORT ${pName} position error ${posErr.toFixed(5)} m >= ${POS_TOLERANCE} m (got [${worldPos.map((v) => v.toFixed(4)).join(', ')}], expected [${p.xyz.join(', ')}])`,
  )

  const worldPlusZ = mat4TransformDirection(worldMatrices[idx], [0, 0, 1])
  const dot = vecDot(worldPlusZ, p.normal)
  minPortNormalDot = Math.min(minPortNormalDot, dot)
  check(
    dot > NORMAL_DOT_MIN,
    `PORT ${pName} normal dot=${dot.toFixed(6)} <= ${NORMAL_DOT_MIN} (got [${worldPlusZ.map((v) => v.toFixed(4)).join(', ')}], expected [${p.normal.join(', ')}])`,
  )

  const extras = pNode.extras ?? {}
  check(extras.portId === p.portId, `PORT ${pName} extras.portId=${extras.portId}`)
  check(extras.equipmentId === p.equipmentId, `PORT ${pName} extras.equipmentId=${extras.equipmentId}`)
}

// 7. Verify local offline Draco decoder files & manifest.json
for (const f of ['draco_decoder.wasm', 'draco_wasm_wrapper.js', 'draco_decoder.js']) {
  const fp = path.join(DRACO_DIR, f)
  check(fs.existsSync(fp) && fs.statSync(fp).size > 0, `Missing offline Draco file: public/draco/${f}`)
}
check(fs.existsSync(MANIFEST_PATH), 'Missing public/models/manifest.json')
if (fs.existsSync(MANIFEST_PATH)) {
  const manifest = JSON.parse(fs.readFileSync(MANIFEST_PATH, 'utf8'))
  check(manifest.outputs?.dracoEnabled === true, 'manifest.json reports dracoEnabled !== true')
  check(manifest.units?.length === 8, `manifest.json units count=${manifest.units?.length}, expected 8`)
  check(manifest.ports?.length === 23, `manifest.json ports count=${manifest.ports?.length}, expected 23`)
}

// ---------------------------------------------------------------------------
// Report
// ---------------------------------------------------------------------------
console.log('=== GLB Contract Verification Summary (R01) ===')
console.log(`GLB Path          : ${path.relative(REPO_ROOT, GLB_PATH)}`)
console.log(`GLB Size          : ${(fileSize / 1048576).toFixed(3)} MB (${fileSize.toLocaleString()} bytes) [limit < 15 MB]`)
console.log(`Draco Compression : ${extUsed.includes('KHR_draco_mesh_compression') ? 'ENABLED' : 'MISSING'}`)
console.log(`Nodes / Meshes    : ${nodes.length} nodes, ${meshes.length} meshes, ${mats.length} materials`)
console.log(`Units Verified    : ${tree.units.length}/8 (max pos err = ${maxUnitErr.toFixed(6)} m < ${POS_TOLERANCE} m)`)
console.log(`Ports Verified    : ${portsContract.ports.length}/23 (max pos err = ${maxPortPosErr.toFixed(6)} m, min normal dot = ${minPortNormalDot.toFixed(6)} > ${NORMAL_DOT_MIN})`)
console.log(`Scale Check       : ${badScaleCount === 0 ? 'ALL [1,1,1], zero negative scales' : `${badScaleCount} invalid`}`)

if (warnings.length > 0) {
  console.log('\nWarnings:')
  for (const w of warnings) console.log(`  [WARN] ${w}`)
}

if (failures.length > 0) {
  console.error(`\nFAILED (${failures.length} error${failures.length === 1 ? '' : 's'}):`)
  for (const err of failures) console.error(`  [FAIL] ${err}`)
  process.exit(1)
}

console.log('\nPASS: All R01 GLB contract, geometry, transform, port normal, and offline Draco checks passed.')
process.exit(0)
