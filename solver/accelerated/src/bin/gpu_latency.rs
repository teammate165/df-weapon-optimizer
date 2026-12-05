//! Milestone 5 measurement: wgpu round-trip latency and throughput on this machine for a box-evaluation-sized
//! kernel (20-shot loop per element), single-threaded and with many threads sharing one device.
//! cargo run --release --features gpu --bin gpu_latency
use std::sync::Arc;
use std::time::Instant;
use wgpu::util::DeviceExt;

const SHADER: &str = r#"
@group(0) @binding(0) var<storage, read> input: array<vec4<f32>>;
@group(0) @binding(1) var<storage, read_write> output: array<vec2<f32>>;
@compute @workgroup_size(64)
fn main(@builtin(global_invocation_id) id: vec3<u32>) {
    let i = id.x;
    if (i >= arrayLength(&input)) { return; }
    let b = input[i];
    var px = 0.0; var py = 0.0; var hmax = 0.0; var ymin = 0.0; var ymax = 0.0;
    for (var k = 0u; k < 20u; k = k + 1u) {
        let c = f32(k) * 0.37;
        px = px + (sin(c) * b.x) / 10.0;
        py = py - (cos(c) * b.y) / 10.0;
        hmax = max(hmax, abs(px));
        ymin = min(ymin, py); ymax = max(ymax, py);
    }
    let kick = sqrt(b.z * b.z + b.w * b.w);
    output[i] = vec2<f32>(ymax - ymin + hmax, kick);
}
"#;

struct Gpu {
    device: wgpu::Device,
    queue: wgpu::Queue,
    pipeline: wgpu::ComputePipeline,
}

impl Gpu {
    fn new() -> Gpu {
        let instance = wgpu::Instance::new(wgpu::InstanceDescriptor::new_without_display_handle_from_env());
        let adapter = pollster::block_on(instance.request_adapter(&wgpu::RequestAdapterOptions {
            power_preference: wgpu::PowerPreference::HighPerformance,
            ..Default::default()
        }))
        .expect("no adapter");
        let info = adapter.get_info();
        eprintln!("adapter {} ({:?})", info.name, info.backend);
        let (device, queue) = pollster::block_on(adapter.request_device(&wgpu::DeviceDescriptor::default())).expect("no device");
        let module = device.create_shader_module(wgpu::ShaderModuleDescriptor { label: None, source: wgpu::ShaderSource::Wgsl(SHADER.into()) });
        let pipeline = device.create_compute_pipeline(&wgpu::ComputePipelineDescriptor {
            label: None,
            layout: None,
            module: &module,
            entry_point: Some("main"),
            compilation_options: Default::default(),
            cache: None,
        });
        Gpu { device, queue, pipeline }
    }

    /// One batch: upload, dispatch, read back (blocking).
    fn run(&self, data: &[[f32; 4]]) -> Vec<[f32; 2]> {
        let n = data.len();
        let input = self.device.create_buffer_init(&wgpu::util::BufferInitDescriptor {
            label: None,
            contents: bytemuck::cast_slice(data),
            usage: wgpu::BufferUsages::STORAGE,
        });
        let size = (n * 8) as u64;
        let output = self.device.create_buffer(&wgpu::BufferDescriptor { label: None, size, usage: wgpu::BufferUsages::STORAGE | wgpu::BufferUsages::COPY_SRC, mapped_at_creation: false });
        let read = self.device.create_buffer(&wgpu::BufferDescriptor { label: None, size, usage: wgpu::BufferUsages::MAP_READ | wgpu::BufferUsages::COPY_DST, mapped_at_creation: false });
        let bind = self.device.create_bind_group(&wgpu::BindGroupDescriptor {
            label: None,
            layout: &self.pipeline.get_bind_group_layout(0),
            entries: &[
                wgpu::BindGroupEntry { binding: 0, resource: input.as_entire_binding() },
                wgpu::BindGroupEntry { binding: 1, resource: output.as_entire_binding() },
            ],
        });
        let mut enc = self.device.create_command_encoder(&Default::default());
        {
            let mut pass = enc.begin_compute_pass(&Default::default());
            pass.set_pipeline(&self.pipeline);
            pass.set_bind_group(0, &bind, &[]);
            pass.dispatch_workgroups(n.div_ceil(64) as u32, 1, 1);
        }
        enc.copy_buffer_to_buffer(&output, 0, &read, 0, size);
        let index = self.queue.submit([enc.finish()]);
        let slice = read.slice(..);
        slice.map_async(wgpu::MapMode::Read, |r| r.expect("map"));
        self.device.poll(wgpu::PollType::Wait { submission_index: Some(index), timeout: None }).expect("poll");
        let out = bytemuck::cast_slice::<u8, [f32; 2]>(&slice.get_mapped_range().expect("range")).to_vec();
        read.unmap();
        out
    }
}

fn main() {
    let t = Instant::now();
    let gpu = Arc::new(Gpu::new());
    println!("init {:.0} ms", t.elapsed().as_secs_f64() * 1e3);
    let make = |n: usize| -> Vec<[f32; 4]> { (0..n).map(|i| [1.0 + i as f32 * 1e-3, 2.0, 0.5, 0.25]).collect() };
    gpu.run(&make(64));
    for n in [64usize, 128, 512, 1024, 4096, 16384, 65536, 262144] {
        let data = make(n);
        let reps = (2_000_000 / n).clamp(20, 2000);
        let t = Instant::now();
        for _ in 0..reps {
            std::hint::black_box(gpu.run(&data));
        }
        let per = t.elapsed().as_secs_f64() / reps as f64;
        println!("1 thread  batch {n:>6}: {:>8.1} us/call, {:>7.3} us/element", per * 1e6, per * 1e6 / n as f64);
    }
    for threads in [4usize, 24] {
        for n in [128usize, 1024] {
            let reps = 200;
            let t = Instant::now();
            std::thread::scope(|s| {
                for _ in 0..threads {
                    let gpu = gpu.clone();
                    s.spawn(move || {
                        let data = make(n);
                        for _ in 0..reps {
                            std::hint::black_box(gpu.run(&data));
                        }
                    });
                }
            });
            let calls = (threads * reps) as f64;
            let el = t.elapsed().as_secs_f64();
            println!("{threads:>2} threads batch {n:>5}: {:>8.1} us/call wall per thread, {:>7.0} calls/s total, {:>7.3} us/element", el / reps as f64 * 1e6, calls / el, el * 1e6 / (calls * n as f64));
        }
    }
}
