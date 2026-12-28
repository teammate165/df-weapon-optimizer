//! Freed blocks up to 8 KB are kept per thread and per power of two, and handed out again: a bound makes hundreds of short
//! lists. A block may be freed by another thread than took it. A thread's blocks stay taken until it calls `give_back`.
use std::alloc::{GlobalAlloc, Layout, System};
use std::cell::Cell;

/// Never inlined: copies at every use made the site download 80 KB larger and nothing faster.
pub struct Lists;
const CLASSES: usize = 14;
thread_local! { static FREE: [Cell<*mut u8>; CLASSES] = const { [const { Cell::new(std::ptr::null_mut()) }; CLASSES] }; }

/// From the system. In WebAssembly it grows the memory 64 KB at a time, which took a tenth of a solve; once it has to, it
/// gets the next `ROOM` in one step.
unsafe fn system(l: Layout) -> *mut u8 {
    #[cfg(target_arch = "wasm32")]
    {
        const ROOM: Layout = unsafe { Layout::from_size_align_unchecked(32 << 20, 16) };
        let before = core::arch::wasm32::memory_size(0);
        let p = unsafe { System.alloc(l) };
        if core::arch::wasm32::memory_size(0) != before {
            let room = unsafe { System.alloc(ROOM) };
            if !room.is_null() { unsafe { System.dealloc(room, ROOM) } }
        }
        p
    }
    #[cfg(not(target_arch = "wasm32"))]
    unsafe { System.alloc(l) }
}

fn class(l: Layout) -> Option<usize> {
    let n = l.size().max(16).next_power_of_two().trailing_zeros() as usize;
    (n < CLASSES && l.align() <= 16).then_some(n)
}

/// Hands this thread's kept blocks back to the system: before a thread ends, or they are lost.
pub fn give_back() {
    let _ = FREE.try_with(|f| for (n, kept) in f.iter().enumerate() {
        let mut p = kept.replace(std::ptr::null_mut());
        while !p.is_null() {
            unsafe {
                let next = *(p as *mut *mut u8);
                System.dealloc(p, Layout::from_size_align_unchecked(1 << n, 16));
                p = next;
            }
        }
    });
}

unsafe impl GlobalAlloc for Lists {
    #[inline(never)]
    unsafe fn alloc(&self, l: Layout) -> *mut u8 {
        let Some(n) = class(l) else { return unsafe { system(l) } };
        let kept = FREE.try_with(|f| { let p = f[n].get(); if !p.is_null() { f[n].set(unsafe { *(p as *mut *mut u8) }); } p }).unwrap_or(std::ptr::null_mut());
        if !kept.is_null() { return kept; }
        unsafe { system(Layout::from_size_align_unchecked(1 << n, 16)) }
    }
    #[inline(never)]
    unsafe fn dealloc(&self, p: *mut u8, l: Layout) {
        let Some(n) = class(l) else { return unsafe { System.dealloc(p, l) } };
        if FREE.try_with(|f| { unsafe { *(p as *mut *mut u8) = f[n].get(); } f[n].set(p); }).is_err() {
            unsafe { System.dealloc(p, Layout::from_size_align_unchecked(1 << n, 16)) }
        }
    }
    #[inline(never)]
    unsafe fn realloc(&self, p: *mut u8, l: Layout, size: usize) -> *mut u8 {
        let to = unsafe { Layout::from_size_align_unchecked(size, l.align()) };
        match (class(l), class(to)) {
            (Some(a), Some(b)) if a == b => p,
            (None, None) => unsafe { System.realloc(p, l, size) },
            _ => unsafe {
                let new = self.alloc(to);
                if !new.is_null() {
                    std::ptr::copy_nonoverlapping(p, new, l.size().min(size));
                    self.dealloc(p, l);
                }
                new
            },
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    /// Blocks keep their bytes when they grow and shrink across the sizes, are handed out again, and may end on another thread.
    #[test]
    fn blocks() {
        let l = |n: usize| Layout::from_size_align(n, 8).unwrap();
        unsafe {
            let mut p = Lists.alloc(l(24));
            for i in 0..24 { *p.add(i) = i as u8; }
            let mut size = 24;
            for next in [30, 100, 8192, 8193, 100_000, 9000, 700, 24] {
                p = Lists.realloc(p, l(size), next);
                size = next;
                assert!((0..24).all(|i| *p.add(i) == i as u8), "{next}");
            }
            Lists.dealloc(p, l(size));
            assert_eq!(Lists.alloc(l(32)), p, "handed out again");
            let at = p as usize;
            std::thread::spawn(move || { Lists.dealloc(at as *mut u8, l(32)); give_back(); assert!(FREE.with(|f| f.iter().all(|x| x.get().is_null()))); }).join().unwrap();
        }
        give_back();
    }
}
