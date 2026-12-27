// What scripts/try-update.mjs does differently on Linux. There, VRX 1 is an AppImage or a
// deb, and the user is somebody who may use `sudo` without a password. It needs a session
// with D-Bus and a screen of X11, which can be one that nobody sees:
//
//   xvfb-run -s '-screen 0 1400x900x24' dbus-run-session node scripts/try-update.mjs …
//
// What to install for that is in .github/workflows/packages.yml.
import { spawn, spawnSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import {
  chmodSync,
  copyFileSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  readlinkSync,
  rmSync,
  writeFileSync
} from 'node:fs'
import { homedir, tmpdir } from 'node:os'
import { basename, dirname, join } from 'node:path'

const HOME = homedir()
export const OLD_HOME = join(HOME, '.config', 'vrx')
export const NEW_HOME = join(HOME, '.local', 'share', 'com.imperix.vrx')
/** Where the user of the AppImage keeps it, and nothing else. */
const FOLDER = join(HOME, 'VRX')
const PACKAGE = '/opt/VRX'
const AUTOSTART = join(HOME, '.config', 'autostart')
/** Where a system keeps whom it trusts, and where Chromium does. */
const TRUSTED = '/usr/local/share/ca-certificates/pretend-github.crt'
const BROWSER = join(HOME, '.pki', 'nssdb')
const HOSTS = '/etc/hosts'
/** Lets an update of the deb happen without the password. Older systems want the second. */
const ALLOWED = {
  '/etc/polkit-1/rules.d/00-try-update.rules': `polkit.addRule(function (action) {
    if (action.id === 'org.freedesktop.policykit.exec') return polkit.Result.YES
  })\n`,
  '/etc/polkit-1/localauthority/50-local.d/try-update.pkla': `[Try an update]
Identity=unix-user:*
Action=org.freedesktop.policykit.exec
ResultAny=yes
ResultInactive=yes
ResultActive=yes\n`
}

function run(program, args, input) {
  const done = spawnSync(program, args, { encoding: 'utf8', timeout: 300_000, input })
  if (done.status !== 0) throw new Error(`${program}: ${done.error ?? (done.stderr || done.stdout)}`)
  return done.stdout.trim()
}

const sudo = (...args) => run('sudo', ['-n', ...args])
const write = (file, words) => run('sudo', ['-n', 'tee', file], words)
const print = (file) => createHash('sha512').update(readFileSync(file)).digest('hex')
const files = (folder) => (existsSync(folder) ? readdirSync(folder) : [])

/** Makes this computer trust whatever has the certificate that comes back. */
export function trust() {
  const work = mkdtempSync(join(tmpdir(), 'pretend-github-'))
  const at = (name) => join(work, name)
  const makes = ['req', '-x509', '-nodes', '-newkey', 'rsa:2048', '-days', '2']
  // OpenSSL says by itself that it may sign others. An old one says it twice when asked, and
  // then nobody takes it.
  const name = ['-subj', '/CN=Pretend GitHub']
  run('openssl', [...makes, '-keyout', at('root.key'), '-out', at('root.pem'), ...name])
  const asks = ['req', '-nodes', '-newkey', 'rsa:2048', '-subj', '/CN=github.com']
  run('openssl', [...asks, '-keyout', at('key'), '-out', at('asks')])
  writeFileSync(at('more'), 'subjectAltName=DNS:github.com\nextendedKeyUsage=serverAuth\n')
  const signs = ['x509', '-req', '-in', at('asks'), '-CA', at('root.pem'), '-CAkey', at('root.key')]
  const long = ['-CAcreateserial', '-days', '2', '-extfile', at('more'), '-out', at('pem')]
  run('openssl', [...signs, ...long])
  sudo('cp', at('root.pem'), TRUSTED)
  sudo('update-ca-certificates')
  if (!existsSync(BROWSER)) {
    mkdirSync(BROWSER, { recursive: true })
    run('certutil', ['-d', `sql:${BROWSER}`, '-N', '--empty-password'])
  }
  const adds = ['-A', '-t', 'C,,', '-n', 'pretend-github', '-i', at('root.pem')]
  run('certutil', ['-d', `sql:${BROWSER}`, ...adds])
  sudo('sysctl', '-qw', 'net.ipv4.ip_unprivileged_port_start=443')
  const secret = { key: readFileSync(at('key')), cert: readFileSync(at('pem')) }
  rmSync(work, { recursive: true })
  return secret
}

/** Makes this computer look for GitHub here. What comes back ends all of it. */
export function lead() {
  const before = readFileSync(HOSTS, 'utf8')
  write(HOSTS, `${before}\n127.0.0.1 github.com\n`)
  return () => {
    write(HOSTS, before)
    sudo('rm', '-f', TRUSTED, ...Object.keys(ALLOWED))
    sudo('update-ca-certificates', '--fresh')
    run('certutil', ['-d', `sql:${BROWSER}`, '-D', '-n', 'pretend-github'])
    sudo('sysctl', '-qw', 'net.ipv4.ip_unprivileged_port_start=1024')
  }
}

/** The version of the package, as the system lists it. */
function listed() {
  const looks = spawnSync('dpkg-query', ['-Wf', '${Status} ${Version}', 'vrx'], { encoding: 'utf8' })
  return /^install ok installed (.*)$/.exec(looks.stdout ?? '')?.[1]
}

export const isOnComputer = () => Boolean(listed()) || files(FOLDER).length > 0

export function install(old) {
  if (old.endsWith('.deb')) {
    sudo('apt-get', 'install', '--yes', '--no-install-recommends', old)
    for (const [file, words] of Object.entries(ALLOWED)) {
      sudo('mkdir', '-p', dirname(file))
      write(file, words)
    }
  } else {
    mkdirSync(FOLDER, { recursive: true })
    copyFileSync(old, join(FOLDER, basename(old)))
    chmodSync(join(FOLDER, basename(old)), 0o755)
  }
  // For whoever presses buttons without a mouse.
  const switches = ['org.a11y.Bus', '/org/a11y/bus', 'org.freedesktop.DBus.Properties.Set']
  const on = ['string:org.a11y.Status', 'string:IsEnabled', 'variant:boolean:true']
  const [to, path, method] = switches
  run('dbus-send', ['--session', '--print-reply', `--dest=${to}`, path, method, ...on])
}

const program = () => (listed() ? '/usr/bin/vrx' : join(FOLDER, files(FOLDER)[0]))

export function opens(args) {
  spawn(program(), args, { cwd: HOME, detached: true, stdio: 'ignore' }).unref()
}

/** The folder of a program that runs and is called `vrx`. */
function runsIn(number) {
  try {
    const words = readFileSync(`/proc/${number}/cmdline`, 'utf8').split('\0')
    return dirname(words.find((word) => word.endsWith('/vrx')) ?? '')
  } catch {
    return '.'
  }
}

/** The numbers of the VRX that run. VRX 1 has a file that tells it from this one. */
function numbers(isFirst) {
  const all = spawnSync('pgrep', ['-x', 'vrx'], { encoding: 'utf8' }).stdout.split('\n')
  const folders = all.filter(Boolean).map((number) => [number, runsIn(number)])
  const isAsked = ([, folder]) =>
    folder !== '.' && existsSync(join(folder, 'resources/app.asar')) === isFirst
  return folders.filter(isAsked).map(([number]) => number)
}

export const running = () => numbers(false)
export const endAll = () => spawnSync('pkill', ['-x', 'vrx'])

/** Whether the release is what is installed, and VRX 1 has ended. */
export function has({ folder, version }) {
  if (numbers(true).length > 0) return false
  if (listed()) return listed() === version.replace('-', '~')
  const [file, ...others] = files(FOLDER)
  const fresh = readdirSync(folder).find((name) => name.endsWith('.AppImage'))
  const isIt = others.length === 0 && file && fresh
  return Boolean(isIt) && print(join(FOLDER, file)) === print(join(folder, fresh))
}

/** Looks at everything else that is installed, and says so with `expect`. */
export function look(expect) {
  if (listed()) {
    expect('`vrx` starts the new one', readlinkSync('/usr/bin/vrx'), `${PACKAGE}/vrx`)
    expect('Nothing of VRX 1 is left', existsSync(join(PACKAGE, 'resources')), false)
    const menu = files('/usr/share/applications').filter((name) => name.includes('vrx'))
    expect('The menu has one VRX', menu, ['com.imperix.vrx.desktop'])
  } else {
    expect('There is one file, which can run', files(FOLDER).length, 1)
    run('test', ['-x', program()])
  }
}

/**
 * Looks at what starts with the computer. A deb leaves the entry of VRX 1, which is still
 * right, until the new VRX opens.
 */
export function lookAtStart(expect, wasOpen = true) {
  const entries = files(AUTOSTART)
  const name = listed() && !wasOpen ? 'vrx.desktop' : 'com.imperix.vrx.desktop'
  expect('One VRX starts with the computer', entries, [name])
  const starts = /^Exec="?(.*?)"? --/m.exec(readFileSync(join(AUTOSTART, name), 'utf8'))[1]
  expect('It is the new one', starts, listed() ? `${PACKAGE}/vrx` : program())
}

export const picture = (file) => run('import', ['-window', 'root', file])

/** Presses a button in VRX 2 as a screen reader does. Says whether it was there. */
export function press(name) {
  const words = `
import sys, gi
gi.require_version('Atspi', '2.0')
from gi.repository import Atspi
def find(it, deep=0):
    if it is None or deep > 40: return None
    if it.get_name() == sys.argv[1] and it.get_role() == Atspi.Role.PUSH_BUTTON: return it
    return next(filter(None, (find(it.get_child_at_index(n), deep + 1) for n in range(it.get_child_count()))), None)
screen = Atspi.get_desktop(0)
for n in range(screen.get_child_count()):
    button = find(screen.get_child_at_index(n))
    if button:
        button.get_action_iface().do_action(0)
        print('pressed')
        break
`
  const done = spawnSync('python3', ['-c', words, name], { encoding: 'utf8', timeout: 30_000 })
  return done.stdout?.trim() === 'pressed'
}
