package com.acme.store;

import static com.acme.util.Strings.normalise;

import com.acme.util.Strings;

public class MemoryStore extends AbstractStore {
    private final Stats stats = new Stats(); // -> com/acme/store/MemoryStore.java::MemoryStore.Stats

    public MemoryStore() {
        this("default"); // -> com/acme/store/MemoryStore.java::MemoryStore
    }

    public MemoryStore(String seed) {
        super(); // -> none
        put(seed, Strings.repeat(seed, 2)); // -> com/acme/store/AbstractStore.java::AbstractStore.put, com/acme/util/Strings.java::Strings.repeat
    }

    @Override
    public String load(String key) {
        stats.hit(); // -> com/acme/store/MemoryStore.java::MemoryStore.Stats.hit
        audit(key); // -> com/acme/store/MemoryStore.java::MemoryStore.audit
        return data.get(normalise(key)); // -> com/acme/util/Strings.java::Strings.normalise
    }

    @Override
    protected void audit(String key) {
        super.audit("memory " + key); // -> com/acme/store/AbstractStore.java::AbstractStore.audit
    }

    static class Stats {
        int hits;

        void hit() {
            hits++;
        }
    }
}
