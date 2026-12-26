import { writeFileSync, unlinkSync, readFileSync } from 'node:fs';
import { platformApp } from './service.mjs';
const port = Number(process.argv[2]);
const state = '.runtime/s13-preview.json';
const preview = await platformApp(port, 300);
const timer = setTimeout(stop, 4 * 60 * 60 * 1000);
let stopping = false;
async function stop() {
  if (stopping) return;
  stopping = true;
  clearTimeout(timer);
  await preview.close();
  unlinkSync(state);
  console.log('S13 stopped');
}
process.on('SIGUSR2', stop);
try {
  writeFileSync(
    state,
    JSON.stringify({
      pid: process.pid,
      port,
      start: readFileSync('/proc/self/stat', 'utf8').split(' ')[21],
      expires: new Date(Date.now() + 4 * 60 * 60 * 1000),
    }),
    { flag: 'wx', mode: 0o600 },
  );
  console.log('S13 ready', preview.origin);
} catch (e) {
  clearTimeout(timer);
  await preview.close();
  throw e;
}
