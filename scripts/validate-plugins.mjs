import fs from 'node:fs'
import path from 'node:path'

const VALID_BUILTIN_TOOLS = new Set([
  'read_file',
  'edit_file',
  'write_file',
  'run_command',
  'manage_task',
  'search_web',
  'ask_question',
  'invoke_subagent',
  'define_subagent',
  'manage_subagents',
  'send_message',
  'schedule',
  'run_workflow',
  'search_marketplace',
  'call_mcp_tool',
  'list_resources',
  'read_resource',
  'list_plugin_accounts',
])

const VALID_TRIGGERS = new Set(['always_on', 'glob', 'model_decision', 'manual'])
const KEBAB_RE = /^[a-z0-9]+(-[a-z0-9]+)*$/
const STALE_TERMS = [
  '.agents/skills/',
  'ngoalong-team',
  'ngoalong-assets',
  'blender-artist',
  'produce-character-asset',
  'model-3d-character',
  '3d-artist',
]

const root = process.cwd()
const errors = []

function fail(msg) {
  errors.push(msg)
}

function parseFrontmatter(text) {
  const m = text.match(/^---\r?\n([\s\S]*?)\r?\n---(?:\r?\n|$)/)
  if (!m) return null
  const fm = {}
  const lines = m[1].split(/\r?\n/)
  let currentKey = null
  for (const line of lines) {
    if (!line.trim() || line.trim().startsWith('#')) continue
    const itemMatch = line.match(/^\s*-\s+(.*)$/)
    if (itemMatch && currentKey) {
      if (!Array.isArray(fm[currentKey])) fm[currentKey] = []
      fm[currentKey].push(itemMatch[1].trim().replace(/^["']|["']$/g, ''))
      continue
    }
    const kvMatch = line.match(/^([A-Za-z0-9_-]+):\s*(.*)$/)
    if (kvMatch) {
      currentKey = kvMatch[1]
      const val = kvMatch[2].trim()
      if (val === '') {
        fm[currentKey] = []
      } else if (val.startsWith('[') && val.endsWith(']')) {
        fm[currentKey] = val
          .slice(1, -1)
          .split(',')
          .map((s) => s.trim().replace(/^["']|["']$/g, ''))
          .filter(Boolean)
      } else {
        fm[currentKey] = val.replace(/^["']|["']$/g, '')
      }
    }
  }
  return fm
}

function walkMd(dir) {
  const out = []
  if (!fs.existsSync(dir)) return out
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name)
    if (entry.isDirectory()) out.push(...walkMd(full))
    else if (entry.name.endsWith('.md')) out.push(full)
  }
  return out
}

function rel(p) {
  return path.relative(root, p)
}

const pluginsDir = path.join(root, '.agents', 'plugins')
if (!fs.existsSync(pluginsDir)) {
  fail('Missing .agents/plugins directory')
} else {
  for (const entry of fs.readdirSync(pluginsDir, { withFileTypes: true })) {
    if (!entry.isDirectory()) continue
    const pDir = path.join(pluginsDir, entry.name)
    const manifestPath = path.join(pDir, 'plugin.json')
    if (!fs.existsSync(manifestPath)) {
      fail(`${rel(pDir)}: missing plugin.json`)
      continue
    }
    let manifest
    try {
      manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8'))
    } catch (err) {
      fail(`${rel(manifestPath)}: invalid JSON (${String(err)})`)
      continue
    }
    if (!manifest.name || !KEBAB_RE.test(manifest.name)) {
      fail(`${rel(manifestPath)}: invalid or missing kebab-case "name"`)
    }
    if (manifest.name !== entry.name) {
      fail(`${rel(manifestPath)}: name "${manifest.name}" != directory "${entry.name}"`)
    }
    for (const key of ['$schema', 'version', 'description', 'logo']) {
      if (typeof manifest[key] !== 'string' || !manifest[key].trim()) {
        fail(`${rel(manifestPath)}: missing string field "${key}"`)
      }
    }
    if (manifest.logo && !fs.existsSync(path.join(pDir, manifest.logo))) {
      fail(`${rel(manifestPath)}: logo not found at "${manifest.logo}"`)
    }
    if (
      !Array.isArray(manifest.suggestedPrompts) ||
      manifest.suggestedPrompts.length < 1 ||
      manifest.suggestedPrompts.length > 3 ||
      !manifest.suggestedPrompts.every((p) => typeof p === 'string' && p.trim().length > 0)
    ) {
      fail(`${rel(manifestPath)}: suggestedPrompts must have 1-3 non-empty strings`)
    }

    // Validate skills
    const skillsDir = path.join(pDir, 'skills')
    if (fs.existsSync(skillsDir)) {
      for (const sEntry of fs.readdirSync(skillsDir, { withFileTypes: true })) {
        if (!sEntry.isDirectory()) continue
        const skillMd = path.join(skillsDir, sEntry.name, 'SKILL.md')
        if (!fs.existsSync(skillMd)) {
          fail(`${rel(path.join(skillsDir, sEntry.name))}: missing SKILL.md`)
          continue
        }
        const fm = parseFrontmatter(fs.readFileSync(skillMd, 'utf8'))
        if (!fm) {
          fail(`${rel(skillMd)}: missing YAML frontmatter`)
          continue
        }
        if (fm.name !== sEntry.name) {
          fail(`${rel(skillMd)}: frontmatter name "${String(fm.name)}" != folder "${sEntry.name}"`)
        }
        if (typeof fm.description !== 'string' || !fm.description.trim()) {
          fail(`${rel(skillMd)}: missing non-empty description`)
        }
      }
    }

    // Validate agents
    const agentsDir = path.join(pDir, 'agents')
    if (fs.existsSync(agentsDir)) {
      for (const aEntry of fs.readdirSync(agentsDir, { withFileTypes: true })) {
        if (!aEntry.isFile() || !aEntry.name.endsWith('.md')) continue
        const agentMd = path.join(agentsDir, aEntry.name)
        const expectedName = aEntry.name.slice(0, -3)
        const fm = parseFrontmatter(fs.readFileSync(agentMd, 'utf8'))
        if (!fm) {
          fail(`${rel(agentMd)}: missing YAML frontmatter`)
          continue
        }
        if (fm.name !== expectedName) {
          fail(`${rel(agentMd)}: frontmatter name "${String(fm.name)}" != file "${expectedName}"`)
        }
        if (typeof fm.description !== 'string' || !fm.description.trim()) {
          fail(`${rel(agentMd)}: missing non-empty description`)
        }
        if (Array.isArray(fm.tools)) {
          for (const tool of fm.tools) {
            if (!VALID_BUILTIN_TOOLS.has(tool)) {
              fail(`${rel(agentMd)}: invalid/unmapped tool name "${tool}"`)
            }
          }
        }
        if (Array.isArray(fm.skills)) {
          for (const sk of fm.skills) {
            const target = path.resolve(agentsDir, sk)
            if (!fs.existsSync(target)) {
              fail(`${rel(agentMd)}: missing declared skill path "${sk}"`)
            }
          }
        }
      }
    }

    // Validate rules
    const rulesDir = path.join(pDir, 'rules')
    if (fs.existsSync(rulesDir)) {
      for (const rEntry of fs.readdirSync(rulesDir, { withFileTypes: true })) {
        if (!rEntry.isFile() || !rEntry.name.endsWith('.md')) continue
        const ruleMd = path.join(rulesDir, rEntry.name)
        const fm = parseFrontmatter(fs.readFileSync(ruleMd, 'utf8'))
        if (!fm || typeof fm.trigger !== 'string' || !VALID_TRIGGERS.has(fm.trigger)) {
          fail(`${rel(ruleMd)}: missing or invalid trigger`)
          continue
        }
        if (fm.trigger === 'glob') {
          if (typeof fm.globs !== 'string' || !fm.globs.trim()) {
            fail(`${rel(ruleMd)}: trigger "glob" requires non-empty string globs`)
          }
        }
      }
    }

    // Validate hooks.json
    const hooksPath = path.join(pDir, 'hooks.json')
    if (fs.existsSync(hooksPath)) {
      let hooks
      try {
        hooks = JSON.parse(fs.readFileSync(hooksPath, 'utf8'))
      } catch (err) {
        fail(`${rel(hooksPath)}: invalid JSON (${String(err)})`)
        continue
      }
      for (const [hookName, spec] of Object.entries(hooks)) {
        if (!spec || typeof spec !== 'object') continue
        for (const [event, entries] of Object.entries(spec)) {
          if (event === 'enabled' || !Array.isArray(entries)) continue
          for (const item of entries) {
            const list = Array.isArray(item.hooks) ? item.hooks : [item]
            for (const h of list) {
              if (typeof h?.command === 'string' && h.command.startsWith('./')) {
                const scriptRel = h.command.split(/\s+/)[0]
                const scriptPath = path.resolve(pDir, scriptRel)
                if (!fs.existsSync(scriptPath)) {
                  fail(`${rel(hooksPath)} (${hookName}): missing script "${scriptRel}"`)
                } else {
                  const mode = fs.statSync(scriptPath).mode
                  if ((mode & 0o111) === 0) {
                    fail(`${rel(hooksPath)} (${hookName}): script not executable "${scriptRel}"`)
                  }
                }
              }
            }
          }
        }
      }
    }
  }
}

// Check stale refs and relative markdown links
const docFiles = [path.join(root, 'AGENTS.md'), path.join(root, 'README.md')]
const teamDoc = path.join(root, 'docs', 'AGENT_TEAM.md')
if (fs.existsSync(teamDoc)) docFiles.push(teamDoc)
docFiles.push(...walkMd(pluginsDir))

for (const md of docFiles) {
  if (!fs.existsSync(md)) continue
  const text = fs.readFileSync(md, 'utf8')
  for (const term of STALE_TERMS) {
    if (text.includes(term)) {
      fail(`${rel(md)}: stale reference "${term}"`)
    }
  }
  const linkRe = /\]\(([^)#\s]+)(?:#[^)]+)?\)/g
  let match
  while ((match = linkRe.exec(text)) !== null) {
    const target = match[1]
    if (
      target.startsWith('http://') ||
      target.startsWith('https://') ||
      target.startsWith('mailto:') ||
      target.startsWith('file://') ||
      target.startsWith('customization://')
    ) {
      continue
    }
    const resolved = path.resolve(path.dirname(md), target)
    if (!fs.existsSync(resolved)) {
      fail(`${rel(md)}: broken relative link "${target}"`)
    }
  }
}

if (errors.length > 0) {
  console.error('Plugin validation failed:\n' + errors.map((e) => `  - ${e}`).join('\n'))
  process.exit(1)
}

console.log(`Validated ${docFiles.length} markdown file(s) and all plugin bundles cleanly.`)
