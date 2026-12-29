import { spawnSync } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const PROJECT_ROOT = path.resolve(__dirname, '..')
const REPORT_PATH = path.join(PROJECT_ROOT, 'docs', 'acceptance-report.json')
const IS_WIN = process.platform === 'win32'

function runStep(id, name, command, args) {
  const startedAt = new Date().toISOString()
  const t0 = Date.now()
  const res = spawnSync(command, args, {
    cwd: PROJECT_ROOT,
    encoding: 'utf8',
    shell: IS_WIN && command.endsWith('.cmd'),
  })
  const durationMs = Date.now() - t0
  const stdout = (res.stdout || '').trim()
  const stderr = (res.stderr || '').trim()
  const exitCode = res.status ?? (res.error ? 1 : 0)
  const passed = exitCode === 0

  return {
    id,
    name,
    command: [command, ...args].join(' '),
    startedAt,
    durationMs,
    exitCode,
    status: passed ? 'PASS' : 'FAIL',
    outputSummary: (stdout || stderr).split(/\r?\n/).slice(-12).join('\n'),
  }
}

function main() {
  const npmCmd = IS_WIN ? 'npm.cmd' : 'npm'
  const npxCmd = IS_WIN ? 'npx.cmd' : 'npx'

  const steps = []
  steps.push(runStep('V08-GLB', 'GLB 与端口契约校验 (scripts/verify_glb.mjs)', 'node', ['scripts/verify_glb.mjs']))
  steps.push(runStep('TYPECHECK', 'TypeScript 全仓类型检查 (vue-tsc --noEmit)', npmCmd, ['run', 'typecheck']))
  steps.push(runStep('BUILD', '离线分包生产构建 (vite build)', npmCmd, ['run', 'build']))
  steps.push(
    runStep('VITEST', '工艺与工程自动化验收测试 (V01-V07, V09)', npxCmd, [
      'vitest',
      'run',
      '--reporter=json',
      '--outputFile=docs/.vitest-last.json',
    ]),
  )

  let vitestSummary = null
  const vitestJsonPath = path.join(PROJECT_ROOT, 'docs', '.vitest-last.json')
  if (fs.existsSync(vitestJsonPath)) {
    try {
      const raw = JSON.parse(fs.readFileSync(vitestJsonPath, 'utf8'))
      vitestSummary = {
        numTotalTestSuites: raw.numTotalTestSuites,
        numPassedTestSuites: raw.numPassedTestSuites,
        numTotalTests: raw.numTotalTests,
        numPassedTests: raw.numPassedTests,
        numFailedTests: raw.numFailedTests,
        assertions: (raw.testResults || []).flatMap((file) =>
          (file.assertionResults || []).map((a) => ({
            file: path.relative(PROJECT_ROOT, file.name),
            title: a.fullName || a.title,
            status: a.status,
            durationMs: a.duration ?? 0,
          })),
        ),
      }
      fs.unlinkSync(vitestJsonPath)
    } catch {
      vitestSummary = null
    }
  }

  // Merge optional V10 browser verification summary if present
  let v10Browser = {
    id: 'V10',
    status: 'UNVERIFIED',
    note: '未在此 CLI 阶段运行无头浏览器 V10，请执行实机浏览器回归更新该项。',
  }
  const v10Path = path.join(PROJECT_ROOT, 'docs', '.v10-browser-last.json')
  if (fs.existsSync(v10Path)) {
    try {
      v10Browser = JSON.parse(fs.readFileSync(v10Path, 'utf8'))
    } catch {
      // keep UNVERIFIED
    }
  }

  const allCliPassed = steps.every((s) => s.status === 'PASS')
  const report = {
    schemaVersion: 1,
    project: 'deacidification-pilot-twin',
    generatedAt: new Date().toISOString(),
    overallStatus:
      allCliPassed && v10Browser.status === 'PASS'
        ? 'PASS'
        : allCliPassed && v10Browser.status === 'UNVERIFIED'
          ? 'PARTIAL_CLI_PASS'
          : 'FAIL',
    cliGatesPassed: allCliPassed,
    steps,
    vitestSummary,
    v10Browser,
  }

  fs.mkdirSync(path.dirname(REPORT_PATH), { recursive: true })
  fs.writeFileSync(REPORT_PATH, JSON.stringify(report, null, 2) + '\n', 'utf8')

  console.log('=== Acceptance Verification Summary (verify:all) ===')
  for (const s of steps) {
    console.log(`[${s.status}] ${s.id}: ${s.name} (${s.durationMs} ms, exit=${s.exitCode})`)
  }
  console.log(`[${v10Browser.status}] V10: Headless Browser & Offline Preview Check`)
  console.log(`Report written: ${path.relative(PROJECT_ROOT, REPORT_PATH)}`)

  if (!allCliPassed) {
    process.exit(1)
  }
}

main()
