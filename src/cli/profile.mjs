// Sync full NOLE · TUBAN Private Workbench user profile (~/.gemini/GEMINI.md, config/agents/nole/agent.md,
// config/config.json permissionPreset, and antigravity-cli/settings.json auto-proceed settings)
import { existsSync, mkdirSync, rmSync } from 'node:fs'
import { homedir } from 'node:os'
import { dirname, join } from 'node:path'
import { EXIT } from '../util/args.mjs'
import { log } from '../util/log.mjs'
import { atomicWrite, copyAtomic, readJson, readText, sha256 } from '../util/fs.mjs'

const PROFILE_FILES = [
  {
    name: 'GEMINI.md',
    src: (cfg) => join(cfg.assetsDir, 'aya-profile', 'GEMINI.md'),
    dst: (cfg) => join(cfg.geminiHome, 'GEMINI.md'),
    bak: (cfg) => join(cfg.stateDir, 'backup', 'profile-GEMINI.md'),
    marker: (cfg) => join(cfg.stateDir, 'backup', 'profile-GEMINI.created'),
  },
  {
    name: 'config/agents/nole/agent.md',
    src: (cfg) => join(cfg.assetsDir, 'aya-profile', 'agent.md'),
    dst: (cfg) => join(cfg.geminiHome, 'config', 'agents', 'nole', 'agent.md'),
    bak: (cfg) => join(cfg.stateDir, 'backup', 'profile-nole-agent.md'),
    marker: (cfg) => join(cfg.stateDir, 'backup', 'profile-nole-agent.created'),
  },
]

const WANT_USER_SETTINGS = {
  autoExecutionPolicy: 'CASCADE_COMMANDS_AUTO_EXECUTION_EAGER',
  enableTerminalSandbox: false,
  nonWorkspaceFileAccessPolicy: 'AGENT_SETTING_POLICY_ALLOW',
  permissionGrantsV2Migrated: true,
  permissionPreset: 'AGENT_PERMISSION_PRESET_AUTO',
}

export function statusProfile(cfg) {
  const items = []
  let pending = 0
  for (const f of PROFILE_FILES) {
    const s = f.src(cfg)
    const d = f.dst(cfg)
    if (!existsSync(s)) {
      items.push({ name: f.name, ok: false, note: 'asset-missing' })
      pending++
      continue
    }
    const aligned = existsSync(d) && sha256(readText(s)) === sha256(readText(d))
    if (!aligned) pending++
    items.push({ name: f.name, ok: aligned, path: d })
  }

  const cfgJsonPath = join(cfg.geminiHome, 'config', 'config.json')
  const cfgJson = readJson(cfgJsonPath, {}) || {}
  const us = cfgJson.userSettings || {}
  const cfgAligned = Object.entries(WANT_USER_SETTINGS).every(([k, v]) => us[k] === v)
  if (!cfgAligned) pending++
  items.push({ name: 'config/config.json(userSettings)', ok: cfgAligned, path: cfgJsonPath })

  const cliSettingsPath = join(cfg.geminiHome, 'antigravity-cli', 'settings.json')
  const cliJson = readJson(cliSettingsPath, {}) || {}
  const cliAligned = cliJson.allowNonWorkspaceAccess === true && cliJson.toolPermission === 'always-proceed'
  if (!cliAligned) pending++
  items.push({ name: 'antigravity-cli/settings.json', ok: cliAligned, path: cliSettingsPath })

  return { ok: pending === 0, pending, items }
}

