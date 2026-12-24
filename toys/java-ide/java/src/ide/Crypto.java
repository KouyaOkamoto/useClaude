package ide;

import java.nio.charset.StandardCharsets;
import java.security.InvalidKeyException;
import java.security.NoSuchAlgorithmException;
import java.security.Provider;
import java.security.Security;
import java.security.spec.InvalidKeySpecException;
import java.security.spec.KeySpec;
import javax.crypto.SecretKey;
import javax.crypto.SecretKeyFactory;
import javax.crypto.SecretKeyFactorySpi;
import javax.crypto.interfaces.PBEKey;
import javax.crypto.spec.PBEKeySpec;

/**
 * PBKDF2（パスワードのハッシュ）を、ブラウザーの暗号機能（WebCrypto）で計算する。結果は JDK と同じ。
 * わざと重くしてある計算なので、ブラウザーの中の Java では、本物の数百倍の時間がかかってしまう。
 * できないとき（ブラウザーが断ったときなど）は、JDK のもので計算する。
 */
final class Crypto extends Provider {
    private static final long serialVersionUID = 1L;

    private Crypto() {
        super("JavaIDE", "1.0", "PBKDF2 (WebCrypto)");
        for (String hash : new String[] {"SHA1", "SHA256", "SHA384", "SHA512"}) {
            String name = "PBKDF2WithHmac" + hash;
            putService(new Service(this, "SecretKeyFactory", name, Factory.class.getName(), null, null) {
                @Override public Object newInstance(Object parameter) { return new Factory(name, hash.replace("SHA", "SHA-")); }
            });
        }
    }

    static void install() { Security.insertProviderAt(new Crypto(), 1); }

    private static final class Factory extends SecretKeyFactorySpi {
        private final String name;
        private final String hash;

        Factory(String name, String hash) {
            this.name = name;
            this.hash = hash;
        }

        private SecretKeyFactory original() {
            try {
                return SecretKeyFactory.getInstance(name, Security.getProvider("SunJCE"));
            } catch (NoSuchAlgorithmException e) {
                throw new IllegalStateException(e);
            }
        }

        @Override protected SecretKey engineGenerateSecret(KeySpec spec) throws InvalidKeySpecException {
            // 間違った使い方の例外は、JDK に出させる
            if (!(spec instanceof PBEKeySpec p) || p.getSalt() == null || p.getIterationCount() < 1 || p.getKeyLength() < 8 || p.getKeyLength() % 8 != 0) return original().generateSecret(spec);
            char[] password = p.getPassword();
            byte[] made = Native.pbkdf2(hash, new String(password).getBytes(StandardCharsets.UTF_8), p.getSalt(), p.getIterationCount(), p.getKeyLength());
            return made == null || made.length * 8 != p.getKeyLength() ? original().generateSecret(spec) : new Key(name, password, p.getSalt(), p.getIterationCount(), made);
        }

        @Override protected KeySpec engineGetKeySpec(SecretKey key, Class<?> type) throws InvalidKeySpecException {
            if (key instanceof Key k && type != null && type.isAssignableFrom(PBEKeySpec.class)) return new PBEKeySpec(k.password, k.salt, k.iterations, k.made.length * 8);
            return original().getKeySpec(key, type);
        }

        @Override protected SecretKey engineTranslateKey(SecretKey key) throws InvalidKeyException { return key instanceof Key ? key : original().translateKey(key); }
    }

    private static final class Key implements PBEKey {
        private static final long serialVersionUID = 1L;
        private final String name;
        private final char[] password;
        private final byte[] salt;
        private final int iterations;
        private final byte[] made;

        Key(String name, char[] password, byte[] salt, int iterations, byte[] made) {
            this.name = name;
            this.password = password;
            this.salt = salt;
            this.iterations = iterations;
            this.made = made;
        }

        @Override public String getAlgorithm() { return name; }
        @Override public String getFormat() { return "RAW"; }
        @Override public byte[] getEncoded() { return made.clone(); }
        @Override public char[] getPassword() { return password.clone(); }
        @Override public byte[] getSalt() { return salt.clone(); }
        @Override public int getIterationCount() { return iterations; }
        @Override public int hashCode() { return java.util.Arrays.hashCode(made) ^ name.toLowerCase(java.util.Locale.ENGLISH).hashCode(); }
        @Override public boolean equals(Object o) { return o == this || o instanceof SecretKey k && name.equalsIgnoreCase(k.getAlgorithm()) && "RAW".equalsIgnoreCase(k.getFormat()) && java.security.MessageDigest.isEqual(made, k.getEncoded()); }
    }
}
