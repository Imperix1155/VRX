#!/usr/bin/env node
// Lets the real VRX 1 update itself to a VRX 2 that nobody has published yet, then that one
// to a newer one, and says whether that worked. The release workflow runs it before it
// publishes anything.
//
//   node scripts/try-update.mjs <file of VRX 1> <release> [<newer release>] [options]
//
// The file is its setup.exe, or on Linux its AppImage or deb. A release is a folder with
// the same kind of file and its update file, as scripts/pack.sh makes them. What Linux
// needs for it is in scripts/try-update-linux.mjs.
//
//   --when-it-ends       VRX 1 does everything by itself and installs when the user ends it.
//                        Otherwise the user presses for each step.
//   --pictures <folder>  Keeps pictures of the screen there.
//   --wine               For a system without Windows. Wine needs WINEPREFIX, and has no
//                        graphics without a window, so it cannot say whether VRX 2 opens.
//
// It installs VRX for the user it runs as, and without Wine it is GitHub for this computer
// for a while. So run it only on a computer that is there for this: it stops when there
// is a VRX already.
import { spawn, spawnSync } from 'node:child_process'
import {
  appendFileSync,
  existsSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  rmSync,
  writeFileSync
} from 'node:fs'
import { createServer as createPlainServer } from 'node:http'
import { createServer } from 'node:https'
import { basename, join, resolve } from 'node:path'
import { setTimeout as wait } from 'node:timers/promises'
import { parseArgs } from 'node:util'

const { values: OPTIONS, positionals } = parseArgs({
  allowPositionals: true,
  options: {
    'when-it-ends': { type: 'boolean' },
    pictures: { type: 'string' },
    wine: { type: 'boolean' }
  }
})
if (positionals.length < 2) throw new Error('Say which file is VRX 1, and which release is new.')
const [OLD, NEW, NEWER] = positionals.map((it) => resolve(it))
const { wine: WINE, 'when-it-ends': WHEN_IT_ENDS } = OPTIONS
const LINUX = process.platform === 'linux' && !WINE && (await import('./try-update-linux.mjs'))

const PAGE = '/Imperix1155/VRX/releases'
const DEBUG_PORT = 9333
/** Windows' own folders, as this script sees them. */
const HOME = WINE ? join(process.env.WINEPREFIX, 'drive_c/users', process.env.USER) : null
const LOCAL = WINE ? join(HOME, 'AppData/Local') : (process.env.LOCALAPPDATA ?? '')
const ROAMING = WINE ? join(HOME, 'AppData/Roaming') : (process.env.APPDATA ?? '')
const PROGRAM = join(LOCAL, 'Programs', 'vrx')
/** Where each VRX keeps what it saves. */
const OLD_HOME = LINUX ? LINUX.OLD_HOME : join(ROAMING, 'vrx')
const NEW_HOME = LINUX ? LINUX.NEW_HOME : join(ROAMING, 'com.imperix.vrx')
const HOSTS = `${process.env.SystemRoot}\\System32\\drivers\\etc\\hosts`

const say = (words) => console.log(`${new Date().toISOString().slice(11, 19)} ${words}`)

function expect(what, is, wanted) {
  if (JSON.stringify(is) !== JSON.stringify(wanted)) {
    throw new Error(`${what}: expected ${JSON.stringify(wanted)}, but it is ${JSON.stringify(is)}`)
  }
  say(`✓ ${what}`)
}

async function until(what, looks, seconds) {
  for (let left = seconds; left > 0; left -= 1) {
    const found = await looks()
    if (found) return found
    await wait(1000)
  }
  throw new Error(`Waited ${seconds} seconds for this: ${what}`)
}

/** What it takes to start a program for Windows here. */
const command = (program, args) => (WINE ? ['wine', [program, ...args]] : [program, args])

function run(program, args) {
  return spawnSync(...command(program, args), { encoding: 'utf8', timeout: 300_000 })
}

function opens(args) {
  if (LINUX) return LINUX.opens(args)
  const [file, all] = command(join(PROGRAM, 'vrx.exe'), args)
  spawn(file, all, { cwd: PROGRAM, detached: true, stdio: 'ignore' }).unref()
}

function powershell(words) {
  const done = spawnSync('powershell', ['-NoProfile', '-NonInteractive', '-Command', words], {
    encoding: 'utf8',
    timeout: 120_000
  })
  if (done.status !== 0) throw new Error(`PowerShell: ${done.stderr || done.stdout}`)
  return done.stdout.trim()
}

