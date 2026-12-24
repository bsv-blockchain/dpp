// No installation or build step. The portable file contains the same verifier and ten exact public deliveries.
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { linkedFiles, printRecorded } from './offline-verifier.mjs';

const options = process.argv.slice(2);
const read = path => readFileSync(new URL(path, import.meta.url), 'utf8');
const files = Object.fromEntries(linkedFiles.map(name => [name, read('fixtures/linked/' + name)]));
printRecorded(files, options.filter(arg => arg !== '--standalone'));
if (options.includes('--standalone')) {
  const directory = new URL('./dist/', import.meta.url);
  const target = new URL('untp-offline.mjs', directory);
  mkdirSync(directory, { recursive: true });
  const source = read('offline-verifier.mjs');
  const call = 'printRecorded(' + JSON.stringify(files, null, 2) + ');\n';
  writeFileSync(target, source + '\n' + call);
  console.error('Saved standalone replay in', fileURLToPath(target));
}
