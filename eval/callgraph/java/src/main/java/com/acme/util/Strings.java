package com.acme.util;

public final class Strings {
    private Strings() {}

    public static String normalise(String s) {
        return s.trim().toLowerCase(); // -> external
    }

    public static String repeat(String s, int n) {
        return n <= 0 ? "" : s + repeat(s, n - 1); // -> com/acme/util/Strings.java::Strings.repeat
    }
}
