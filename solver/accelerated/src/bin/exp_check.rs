//! Check binary for the V8 `Math.exp` port (`tests/accelerated_exp.mjs`).
//! Reads one f64 bit pattern per line from stdin (16 hex digits) and prints `exp(x)`'s bit pattern per line.
use std::io::{self, BufRead, BufWriter, Write};

fn main() {
    let stdin = io::stdin().lock();
    let mut out = BufWriter::with_capacity(1 << 20, io::stdout().lock());
    for (index, line) in stdin.lines().enumerate() {
        let line = line.expect("read stdin");
        let text = line.trim();
        if text.is_empty() {
            continue;
        }
        let bits = u64::from_str_radix(text, 16).unwrap_or_else(|_| {
            eprintln!("line {}: not a 64-bit hex pattern: {text:?}", index + 1);
            std::process::exit(1);
        });
        let result = accelerated::exp::exp(f64::from_bits(bits));
        writeln!(out, "{:016X}", result.to_bits()).expect("write stdout");
    }
    out.flush().expect("flush stdout");
}
