package com.acme.app;

import com.acme.store.*;
import java.util.List;
import java.util.Optional;

public class Service {
    private final Store store;
    private Stats stats;

    public Service(Store store) {
        this.store = store;
        this.stats = new Stats(); // -> com/acme/app/Stats.java::Stats
    }

    public String find(String key) {
        stats.hit(); // -> com/acme/app/Stats.java::Stats.hit
        return store.loadOr(key, "none"); // -> com/acme/store/Store.java::Store.loadOr
    }

    public List<String> findAll(List<String> keys) {
        return keys.stream().map(this::find).toList(); // -> com/acme/app/Service.java::Service.find
    }

    Service self() {
        return this;
    }

    public static void main(String[] args) {
        var service = new Service(new MemoryStore()); // -> com/acme/app/Service.java::Service, com/acme/store/MemoryStore.java::MemoryStore
        service.self().find("a"); // -> com/acme/app/Service.java::Service.self, com/acme/app/Service.java::Service.find
        Optional.of("x").map(k -> service.find(k)); // -> com/acme/app/Service.java::Service.find
        Runnable load = () -> {};
        load.run(); // -> external
        for (Stats s : List.of(new Stats())) { // -> com/acme/app/Stats.java::Stats
            s.hit(); // -> com/acme/app/Stats.java::Stats.hit
        }
        Stats.shared().hit(); // -> com/acme/app/Stats.java::Stats.shared, com/acme/app/Stats.java::Stats.hit
    }
}
