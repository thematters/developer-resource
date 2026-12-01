#!/usr/bin/env node
/**
 * check-links.mjs — link checker for this repo, zero dependencies.
 *
 * This repository's product is links: repositories, community projects, articles,
 * policies and the database docs. There is currently no mechanism that notices when
 * one of them dies, so a dead link stays "documented" until a reader hits it.
 * This script closes that loop and is cheap enough to run on every push.
 *
 * What it checks
 *   - inline / image / autolink URLs in every Markdown file (code blocks are ignored)
 *   - relative links to files and directories in the repo
 *   - `#anchors`, both in the same file and in other Markdown files
 *
 * How failures are classified
 *   dead       404 / 410, DNS failure, connection refused     -> exit 1
 *   unverified 401 / 403 / 429 (bot protection, access wall),
 *              timeouts and 5xx after one retry               -> warning only
 * A timeout says more about the checker's network than about the link, so it does
 * not fail the build; a domain that no longer resolves does.
 *
 * Usage
 *   node tools/check-links.mjs                 # check everything
 *   node tools/check-links.mjs --offline       # local files + anchors only
 *   node tools/check-links.mjs --strict        # warnings fail too
 *   node tools/check-links.mjs --json          # machine-readable report
 *   node tools/check-links.mjs --verbose       # list every checked link
 *   node tools/check-links.mjs --ignore=host.example,https://other.example/x
 *
 * Requires Node 18+ (global fetch). No install step, no package.json.
 */

import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs'
import { dirname, extname, join, relative, resolve, sep } from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..')

/** Directories that never contain hand-written docs. */
const SKIP_DIRS = new Set(['.git', 'node_modules', 'vendor', 'bower', 'diagrams'])

/** Hosts/services that answer bots with 403/429 by design; reported as warnings. */
const SOFT_STATUS = new Set([401, 403, 405, 429, 451, 999])

const args = process.argv.slice(2)
const opt = {
  json: args.includes('--json'),
  strict: args.includes('--strict'),
  offline: args.includes('--offline'),
  verbose: args.includes('--verbose'),
  help: args.includes('--help') || args.includes('-h'),
  timeout: Number(env('LINK_CHECK_TIMEOUT_MS', 15000)),
  concurrency: Number(env('LINK_CHECK_CONCURRENCY', 8)),
  ignore: args
    .filter((a) => a.startsWith('--ignore='))
    .flatMap((a) => a.slice('--ignore='.length).split(','))
    .map((s) => s.trim())
    .filter(Boolean),
}

if (opt.help) {
  const header = readFileSync(fileURLToPath(import.meta.url), 'utf8').split('*/')[0]
  process.stdout.write(
    header
      .replace(/^#![^\n]*\n/, '')
      .replace(/^\s*\/\*\*?/, '')
      .split('\n')
      .map((line) => line.replace(/^\s*\* ?/, ''))
      .join('\n')
      .trim() + '\n',
  )
  process.exit(0)
}

function env(name, fallback) {
  const v = process.env[name]
  return v === undefined || v === '' ? fallback : v
}

// ---------------------------------------------------------------- collecting

/** @returns {string[]} absolute paths of Markdown files to scan */
function collectMarkdown(dir = ROOT, out = []) {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = join(dir, entry.name)
    if (entry.isDirectory()) {
      if (SKIP_DIRS.has(entry.name)) continue
      collectMarkdown(full, out)
    } else if (entry.isFile() && extname(entry.name).toLowerCase() === '.md') {
      out.push(full)
    }
  }
  return out
}