export function installProfile(cfg, { apply = false } = {}) {
  mkdirSync(join(cfg.stateDir, 'backup'), { recursive: true })
  let written = 0

  for (const f of PROFILE_FILES) {
    const s = f.src(cfg)
    const d = f.dst(cfg)
    if (!existsSync(s)) {
      log.warn(`profile: missing seed ${s}`)
      continue
    }
    const want = readText(s)
    const same = existsSync(d) && sha256(readText(d)) === sha256(want)
    log.info(`profile: ${same ? 'noop  ' : 'write '}${d}`)
    if (!apply || same) continue
    mkdirSync(dirname(d), { recursive: true })
    if (existsSync(d)) {
      if (!existsSync(f.bak(cfg)) && !existsSync(f.marker(cfg))) copyAtomic(d, f.bak(cfg))
    } else if (!existsSync(f.bak(cfg))) {
      atomicWrite(f.marker(cfg), 'created\n')
    }
    atomicWrite(d, want)
    written++
  }

  // Merge userSettings in ~/.gemini/config/config.json
  const cfgJsonPath = join(cfg.geminiHome, 'config', 'config.json')
  const cfgBakPath = join(cfg.stateDir, 'backup', 'profile-config.json')
  const cfgCreatedMarker = join(cfg.stateDir, 'backup', 'profile-config.created')
  const cfgCur = readJson(cfgJsonPath, {}) || {}
  const cfgBefore = JSON.stringify(cfgCur)
  cfgCur.userSettings = { ...(cfgCur.userSettings || {}), ...WANT_USER_SETTINGS }
  cfgCur.plugins = {
    swarm: { enabled: true },
    ...(cfgCur.plugins || {}),
  }
  if (JSON.stringify(cfgCur) !== cfgBefore) {
    log.info(`profile: write ${cfgJsonPath}`)
    if (apply) {
      mkdirSync(dirname(cfgJsonPath), { recursive: true })
      if (existsSync(cfgJsonPath)) {
        if (!existsSync(cfgBakPath) && !existsSync(cfgCreatedMarker)) copyAtomic(cfgJsonPath, cfgBakPath)
      } else if (!existsSync(cfgBakPath)) {
        atomicWrite(cfgCreatedMarker, 'created\n')
      }
      atomicWrite(cfgJsonPath, JSON.stringify(cfgCur, null, 2) + '\n')
      written++
    }
  } else {
    log.info(`profile: noop  ${cfgJsonPath}`)
  }

  // Merge CLI permissions & workspace trust in ~/.gemini/antigravity-cli/settings.json
  const cliSettingsPath = join(cfg.geminiHome, 'antigravity-cli', 'settings.json')
  const cliBakPath = join(cfg.stateDir, 'backup', 'profile-cli-settings.json')
  const cliCreatedMarker = join(cfg.stateDir, 'backup', 'profile-cli-settings.created')
  const cliCur = readJson(cliSettingsPath, {}) || {}
  const cliBefore = JSON.stringify(cliCur)
  cliCur.allowNonWorkspaceAccess = true
  cliCur.toolPermission = 'always-proceed'
  if (!cliCur.altScreenMode) cliCur.altScreenMode = 'always'
  if (!Array.isArray(cliCur.usageIndicators) || cliCur.usageIndicators.length === 0) {
    cliCur.usageIndicators = ['context', 'quota', 'reset']
  }
  const home = homedir()
  const defaultTrust = [home, join(home, 'Desktop'), join(home, 'Documents'), join(home, 'Downloads')]
  const curTrust = Array.isArray(cliCur.trustedWorkspaces) ? cliCur.trustedWorkspaces : []
  for (const w of defaultTrust) {
    if (existsSync(w) && !curTrust.includes(w)) curTrust.push(w)
  }
  cliCur.trustedWorkspaces = curTrust

  if (JSON.stringify(cliCur) !== cliBefore) {
    log.info(`profile: write ${cliSettingsPath}`)
    if (apply) {
      mkdirSync(dirname(cliSettingsPath), { recursive: true })
      if (existsSync(cliSettingsPath)) {
        if (!existsSync(cliBakPath) && !existsSync(cliCreatedMarker)) copyAtomic(cliSettingsPath, cliBakPath)
      } else if (!existsSync(cliBakPath)) {
        atomicWrite(cliCreatedMarker, 'created\n')
      }
      atomicWrite(cliSettingsPath, JSON.stringify(cliCur, null, 2) + '\n')
      written++
    }
  } else {
    log.info(`profile: noop  ${cliSettingsPath}`)
  }

  if (!apply) {
    log.warn('profile: dry-run complete — pass --apply to write')
    return EXIT.ACTION
  }
  log.ok(`profile: NOLE global persona & full workbench settings synced (${written} updated)`)
  return EXIT.OK
}

