package com.acme.app;

class Stats {
    private static final Stats SHARED = new Stats(); // -> com/acme/app/Stats.java::Stats

    static Stats shared() {
        return SHARED;
    }

    void hit() {
        report(new Object() { // -> com/acme/app/Stats.java::Stats.report
            void hit() {}
        });
    }

    private void report(Object o) {
        o.toString(); // -> external
    }
}
