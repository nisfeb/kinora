package com.nisfeb.kinora;

public class AddressTest {
    static void eq(String typed, String want) {
        String got = Address.origin(typed);
        if (!java.util.Objects.equals(got, want)) throw new AssertionError(typed + " gave " + got + ", not " + want);
    }
    public static void main(String[] a) {
        eq("192.168.1.20:8480", "http://192.168.1.20:8480");
        eq(" http://mediabox:8480/#/owner ", "http://mediabox:8480");
        eq("mediabox.local:8480", "http://mediabox.local:8480");
        eq("100.101.2.3:8480", "http://100.101.2.3:8480");
        eq("Films.Example.com", "https://films.example.com");
        eq("films.example.com:8443/x", "https://films.example.com:8443");
        eq("8.8.8.8", "https://8.8.8.8");
        eq("172.32.0.1", "https://172.32.0.1");
        eq("http://films.example.com", "http://films.example.com");
        eq("https://films.example.com:443", "https://films.example.com");
        eq("[fd00::1]:8480", "http://[fd00::1]:8480");
        for (String bad : new String[] {"", "  ", null, "javascript://x", "file:///etc", "http://a@b.com", "a b", "http://", "x:99999", "x:0"}) eq(bad, null);
        String o = "http://mediabox:8480";
        if (!Address.same(o, o + "/#/x") || Address.same(o, "http://mediabox:84800/") || Address.same(o, "http://mediabox:8480.evil.com/") || Address.same(null, "x")) throw new AssertionError("same");
        System.out.println("address: ok");
    }
}
