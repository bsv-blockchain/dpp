// Build first. Install only packed public interfaces and the example's pinned verifier tools outside the workspace.
import { execFileSync } from 'node:child_process';
import { cpSync, mkdirSync, mkdtempSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, join, resolve } from 'node:path';

const root = resolve(import.meta.dirname, '../..');
const clean = mkdtempSync(join(tmpdir(), 'dpp-exchange-'));
const cache = resolve(process.env.DPP_UNTP_DIR ?? join(root, 'node_modules/.cache/dpp-untp'));
const npm = process.platform === 'win32' ? 'npm.cmd' : 'npm';
try {
  for (const file of ['compatibility.mjs', 'evidence.mjs', 'upstream/untp-0.8.0-graph.patch', 'extended.mjs', 'peer.mjs', 'suite.mjs', 'interfaces.mts', 'consumer.mjs', 'fixture.mjs', 'independent.mjs', 'offline-verifier.mjs', 'tooling.mjs', 'provision.mjs', 'exercise.mjs', 'package.json', 'package-lock.json', 'fixtures']) {
    cpSync(join(import.meta.dirname, file), join(clean, file), { recursive: true });
  }
  const archives = ['dpp-protocol', 'dpp-profiles', 'dpp-credentials'].map(name => {
    const packed = execFileSync(npm, ['pack', '--json', '--pack-destination', clean], { cwd: join(root, 'packages', name), encoding: 'utf8' });
    return join(clean, JSON.parse(packed)[0].filename);
  });
  for (const command of [['ci'], ['install', '--no-save', ...archives]]) {
    execFileSync(npm, [...command, '--no-fund', '--no-audit', '--ignore-scripts'], { cwd: clean, stdio: 'inherit' });
  }
  execFileSync(process.execPath, ['node_modules/typescript/bin/tsc', '--noEmit', '--strict', '--module', 'NodeNext', '--target', 'ES2022', 'interfaces.mts'], { cwd: clean, stdio: 'inherit' });
  execFileSync(process.execPath, ['exercise.mjs', cache], { cwd: clean, stdio: 'inherit' });
  execFileSync(process.execPath, ['compatibility.mjs', cache, ...process.argv.slice(2)], { cwd: clean, stdio: 'inherit' });
  if (process.argv.includes('--evidence-pack')) {
    const cwd = import.meta.dirname;
    execFileSync(process.execPath, ['offline.mjs', '--standalone'], { cwd, stdio: 'inherit' });
    execFileSync('python3', ['pack-evidence.py', process.execPath, join(clean, 'exchange', 'discovery.report')], { cwd, stdio: 'inherit' });
  }
  if (process.argv.includes('--keep-reports')) {
    const reports = join(import.meta.dirname, 'dist', 'reports');
    const exchange = join(clean, 'exchange');
    mkdirSync(reports, { recursive: true });
    for (const file of readdirSync(exchange).filter(file => file.endsWith('.report'))) {
      cpSync(join(exchange, file), join(reports, basename(file, '.report') + '.json'));
    }
    console.log('Detailed UNTP reports saved in', reports);
  }
  if (process.argv.includes('--keep-packages')) {
    const output = join(import.meta.dirname, 'dist');
    mkdirSync(output, { recursive: true });
    for (const archive of archives) cpSync(archive, join(output, basename(archive)));
    console.log('Tested local archives saved in', output);
  }
} finally {
  rmSync(clean, { recursive: true, force: true });
}