/** What Windows lists under installed programs. */
function installed() {
  const key = 'HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Uninstall'
  const answer = run('reg', ['query', key, '/s']).stdout ?? ''
  const apps = answer.split(/\r?\n(?=HKEY)/).map((app) => {
    const value = (name) => new RegExp(`\\b${name}\\s+REG_SZ\\s+(.*?)\\r?$`, 'm').exec(app)?.[1]
    return { name: value('DisplayName'), version: value('DisplayVersion') }
  })
  return apps.filter((app) => app.name?.startsWith('VRX'))
}

/** The numbers of the VRX that run. */
function running() {
  if (LINUX) return LINUX.running()
  const only = ['/FI', 'IMAGENAME eq vrx.exe', '/FO', 'CSV', '/NH']
  const lines = (run('tasklist', only).stdout ?? '').split('\n')
  return lines.filter((line) => line.includes('vrx.exe')).map((line) => line.split('"')[3])
}

/** The version and the channel of the release in a folder. */
function release(folder) {
  const names = LINUX ? /^(latest|beta|dev)-linux\.yml$/ : /^(latest|beta|dev)\.yml$/
  const list = readdirSync(folder).find((name) => names.test(name))
  if (!list) throw new Error(`There is no update file in ${folder}`)
  const version = /^version: (.*?)\r?$/m.exec(readFileSync(join(folder, list), 'utf8'))[1]
  return { folder, version, channel: /^[a-z]+/.exec(list)[0] }
}

/**
 * GitHub with one release. Without Wine this computer takes it for the real one, so both VRX
 * are exactly the programs that people get.
 */
class PretendGitHub {
  async begin() {
    const answers = (request, answer) => this.answer(request, answer)
    if (WINE) {
      this.server = createPlainServer(answers)
      await this.listen(0)
      this.host = `127.0.0.1:${this.server.address().port}`
      return
    }
    if (LINUX) {
      this.server = createServer(LINUX.trust(), answers)
      await this.listen(443)
      this.forget = LINUX.lead()
      return
    }
    // Windows has to trust it, and forgets it in the end.
    const file = join(process.env.TEMP, 'pretend-github.pfx')
    this.mark = powershell(`
      $ErrorActionPreference = 'Stop'
      $one = New-SelfSignedCertificate -DnsName github.com -CertStoreLocation Cert:\\LocalMachine\\My
      $word = ConvertTo-SecureString -String pretend -Force -AsPlainText
      Export-PfxCertificate -Cert $one -FilePath '${file}' -Password $word | Out-Null
      Import-PfxCertificate -FilePath '${file}' -Password $word -CertStoreLocation Cert:\\LocalMachine\\Root | Out-Null
      $one.Thumbprint`)
    this.server = createServer({ pfx: readFileSync(file), passphrase: 'pretend' }, answers)
    rmSync(file)
    await this.listen(443)
    this.before = readFileSync(HOSTS)
    appendFileSync(HOSTS, '\r\n127.0.0.1 github.com\r\n')
    powershell('Clear-DnsClientCache')
  }

  listen(port) {
    return new Promise((done, fails) => {
      this.server.once('error', fails).listen(port, '127.0.0.1', done)
    })
  }

  end() {
    this.server?.close()
    this.server?.closeAllConnections()
    this.forget?.()
    if (this.before) writeFileSync(HOSTS, this.before)
    if (this.mark) {
      powershell(`foreach ($place in 'My', 'Root') {
        Remove-Item "Cert:\\LocalMachine\\$place\\${this.mark}" -ErrorAction SilentlyContinue }`)
    }
  }

  answer(request, answer) {
    const { version, folder } = this.has
    const tag = `v${version}`
    const path = new URL(request.url, 'http://localhost').pathname
    const page = `${WINE ? 'http' : 'https'}://${request.headers.host}${PAGE}`
    const begins = `${PAGE}/download/${tag}/`
    const file = path.startsWith(begins) ? join(folder, basename(path)) : null
    let [status, body, more] = [200, 'Not Found', {}]
    if (path === `${PAGE}.atom`) {
      body = `<?xml version="1.0"?><feed xmlns="http://www.w3.org/2005/Atom"><entry>
        <link rel="alternate" type="text/html" href="${page}/tag/${tag}"/>
        <title>${tag}</title><content type="html"/></entry></feed>`
    } else if (path === `${PAGE}/latest` && !request.headers.accept?.includes('json')) {
      ;[status, more] = [302, { Location: `${page}/tag/${tag}` }]
    } else if (path === `${PAGE}/latest` || path === `/api/v3/repos${PAGE}/latest`) {
      body = JSON.stringify({ tag_name: tag })
    } else if (file && existsSync(file)) {
      body = readFileSync(file)
    } else {
      status = 404
    }
    say(`  GitHub was asked: ${status} ${path}`)
    answer.writeHead(status, { ...more, 'Content-Length': Buffer.byteLength(body) }).end(body)
  }
}