/** Blank out fenced code blocks and inline code, keeping line numbers intact. */
function stripCode(text) {
  return text
    .replace(/^```[\s\S]*?^```/gm, (block) => block.replace(/[^\n]/g, ' '))
    .replace(/`[^`\n]*`/g, (span) => ' '.repeat(span.length))
}

/** GitHub heading slug, good enough for CJK + latin headings. */
function slug(heading) {
  return heading
    .trim()
    .toLowerCase()
    .replace(/[\u{1F300}-\u{1FAFF}\u{2600}-\u{27BF}]/gu, '') // emoji
    .replace(/[^\p{L}\p{N}\s-]/gu, '')
    .replace(/\s+/g, '-')
}

/** @returns {{slugs: Set<string>, text: string}} */
function readHeadingSlugs(file) {
  const text = readFileSync(file, 'utf8')
  const seen = new Map()
  const slugs = new Set()
  for (const line of stripCode(text).split('\n')) {
    const m = /^\s{0,3}#{1,6}\s+(.*?)\s*#*\s*$/.exec(line)
    if (!m) continue
    let s = slug(m[1])
    // GitHub de-duplicates repeated headings with -1, -2, ...
    if (seen.has(s)) {
      const n = seen.get(s) + 1
      seen.set(s, n)
      s = `${s}-${n}`
    } else {
      seen.set(s, 0)
    }
    slugs.add(s)
  }
  return { slugs, text: stripCode(text) }
}

/** @typedef {{file:string, line:number, raw:string, href:string, kind:'external'|'local'|'anchor'|'mailto'}} Link */

/** Extract every link of a Markdown file with its 1-based line number. */
function extractLinks(file) {
  const { text } = readHeadingSlugs(file)
  /** @type {Link[]} */
  const links = []
  const push = (raw, href, line) => {
    const clean = href.trim().replace(/^<|>$/g, '')
    if (!clean) return
    let kind = 'local'
    if (/^#/.test(clean)) kind = 'anchor'
    else if (/^mailto:/i.test(clean)) kind = 'mailto'
    else if (/^[a-z][a-z0-9+.-]*:/i.test(clean) && !/^https?:/i.test(clean)) return // tel:, data:, ipfs:, ...
    else if (/^https?:\/\//i.test(clean)) kind = 'external'
    links.push({ file, line, raw, href: clean, kind })
  }

  const lines = text.split('\n')
  lines.forEach((lineText, i) => {
    const line = i + 1
    // [text](href "title") and ![alt](src)
    const re = /!?\[[^\]]*\]\(\s*(<[^>]+>|[^)\s]+)(?:\s+["'][^"']*["'])?\s*\)/g
    let m
    while ((m = re.exec(lineText)) !== null) push(m[0], m[1], line)
    // <https://example.com>
    const auto = /<(https?:\/\/[^>\s]+)>/g
    while ((m = auto.exec(lineText)) !== null) push(m[0], m[1], line)
  })
  return links
}

// ---------------------------------------------------------------- checking

const UA = 'Mozilla/5.0 (compatible; developer-resource-link-check/1.0; +https://github.com/thematters/developer-resource)'

/** @returns {Promise<{status:number|0, note:string}>} status 0 = network failure */
async function fetchOnce(url, method) {
  const ctrl = new AbortController()
  const timer = setTimeout(() => ctrl.abort(), opt.timeout)
  try {
    const res = await fetch(url, {
      method,
      redirect: 'follow',
      signal: ctrl.signal,
      headers: { 'user-agent': UA, accept: 'text/html,application/xhtml+xml,*/*;q=0.8' },
    })
    // Do not download bodies; we only care about the status line.
    try {
      await res.body?.cancel()
    } catch {}
    return { status: res.status, note: res.url && res.url !== url ? `redirected to ${res.url}` : '' }
  } catch (err) {
    const aborted = err?.name === 'AbortError'
    return { status: 0, note: aborted ? `timeout after ${opt.timeout}ms` : String(err?.cause?.code || err?.message || err) }
  } finally {
    clearTimeout(timer)
  }
}

/** GET is more widely supported than HEAD; retry once on network error or 5xx. */
async function checkUrl(url) {
  let r = await fetchOnce(url, 'GET')
  if (r.status === 0 || r.status >= 500) {
    await new Promise((s) => setTimeout(s, 1500))
    const again = await fetchOnce(url, 'GET')
    if (again.status !== 0 && again.status < 500) r = again
    else if (again.note) r = again
  }
  return r
}

/** Run tasks with bounded concurrency, preserving order. */
async function pool(items, limit, worker) {
  const results = new Array(items.length)
  let cursor = 0
  const runners = Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (cursor < items.length) {
      const i = cursor++
      results[i] = await worker(items[i], i)
    }
  })
  await Promise.all(runners)
  return results
}

// ---------------------------------------------------------------- main

const isIgnored = (href) => opt.ignore.some((pat) => (pat.includes('://') ? href.startsWith(pat) : href.includes(pat)))

const mdFiles = collectMarkdown()
/** @type {Map<string, Link[]>} */
const external = new Map()
const localIssues = []
const anchorIssues = []
let localOk = 0
let mailtoCount = 0
let totalLinks = 0

const slugCache = new Map()
const slugsOf = (file) => {
  if (!slugCache.has(file)) slugCache.set(file, readHeadingSlugs(file).slugs)
  return slugCache.get(file)
}

for (const file of mdFiles) {
  const relFile = relative(ROOT, file).split(sep).join('/')
  for (const link of extractLinks(file)) {
    link.relFile = relFile
    totalLinks++
    if (isIgnored(link.href)) continue

    if (link.kind === 'mailto') {
      mailtoCount++
      continue
    }

    if (link.kind === 'external') {
      const key = link.href.replace(/#.*$/, '')
      if (!external.has(key)) external.set(key, [])
      external.get(key).push(link)
      continue
    }

    if (link.kind === 'anchor') {
      const target = link.href.slice(1)
      if (target && !slugsOf(file).has(decodeURIComponent(target))) {
        anchorIssues.push({ relFile, line: link.line, href: link.href })
      }
      continue
    }

    // relative link: split path and anchor
    const [pathPart, anchorPart] = link.href.split('#')
    const target = resolve(dirname(file), decodeURIComponent(pathPart))
    if (!existsSync(target)) {
      localIssues.push({ relFile, line: link.line, href: link.href, note: 'file not found' })
      continue
    }
    if (anchorPart && extname(target).toLowerCase() === '.md') {
      if (!slugsOf(target).has(decodeURIComponent(anchorPart))) {
        localIssues.push({ relFile, line: link.line, href: link.href, note: 'anchor not found' })
        continue
      }
    }
    if (statSync(target).isDirectory() && !pathPart.endsWith('/')) {
      // ./doc works on GitHub; no complaint, just count it.
    }
    localOk++
  }
}

const urls = opt.offline ? [] : [...external.keys()]
const results = await pool(urls, opt.concurrency, async (url) => ({ url, ...(await checkUrl(url)) }))

/** Errors that mean "this address no longer exists", as opposed to "we could not get there". */
const HARD_NET_ERRORS = /ENOTFOUND|EAI_AGAIN|ECONNREFUSED|ENETUNREACH|EHOSTUNREACH|ERR_INVALID_URL/i

/** @returns {'ok'|'dead'|'unverified'} */
function classify(r) {
  if (r.status >= 200 && r.status < 400) return 'ok'
  if (r.status === 0) return HARD_NET_ERRORS.test(r.note) ? 'dead' : 'unverified'
  if (SOFT_STATUS.has(r.status)) return 'unverified'
  if (r.status >= 500) return 'unverified'
  return 'dead'
}

const dead = []
const unverified = []
const fine = []
for (const r of results) {
  const where = external.get(r.url)
  const verdict = classify(r)
  if (verdict === 'ok') fine.push(r)
  else if (verdict === 'dead') dead.push({ ...r, where })
  else unverified.push({ ...r, where })
}

// ---------------------------------------------------------------- report

const summary = {
  files: mdFiles.length,
  links: totalLinks,
  local: localOk,
  anchors: anchorIssues.length,
  mailto: mailtoCount,
  uniqueUrls: urls.length,
  ok: fine.length,
  dead: dead.length + localIssues.length,
  unverified: unverified.length,
}

if (opt.json) {
  process.stdout.write(
    JSON.stringify(
      { summary, dead, unverified, localIssues, anchorIssues },
      null,
      2,
    ) + '\n',
  )
} else {
  const out = []
  const where = (w) => w.map((l) => `${l.relFile}:${l.line}`).join(', ')
  out.push(
    `Checked ${summary.links} links in ${summary.files} files ` +
      `(${summary.uniqueUrls} unique URLs, ${summary.local} local files, ${summary.mailto} mailto)` +
      (opt.offline ? ' — network checks skipped' : ''),
  )
  if (dead.length) {
    out.push('', `Dead (${dead.length})`)
    for (const d of dead) out.push(`  [${d.status || 'ERR'}] ${d.url}${d.note ? ` (${d.note})` : ''}`, `        ${where(d.where)}`)
  }
  if (localIssues.length || anchorIssues.length) {
    out.push('', `Broken local targets (${localIssues.length + anchorIssues.length})`)
    for (const l of [...localIssues, ...anchorIssues]) out.push(`  ${l.href} — ${l.note || 'anchor not found'}`, `        ${l.relFile}:${l.line}`)
  }
  if (unverified.length) {
    out.push('', `Unverified — needs a human look: bot protection, access wall, timeout or 5xx (${unverified.length})`)
    for (const u of unverified) out.push(`  [${u.status}] ${u.url}`, `        ${where(u.where)}`)
  }
  if (opt.verbose) {
    out.push('', `OK (${fine.length})`)
    for (const f of fine) out.push(`  [${f.status}] ${f.url}`)
  }
  const tail = summary.dead === 0 ? (summary.unverified ? 'No dead links; some hosts could not be verified.' : 'All links OK.') : ''
  if (tail) out.push('', tail)
  process.stdout.write(out.join('\n') + '\n')
}

const failed = summary.dead > 0 || (opt.strict && summary.unverified > 0)
process.exit(failed ? 1 : 0)
