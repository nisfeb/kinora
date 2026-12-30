package com.nisfeb.kinora;

import java.net.URI;

/** Turns what somebody types into the origin of a Kinora, or null. */
final class Address {
    private Address() {}

    static String origin(String typed) {
        String s = typed == null ? "" : typed.trim();
        if (s.isEmpty() || s.length() > 300) return null;
        boolean bare = !s.contains("://");
        try {
            URI u = new URI(bare ? "http://" + s : s);
            String scheme = u.getScheme().toLowerCase(java.util.Locale.ROOT), host = u.getHost();
            if (host == null || u.getUserInfo() != null || !(scheme.equals("http") || scheme.equals("https"))) return null;
            host = host.toLowerCase(java.util.Locale.ROOT);
            // Plain HTTP is for the home network. Everywhere else a bare name means https.
            if (bare && !home(host)) scheme = "https";
            int port = u.getPort();
            if (port == 0 || port > 65535) return null;
            boolean usual = port == -1 || port == (scheme.equals("https") ? 443 : 80);
            return scheme + "://" + host + (usual ? "" : ":" + port);
        } catch (Exception e) {
            return null;
        }
    }

    static boolean home(String host) {
        if (host.startsWith("[")) return host.equals("[::1]") || host.matches("\\[(f[cd]|fe[89ab]).*");
        if (host.matches("\\d+\\.\\d+\\.\\d+\\.\\d+"))
            return host.matches("(10|127)\\..*|192\\.168\\..*|172\\.(1[6-9]|2\\d|3[01])\\..*|169\\.254\\..*|100\\.(6[4-9]|[7-9]\\d|1[01]\\d|12[0-7])\\..*");
        return !host.contains(".") || host.matches(".*\\.(local|lan|home|internal|home\\.arpa)");
    }

    /** Is url on this origin? Only such pages may open in the app. */
    static boolean same(String origin, String url) {
        return origin != null && url != null && (url.equals(origin) || url.startsWith(origin + "/"));
    }
}
