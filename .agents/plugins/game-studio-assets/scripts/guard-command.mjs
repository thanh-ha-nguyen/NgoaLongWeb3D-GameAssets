#!/usr/bin/env node
import fs from 'node:fs'

function readStdin() {
  try {
    return fs.readFileSync(0, 'utf8')
  } catch {
    return ''
  }
}

function respond(decision, reason) {
  process.stdout.write(JSON.stringify({ decision, reason }) + '\n')
  process.exit(0)
}

const raw = readStdin().trim()
if (!raw) {
  process.stdout.write('{}\n')
  process.exit(0)
}

let payload
try {
  payload = JSON.parse(raw)
} catch {
  process.stdout.write('{}\n')
  process.exit(0)
}

const cmd = String(payload?.toolCall?.args?.CommandLine ?? '')

if (/\bgit\s+(commit|push)\b[^\n;&|]*--no-verify\b/.test(cmd)) {
  respond('deny', 'Blocked: --no-verify is forbidden.')
}

if (/\bgit\s+push\b[^\n;&|]*(\s-f(\s|$)|--force(?:-with-lease)?\b)/.test(cmd)) {
  respond('deny', 'Blocked: force-pushing is forbidden.')
}

if (/\bgit\s+add\b[^\n;&|]*\.(glb|blend)\b/i.test(cmd)) {
  respond(
    'deny',
    'Blocked: do not stage .glb or .blend binaries in Git. Upload them to Google Drive instead.',
  )
}

if (/\bgdrive\s+mutate\s+share\b[^\n;&|]*--type\s+anyone\b/.test(cmd)) {
  respond(
    'ask',
    'Confirm before widening Google Drive sharing to anyone (default is Restricted / Private).',
  )
}

process.stdout.write('{}\n')
