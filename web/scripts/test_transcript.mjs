import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { normalizeTranscript } from '../src/lib/transcript.ts'

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const casesPath = path.resolve(__dirname, '../../eval/number_cases.jsonl')

const content = fs.readFileSync(casesPath, 'utf-8')
const lines = content.split('\n').filter((l) => l.trim())

let failed = 0
for (const line of lines) {
  const row = JSON.parse(line)
  const got = normalizeTranscript(row.input)
  if (got !== row.expected) {
    console.error(`FAIL: ${row.input} -> got '${got}', expected '${row.expected}'`)
    failed++
  }
}

if (failed === 0) {
  console.log(`ALL ${lines.length} JS/TS CASES PASSED!`)
} else {
  console.error(`${failed} CASES FAILED!`)
  process.exit(1)
}
