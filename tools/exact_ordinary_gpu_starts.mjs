import {fork} from 'node:child_process';
import {fileURLToPath} from 'node:url';
import {rankGpuStarts} from './ordinary_gpu_rank.mjs';

// Fork the WebGPU process immediately so Dawn's cold start overlaps the CPU sampling;
// score() later sends the rows to the warm device.
function openPatternProcess() {
  const child = fork(fileURLToPath(new URL('./ordinary_gpu_pattern_process.mjs', import.meta.url)), {
    execArgv: [], serialization: 'advanced', stdio: ['ignore', 'ignore', 'ignore', 'ipc'], windowsHide: true,
  });
  let failure, readyReport, pending;
  const settle = (error, report) => {
    if (error) failure ??= error;
    const waiting = pending;
    pending = undefined;
    if (waiting) waiting(failure, report);
  };
  child.once('error', error => settle(error));
  child.once('exit', (code, name) => settle(Error(`WebGPU process exited (${code ?? name})`)));
  child.on('message', report => {
    if (report.error) settle(Error(report.error));
    else if (report.ready) readyReport = report;
    else settle(null, report);
  });
  return {
    score(rows, timeout, signal) {
      signal?.throwIfAborted();
      if (failure) return Promise.reject(failure);
      return new Promise((resolve, reject) => {
        const abort = () => finish(signal.reason ?? Error('Aborted'));
        const timer = setTimeout(() => finish(Error(readyReport ? 'WebGPU scoring timed out'
          : 'WebGPU startup timed out')), timeout);
        function finish(error, report) {
          clearTimeout(timer);
          signal?.removeEventListener('abort', abort);
          pending = undefined;
          if (error) reject(error);
          else {
            const {ready, ...timings} = readyReport ?? {};
            resolve({...report, ...timings});
          }
        }
        pending = finish;
        signal?.addEventListener('abort', abort, {once: true});
        child.send(rows, error => { if (error) settle(error); });
      });
    },
    close() {
      child.kill();
    },
  };
}

export function rankOrdinaryGpuStarts(input, modules, partitions, deadline) {
  return rankGpuStarts(input, modules, partitions, deadline, openPatternProcess);
}
