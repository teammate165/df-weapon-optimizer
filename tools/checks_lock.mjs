// One long check at a time on this machine: the Node side of tools/checks_lock.py (same port, same message).
// `await holdChecks('verify_rust')` waits its turn and holds the lock until this process ends.
import {spawnSync} from 'node:child_process';
import net from 'node:net';
import {fileURLToPath} from 'node:url';

const port = Number(process.env.DF_CHECKS_PORT ?? 47653), host = '127.0.0.1';
const root = fileURLToPath(new URL('..', import.meta.url));

const holder = () => new Promise(done => {
  let text = '';
  const link = net.connect({port, host}).setTimeout(2000, () => link.destroy());
  link.on('data', chunk => { text += chunk; }).on('error', () => {}).on('close', () => done(text || 'another check'));
});

/** Is Delta Force running here? It takes the fast cores, so timings taken beside it compare with nothing. */
export const gameRunning = () => process.platform === 'win32' &&
  /DeltaForceClient/i.test(spawnSync('tasklist', ['/NH', '/FI', 'IMAGENAME eq DeltaForceClient*'], {encoding: 'utf8', windowsHide: true}).stdout ?? '');

export async function holdChecks(name) {
  if (process.env.DF_CHECKS_HELD) return;
  const message = `${name} (pid ${process.pid}, ${root}, since ${new Date().toTimeString().slice(0, 5)})`;
  for (let told; ;) {
    const server = net.createServer(link => link.on('error', () => {}).end(message));
    const error = await new Promise(done => server.once('error', done).listen({port, host, exclusive: true}, () => done()));
    if (!error) {
      server.unref();
      process.env.DF_CHECKS_HELD = '1';
      return;
    }
    if (error.code !== 'EADDRINUSE') throw error;
    const now = await holder();
    if (now !== told) console.log(`waiting for ${told = now}`);
    await new Promise(done => setTimeout(done, 2000));
  }
}
