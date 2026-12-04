const shader = `
@group(0) @binding(0) var<storage, read> rows: array<f32>;
@group(0) @binding(1) var<storage, read_write> scores: array<f32>;

fn position(base: u32, time: f32) -> f32 {
  var lo = 0u;
  var hi = 19u;
  while (hi - lo > 1u) {
    let mid = (hi + lo) / 2u;
    if (rows[base + mid * 3u + 2u] <= time) { lo = mid; }
    else { hi = mid; }
  }
  let a = base + lo * 3u;
  let b = a + 3u;
  return rows[a] + (rows[b] - rows[a]) * (time - rows[a + 2u]) / (rows[b + 2u] - rows[a + 2u]);
}

fn speed(base: u32, start: f32) -> f32 {
  return abs(position(base, start + 200.0) - position(base, start)) * 5.0;
}

@compute @workgroup_size(64)
fn main(@builtin(global_invocation_id) id: vec3u) {
  if (id.x >= arrayLength(&scores)) { return; }
  let base = id.x * 60u;
  let first = rows[base + 2u];
  let last = rows[base + 59u] - 200.0;
  var peak = max(speed(base, first), speed(base, last));
  var low = rows[base + 1u];
  var high = low;
  var distance = 0.0;
  for (var i = 0u; i < 20u; i++) {
    let offset = base + i * 3u;
    distance = max(distance, abs(rows[offset]));
    low = min(low, rows[offset + 1u]);
    high = max(high, rows[offset + 1u]);
    let time = rows[offset + 2u];
    if (time <= last) { peak = max(peak, speed(base, time)); }
    if (time - 200.0 >= first) { peak = max(peak, speed(base, time - 200.0)); }
  }
  var multiplier = 1.0;
  if (peak > 3.0) { multiplier = 4.0; }
  if (peak > 4.0) { multiplier = 6.0; }
  if (peak > 5.0) { multiplier = 10.0; }
  scores[id.x] = high - low + multiplier * distance;
}
`;

// Start adapter, device and shader compilation at once, so a caller can overlap the cold start
// (seconds on a loaded machine) with its own CPU work and score later on the warm device.
export function openGpuPatternScorer(gpu) {
  const opened = performance.now();
  let device, closed = false;
  const timings = {};
  const ready = (async () => {
    if (!gpu) throw Error('Hardware acceleration is unavailable');
    const adapter = await gpu.requestAdapter({powerPreference: 'high-performance'});
    if (!adapter || adapter.info?.isFallbackAdapter) throw Error('No compatible hardware adapter');
    timings.adapter_ms = performance.now() - opened;
    device = await adapter.requestDevice();
    if (closed) {
      device.destroy();
      throw Error('Hardware scorer is closed');
    }
    timings.device_ms = performance.now() - opened - timings.adapter_ms;
    const compileStart = performance.now();
    const pipeline = await device.createComputePipelineAsync({
      layout: 'auto', compute: {module: device.createShaderModule({code: shader})},
    });
    timings.compile_ms = performance.now() - compileStart;
    timings.startup_ms = performance.now() - opened;
    const {vendor, device: name} = adapter.info ?? {};
    return {pipeline, vendor, device: name};
  })();
  ready.catch(() => {});
  return {
    ready: ready.then(() => ({...timings})),
    async score(rows) {
      const {pipeline, vendor, device: name} = await ready;
      if (closed) throw Error('Hardware scorer is closed');
      const start = performance.now();
      const bytes = rows.length / 60 * Float32Array.BYTES_PER_ELEMENT;
      const input = device.createBuffer({size: rows.byteLength,
        usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST});
      const output = device.createBuffer({size: bytes, usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_SRC});
      const readback = device.createBuffer({size: bytes, usage: GPUBufferUsage.MAP_READ | GPUBufferUsage.COPY_DST});
      try {
        const group = device.createBindGroup({layout: pipeline.getBindGroupLayout(0), entries: [
          {binding: 0, resource: {buffer: input}}, {binding: 1, resource: {buffer: output}},
        ]});
        device.queue.writeBuffer(input, 0, rows);
        const encoder = device.createCommandEncoder();
        const pass = encoder.beginComputePass();
        pass.setPipeline(pipeline);
        pass.setBindGroup(0, group);
        pass.dispatchWorkgroups(Math.ceil(rows.length / 60 / 64));
        pass.end();
        encoder.copyBufferToBuffer(output, 0, readback, 0, bytes);
        device.queue.submit([encoder.finish()]);
        await readback.mapAsync(GPUMapMode.READ);
        const scores = new Float32Array(readback.getMappedRange()).slice();
        readback.unmap();
        return {scores, vendor, device: name, ...timings, dispatch_ms: performance.now() - start};
      } finally {
        input.destroy();
        output.destroy();
        readback.destroy();
      }
    },
    close() {
      closed = true;
      device?.destroy();
    },
  };
}

export async function gpuPatternScores(gpu, rows) {
  const scorer = openGpuPatternScorer(gpu);
  try {
    return await scorer.score(rows);
  } finally {
    scorer.close();
  }
}
