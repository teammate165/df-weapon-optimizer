// Node host for builder/accelerated-wasm-worker.mjs's message protocol (tests only): the browser runs the same
// runAcceleratedWasm in a module Worker.
import {parentPort} from 'node:worker_threads';
import {handleWorkerMessage} from '../../builder/accelerated-wasm.mjs';

parentPort.on('message', data => handleWorkerMessage(data, message => parentPort.postMessage(message)));
