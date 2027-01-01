import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs'
import { appendFileSync, writeFileSync } from 'node:fs'
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import path from 'node:path'
import os from 'node:os'

const CACHE = 'node_modules/.cache/mootant'

/**
 * Files that every cached verdict depends on.
 */
const SHARED_FILES = [
  'package.json',
  'pnpm-lock.yaml',
  'node_modules/.pnpm/lock.yaml',
  'tsconfig.json',
  'vite.config.ts',
  'vitest.config.ts',
  'mootant-0.7.0.tgz',
]

let sha256 = content => createHash('sha256').update(content).digest('hex')

let listCache = () =>
  existsSync(CACHE) ?
    readdirSync(CACHE).map(name => {
      let file = path.join(CACHE, name)
      return {
        hash: sha256(readFileSync(file)),
        size: statSync(file).size,
        name,
      }
    })
  : []

/**
 * Writes what the cache keys may depend on. Values are published only for
 * variables of GitHub Actions and the runner image, others as hashes.
 */
function writeInputs(target) {
  let isPublic = name =>
    /^(?:CI|HCA_|SGX_|npm_|PNPM_|GITHUB_|RUNNER_|Image|PATH$|LANG$|LC_)/u.test(
      name,
    ) && !/TOKEN|SECRET|PASSWORD|KEY/u.test(name)
  let environment = Object.fromEntries(
    Object.entries(process.env)
      .toSorted(([left], [right]) => (left < right ? -1 : 1))
      .map(([name, value]) => [
        name,
        { hash: sha256(value), ...(isPublic(name) && { value }) },
      ]),
  )
  let git = (...options) =>
    execFileSync('git', options, { encoding: 'utf8' }).trim()
  writeFileSync(
    target,
    JSON.stringify(
      {
        machine: {
          parallelism: os.availableParallelism(),
          model: os.cpus()[0]?.model,
          kernel: os.release(),
          node: process.version,
          root: process.cwd(),
        },
        files: Object.fromEntries(
          SHARED_FILES.map(file => [
            file,
            existsSync(file) ? sha256(readFileSync(file)) : null,
          ]),
        ),
        commit: git('rev-parse', 'HEAD'),
        tree: git('ls-tree', '-r', 'HEAD').split('\n'),
        cache: listCache(),
        environment,
      },
      null,
      2,
    ),
  )
}

/**
 * Writes the summary of the job.
 */
function writeSummary(directory, mode, restored) {
  let read = name => {
    let file = path.join(directory, name)
    return existsSync(file) ? readFileSync(file, 'utf8') : ''
  }
  let inputs = JSON.parse(read('inputs.json') || '{}')
  let text = read('report.json')
  let summary = text === '' ? {} : JSON.parse(text).summary
  let size = (inputs.cache ?? []).reduce((total, file) => total + file.size, 0)
  let rows = [
    ['Restored cache', restored === '' ? 'none' : `\`${restored}\``],
    ['Size of the restored cache', `${(size / 1024).toFixed(0)} KiB`],
    ['Time', `${read('seconds.txt').trim()} s`],
    ['totalCached', summary.totalCached],
    ['totalMutants', summary.totalMutants],
    ['runs', `\`${JSON.stringify(summary.runs)}\``],
    ['Score', summary.score],
    ['Exit code', read('status.txt').trim()],
    [
      'Machine',
      `${inputs.machine?.model}, ${inputs.machine?.parallelism} cores`,
    ],
  ]
  let notes = read('stderr.txt')
    .split('\n')
    .filter(line => /dry run|cache/iu.test(line))
  appendFileSync(
    process.env.GITHUB_STEP_SUMMARY,
    [
      `### Mootant, mode \`${mode}\``,
      '',
      '| | |',
      '| - | - |',
      ...rows.map(([name, value]) => `| ${name} | ${value} |`),
      '',
      '```text',
      ...notes,
      '```',
      '',
    ].join('\n'),
  )
}

let [command, ...rest] = process.argv.slice(2)
if (command === 'inputs') {
  writeInputs(...rest)
} else {
  writeSummary(...rest)
}