/** Says something to the browser that VRX 1 is. */
async function tell(address, method, params = {}) {
  const socket = new WebSocket(address)
  try {
    return await new Promise((done, fails) => {
      setTimeout(() => fails(new Error('VRX 1 does not answer')), 20_000).unref()
      socket.onerror = () => fails(new Error('VRX 1 does not listen'))
      socket.onclose = () => fails(new Error('VRX 1 is gone'))
      socket.onopen = () => socket.send(JSON.stringify({ id: 1, method, params }))
      socket.onmessage = ({ data }) => {
        const message = JSON.parse(data)
        if (message.id === 1) done(message.result)
      }
    })
  } finally {
    socket.close()
  }
}

const about = async (what) => (await fetch(`http://127.0.0.1:${DEBUG_PORT}/json${what}`)).json()

/** Runs words in VRX 1's window. */
async function inWindow(words) {
  const page = (await about('')).find((it) => it.type === 'page')
  if (!page) throw new Error('VRX 1 shows no window')
  const params = { expression: words, awaitPromise: true, returnByValue: true }
  const answer = await tell(page.webSocketDebuggerUrl, 'Runtime.evaluate', params)
  if (answer.exceptionDetails) throw new Error(JSON.stringify(answer.exceptionDetails))
  return answer.result.value
}

async function updater(...states) {
  const now = await inWindow('window.vrx.getUpdaterState()')
  if (now.failure) throw new Error(`VRX 1's updater says ${JSON.stringify(now)}`)
  return states.includes(now.state) && now
}

function installOld(github) {
  if (LINUX) return LINUX.install(OLD)
  const done = run(WINE ? `Z:${OLD}` : OLD, ['/S'])
  if (done.status !== 0) throw new Error(`VRX 1's installer ended with ${done.status}`)
  if (WINE) {
    const feed = join(PROGRAM, 'resources', 'app-update.yml')
    appendFileSync(feed, `host: ${github.host}\nprotocol: http\n`)
  }
}

/** Installs VRX 1 and opens it. */
async function openOld(github) {
  installOld(github)
  const { channel } = github.has
  const settings = {
    version: 37,
    updateChannel: channel === 'latest' ? 'stable' : channel,
    autoUpdate: Boolean(WHEN_IT_ENDS),
    startWithComputer: 'window'
  }
  mkdirSync(OLD_HOME, { recursive: true })
  writeFileSync(join(OLD_HOME, 'settings.json'), JSON.stringify(settings))
  opens([`--remote-debugging-port=${DEBUG_PORT}`, '--no-sandbox', '--disable-gpu'])
  const state = () => inWindow('window.vrx.getUpdaterState()').catch(() => null)
  const { currentVersion } = await until('VRX 1 opens', state, 90)
  say(`VRX ${currentVersion} is open`)
}

/** Has VRX 1 get the release and end. */
async function updateOld({ version }) {
  if (!WHEN_IT_ENDS) {
    // Whoever presses before the updater is there presses again.
    const look = async () => {
      await inWindow('void window.vrx.checkForUpdates()')
      return await updater('update-available')
    }
    const offered = await until('an offer', look, 60)
    expect('VRX 1 offers the new one', offered.availableVersion, version)
    await inWindow('window.vrx.downloadUpdate()')
  }
  await until('the download', () => updater('downloaded'), 180)
  say('✓ VRX 1 has it, and it is the right file')
  // That ends VRX 1, so there may be no answer.
  const ends = WHEN_IT_ENDS
    ? tell((await about('/version')).webSocketDebuggerUrl, 'Browser.close')
    : inWindow('window.vrx.installUpdate()')
  await ends.catch(() => null)
}

/** Looks at what is on the computer once a release is installed. */
async function isThere(release) {
  const { version } = release
  if (LINUX) {
    await until('the new one in the place of the old one', () => LINUX.has(release), 120)
    LINUX.look(expect)
  } else {
    await until('the installer', () => installed().some((app) => app.version === version), 120)
    expect('Windows lists one VRX, the new one', installed(), [{ name: 'VRX', version }])
    expect('Nothing of VRX 1 is left in the folder', existsSync(join(PROGRAM, 'resources')), false)
  }
  expect('What VRX 1 saved is still there', existsSync(join(OLD_HOME, 'settings.json')), true)
}

