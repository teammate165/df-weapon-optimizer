import {fork} from 'node:child_process';
import {fileURLToPath} from 'node:url';
import {rankGpuStarts} from './ordinary_gpu_rank.mjs';

function runPatternProcess(rows, timeout, signal) {
  signal?.throwIfAborted();
  return new Promise((resolve, reject) => {
    const child = fork(fileURLToPath(new URL('./ordinary_gpu_pattern_process.mjs', import.meta.url)), {
      execArgv: [], serialization: 'advanced', stdio: ['ignore', 'ignore', 'ignore', 'ipc'], windowsHide: true,
    });
    let finished = false;
    const abort = () => finish(signal.reason ?? Error('Aborted'));
    const timer = setTimeout(() => finish(Error('WebGPU startup or scoring timed out')), timeout);
    function finish(error, report) {
      if (finished) return;
      finished = true;
      clearTimeout(timer);
      signal?.removeEventListener('abort', abort);
      child.kill();
      if (error) reject(error);
      else resolve(report);
    }
    signal?.addEventListener('abort', abort, {once: true});
    child.once('error', finish);
    child.once('exit', (code, name) => finish(Error(`WebGPU process exited (${code ?? name})`)));
    child.once('message', report => finish(report.error ? Error(report.error) : null, report));
    child.send(rows, error => { if (error) finish(error); });
  });
}

export function rankOrdinaryGpuStarts(input, modules, partitions, deadline) {
  return rankGpuStarts(input, modules, partitions, deadline, runPatternProcess);
}
