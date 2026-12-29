package com.acme.store;

public interface Store {
    String load(String key);

    default String loadOr(String key, String fallback) {
        String value = load(key); // -> com/acme/store/Store.java::Store.load | com/acme/store/MemoryStore.java::MemoryStore.load
        return value == null ? fallback : value;
    }
}
