package com.acme.store;

import java.util.HashMap;
import java.util.Map;

abstract class AbstractStore implements Store {
    protected final Map<String, String> data = new HashMap<>(); // -> external

    protected void audit(String key) {
        System.out.println(key); // -> external
    }

    void put(String key, String value) {
        data.put(key, value); // -> external
        audit(key); // -> com/acme/store/AbstractStore.java::AbstractStore.audit | com/acme/store/MemoryStore.java::MemoryStore.audit
    }
}
