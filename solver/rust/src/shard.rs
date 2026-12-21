//! A hash map split into independently locked shards, for caches that every worker reads on hot paths (the node
//! bound's firing-schedule cache, the Gun Stability cache). Values are pure functions of their keys, so which
//! worker fills an entry, or an entry evicted and recomputed, never changes a result.
use std::collections::HashMap;
use std::hash::{BuildHasher, Hash, RandomState};
use std::sync::Mutex;

const SHARDS: usize = 64;

pub struct Sharded<K, V> {
    shards: Vec<Mutex<HashMap<K, V>>>,
    hasher: RandomState,
    /// Entries per shard before that shard is cleared (usize::MAX: never).
    cap: usize,
}

impl<K: Hash + Eq, V: Clone> Sharded<K, V> {
    /// `total_cap` bounds the whole map (each shard holds at most total_cap / SHARDS, at least 1).
    pub fn new(total_cap: usize) -> Sharded<K, V> {
        Sharded {
            shards: (0..SHARDS).map(|_| Mutex::new(HashMap::new())).collect(),
            hasher: RandomState::new(),
            cap: if total_cap == usize::MAX { usize::MAX } else { (total_cap / SHARDS).max(1) },
        }
    }

    fn shard<Q: Hash + ?Sized>(&self, key: &Q) -> &Mutex<HashMap<K, V>> {
        &self.shards[(self.hasher.hash_one(key) >> 40) as usize % SHARDS]
    }

    pub fn get<Q>(&self, key: &Q) -> Option<V>
    where
        K: std::borrow::Borrow<Q>,
        Q: Hash + Eq + ?Sized,
    {
        self.shard(key).lock().unwrap_or_else(|e| e.into_inner()).get(key).cloned()
    }

    pub fn insert(&self, key: K, value: V) {
        let mut map = self.shard(&key).lock().unwrap_or_else(|e| e.into_inner());
        if map.len() >= self.cap {
            map.clear();
        }
        map.insert(key, value);
    }
}