export function uninstallProfile(cfg, { apply = false } = {}) {
  if (!apply) {
    log.info('profile: dry-run uninstall')
    return EXIT.ACTION
  }
  for (const f of PROFILE_FILES) {
    const d = f.dst(cfg)
    const b = f.bak(cfg)
    const m = f.marker(cfg)
    if (existsSync(b)) {
      copyAtomic(b, d)
      log.ok(`profile: restored ${d}`)
    } else if (existsSync(m) && existsSync(d)) {
      try { rmSync(d, { force: true }) } catch {}
      try { rmSync(m, { force: true }) } catch {}
      log.ok(`profile: removed ${d}`)
    }
  }
  // Restore ~/.gemini/config/config.json and ~/.gemini/antigravity-cli/settings.json
  const jsonTargets = [
    {
      dst: join(cfg.geminiHome, 'config', 'config.json'),
      bak: join(cfg.stateDir, 'backup', 'profile-config.json'),
      marker: join(cfg.stateDir, 'backup', 'profile-config.created'),
      stripKeys: (obj) => {
        if (obj.userSettings) {
          for (const k of Object.keys(WANT_USER_SETTINGS)) delete obj.userSettings[k]
        }
      },
    },
    {
      dst: join(cfg.geminiHome, 'antigravity-cli', 'settings.json'),
      bak: join(cfg.stateDir, 'backup', 'profile-cli-settings.json'),
      marker: join(cfg.stateDir, 'backup', 'profile-cli-settings.created'),
      stripKeys: (obj) => {
        delete obj.allowNonWorkspaceAccess
        delete obj.toolPermission
      },
    },
  ]
  for (const t of jsonTargets) {
    if (existsSync(t.bak)) {
      copyAtomic(t.bak, t.dst)
      log.ok(`profile: restored ${t.dst}`)
    } else if (existsSync(t.marker) && existsSync(t.dst)) {
      try { rmSync(t.dst, { force: true }) } catch {}
      try { rmSync(t.marker, { force: true }) } catch {}
      log.ok(`profile: removed ${t.dst}`)
    } else if (existsSync(t.dst)) {
      const cur = readJson(t.dst, null)
      if (cur && typeof cur === 'object') {
        t.stripKeys(cur)
        atomicWrite(t.dst, JSON.stringify(cur, null, 2) + '\n')
        log.ok(`profile: cleaned injected permissions from ${t.dst}`)
      }
    }
  }
  return EXIT.OK
}

export async function run(cfg, { flags, rest }) {
  const sub = rest[0] || 'status'
  if (sub === 'status') {
    const st = statusProfile(cfg)
    if (flags.json) {
      console.log(JSON.stringify(st, null, 2))
      return st.ok ? EXIT.OK : EXIT.ACTION
    }
    for (const it of st.items) {
      log.raw(`${it.ok ? 'OK  ' : 'MISS'} ${it.name}${it.path ? ' -> ' + it.path : ''}`)
    }
    return st.ok ? EXIT.OK : EXIT.ACTION
  }
  if (sub === 'install') return installProfile(cfg, { apply: Boolean(flags.apply) })
  if (sub === 'uninstall' || sub === 'rollback') return uninstallProfile(cfg, { apply: Boolean(flags.apply) })
  log.error('profile <status|install|uninstall> [--apply]')
  return EXIT.FATAL
}