async function opened(name, before = []) {
  const isNew = () => running().some((number) => !before.includes(number))
  await until('the new VRX opens', isNew, 60)
  await wait(8000)
  expect('The new VRX opened, and goes on', running().length, 1)
  if (LINUX) LINUX.lookAtStart(expect)
  picture(name)
}

function picture(name) {
  if (!OPTIONS.pictures) return
  mkdirSync(OPTIONS.pictures, { recursive: true })
  const file = resolve(OPTIONS.pictures, `${name}.png`)
  if (LINUX) return LINUX.picture(file)
  powershell(`
    Add-Type -AssemblyName System.Windows.Forms, System.Drawing
    $screen = [System.Windows.Forms.Screen]::PrimaryScreen.Bounds
    $picture = New-Object System.Drawing.Bitmap $screen.Width, $screen.Height
    $canvas = [System.Drawing.Graphics]::FromImage($picture)
    $canvas.CopyFromScreen($screen.Location, [System.Drawing.Point]::Empty, $screen.Size)
    $picture.Save('${file}')`)
}

/** Presses a button in VRX 2 as a screen reader does. Says whether it was there. */
function press(name) {
  if (LINUX) return LINUX.press(name)
  const look = `
    $ErrorActionPreference = 'Stop'
    Add-Type -AssemblyName UIAutomationClient, UIAutomationTypes
    $all = [Windows.Automation.AutomationElement]
    $is = { New-Object Windows.Automation.PropertyCondition($args[0], $args[1]) }
    $window = $all::RootElement.FindFirst('Children', (& $is $all::NameProperty 'VRX'))
    if (-not $window) { 'VRX has no window'; exit }
    $type = & $is $all::ControlTypeProperty ([Windows.Automation.ControlType]::Button)
    $both = New-Object Windows.Automation.AndCondition((& $is $all::NameProperty '${name}'), $type)
    $button = $window.FindFirst('Descendants', $both)
    if (-not $button) { 'there is no such button yet'; exit }
    $press = $null
    if (-not $button.TryGetCurrentPattern([Windows.Automation.InvokePattern]::Pattern, [ref] $press)) {
      'nobody can press this button'; exit
    }
    $press.Invoke()
    'pressed'`
  let answer
  try {
    answer = powershell(look)
  } catch (error) {
    // It can go away while somebody looks at it.
    answer = error.message
  }
  if (answer !== 'pressed') say(`  "${name}": ${answer.split('\n')[0]}`)
  return answer === 'pressed'
}

/** VRX 2 gets the newer one by itself, and the user presses "Restart". */
async function updateNew(github, newer) {
  if (LINUX) LINUX.endAll()
  else run('taskkill', ['/F', '/IM', 'vrx.exe'])
  await until('VRX 2 ends', () => running().length === 0, 20)
  const channel = { latest: 'Stable', beta: 'Beta', dev: 'Dev' }[newer.channel]
  const settings = { is_set_up: true, updates_itself: true, channel }
  expect('VRX 2 has a folder of its own', existsSync(NEW_HOME), true)
  writeFileSync(join(NEW_HOME, 'settings.json'), JSON.stringify(settings))
  github.has = newer
  opens([])
  await until('VRX 2 opens', () => running().length === 1, 30)
  const before = running()
  await until('the button that VRX 2 offers', () => press('Restart'), 120)
  say('✓ VRX 2 has the newer one, and "Restart" was pressed')
  await isThere(newer)
  await opened('vrx-2-newer', before)
}

if (LINUX ? LINUX.isOnComputer() : installed().length > 0) {
  throw new Error('There is a VRX on this computer. This would replace it.')
}
const github = new PretendGitHub()
try {
  const first = release(NEW)
  github.has = first
  await github.begin()
  await openOld(github)
  await updateOld(first)
  await isThere(first)
  if (WINE) {
    say('Nobody knows whether VRX 2 opens: Wine has no graphics here.')
  } else {
    if (WHEN_IT_ENDS) {
      if (LINUX) {
        // The first one starts it for a moment, and waits for that.
        await wait(5000)
        expect('No VRX opens by itself', running().length, 0)
        LINUX.lookAtStart(expect, false)
      }
      opens([])
    }
    await opened('vrx-2')
    if (NEWER) await updateNew(github, release(NEWER))
  }
  say('All of it worked.')
} catch (error) {
  if (!WINE) picture('failed')
  throw error
} finally {
  github.end()
}
