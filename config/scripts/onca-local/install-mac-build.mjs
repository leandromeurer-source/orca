#!/usr/bin/env node
// Install the built local Orca.app as this Mac's Onça.app with its own profile and ad-hoc signature.
import { execFileSync, spawnSync } from 'node:child_process'
import { existsSync, lstatSync, mkdirSync, renameSync, rmSync } from 'node:fs'
import { homedir } from 'node:os'
import { join, resolve } from 'node:path'

const root = resolve(import.meta.dirname, '../../..')
const source = resolve(root, 'dist/mac-arm64/Orca.app')
const destination = '/Applications/Onça.app'
const profileDir = join(homedir(), 'Library', 'Application Support', 'onca')
const bundleId = 'com.stablyai.orca.onca'

function fail(message, code = 1) {
  console.error(`[onca-install] ${message}`)
  process.exit(code)
}

function run(command, args) {
  execFileSync(command, args, { stdio: 'inherit' })
}

function processesUnder(appPath) {
  const output = execFileSync('ps', ['-axo', 'pid=,command='], { encoding: 'utf8' })
  const prefix = appPath.normalize('NFC')
  return output
    .split('\n')
    .map((line) => line.trim())
    .filter(Boolean)
    .map((line) => {
      const match = /^(\d+)\s+(.*)$/.exec(line)
      return match ? { pid: Number(match[1]), command: match[2].normalize('NFC') } : null
    })
    .filter((entry) => entry?.command.startsWith(prefix))
}

if (!existsSync(source)) {
  fail(`Build not found at ${source}. Run the build first.`)
}
if (resolve(destination) !== '/Applications/Onça.app') {
  fail('Refusing to touch an unexpected destination.')
}

const running = processesUnder(destination)
const mainExecutable = '/Applications/Onça.app/Contents/MacOS/Orca'
const mainRunning = running.some(
  (entry) => entry.command === mainExecutable || entry.command.startsWith(`${mainExecutable} `)
)
if (mainRunning) {
  fail('O Onça está aberto. Feche o app e rode a instalação de novo.', 75)
}
for (const entry of running) {
  try {
    process.kill(entry.pid, 'SIGTERM')
  } catch {}
}
for (const entry of running) {
  try {
    process.kill(entry.pid, 'SIGKILL')
  } catch {}
}

const backup = `/Applications/.Onça.app.backup-${Date.now()}`
let movedOld = false
try {
  if (existsSync(destination)) {
    if (lstatSync(destination).isSymbolicLink()) {
      fail('Destination is unexpectedly a symlink.')
    }
    renameSync(destination, backup)
    movedOld = true
  }
  run('/usr/bin/ditto', [source, destination])
  const plist = join(destination, 'Contents', 'Info.plist')
  run('/usr/libexec/PlistBuddy', ['-c', 'Set :CFBundleDisplayName Onça', plist])
  run('/usr/libexec/PlistBuddy', ['-c', `Set :CFBundleIdentifier ${bundleId}`, plist])
  const addEnvironment = spawnSync(
    '/usr/libexec/PlistBuddy',
    ['-c', `Add :LSEnvironment:ORCA_LOCAL_USER_DATA_PATH string ${profileDir}`, plist],
    { stdio: 'ignore' }
  )
  if (addEnvironment.status !== 0) {
    run('/usr/libexec/PlistBuddy', [
      '-c',
      `Set :LSEnvironment:ORCA_LOCAL_USER_DATA_PATH ${profileDir}`,
      plist
    ])
  }
  run('/usr/bin/codesign', ['--force', '--deep', '--sign', '-', destination])
  run('/usr/bin/codesign', ['--verify', '--deep', '--strict', destination])
  spawnSync('/usr/bin/touch', [destination], { stdio: 'ignore' })
  const lsregister =
    '/System/Library/Frameworks/CoreServices.framework/Frameworks/LaunchServices.framework/Support/lsregister'
  if (existsSync(lsregister)) {
    spawnSync(lsregister, ['-f', destination], { stdio: 'ignore' })
  }
  if (movedOld) {
    rmSync(backup, { recursive: true, force: true })
    movedOld = false
  }
  mkdirSync(profileDir, { recursive: true })
  console.log(`[onca-install] Onça instalado em ${destination}`)
} catch (error) {
  if (movedOld && existsSync(backup) && !existsSync(destination)) {
    try {
      renameSync(backup, destination)
    } catch {}
  }
  throw error
}
