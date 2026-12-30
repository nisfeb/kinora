#!/usr/bin/env bash
# Builds tv/build/kinora-tv.apk with the Android SDK alone, no Gradle. Needs
# JDK 17 or newer. The APK is signed with a key made here on the first build.
# Keep that key: Android takes an update only from the same one.
set -euo pipefail
cd "$(dirname "$0")"
SDK=${ANDROID_HOME:-$HOME/Android/Sdk}
KEY=${KINORA_TV_KEY:-$HOME/.config/kinora-tv.jks}
if [[ -z ${JAVA_HOME:-} && -d /usr/lib/jvm/java-21-openjdk ]]; then export JAVA_HOME=/usr/lib/jvm/java-21-openjdk; fi
[[ -z ${JAVA_HOME:-} ]] || PATH=$JAVA_HOME/bin:$PATH
B=$SDK/build-tools/35.0.0 JAR=$SDK/platforms/android-35/android.jar
[[ -x $B/aapt2 && -f $JAR ]] || { echo "install build-tools;35.0.0 and platforms;android-35 in $SDK" >&2; exit 1; }

rm -rf build; mkdir -p build/{gen,classes,test}
javac -d build/test src/com/nisfeb/kinora/Address.java test/AddressTest.java
java -cp build/test com.nisfeb.kinora.AddressTest

"$B/aapt2" compile --dir res -o build/res.zip
"$B/aapt2" link -o build/raw.apk -I "$JAR" --manifest AndroidManifest.xml --java build/gen build/res.zip
javac -Xlint:-options --release 17 -cp "$JAR" -d build/classes $(find src build/gen -name '*.java')
"$B/d8" --release --min-api 24 --lib "$JAR" --output build $(find build/classes -name '*.class')
(cd build && zip -q raw.apk classes.dex)
"$B/zipalign" -f 4 build/raw.apk build/aligned.apk
if [[ ! -f $KEY ]]; then
  mkdir -p "$(dirname "$KEY")"
  (umask 077; keytool -genkeypair -keystore "$KEY" -storepass kinora -alias kinora -dname CN=Kinora -keyalg RSA -keysize 3072 -validity 20000 2>/dev/null)
  echo "made a signing key: $KEY"
fi
"$B/apksigner" sign --ks "$KEY" --ks-pass pass:kinora --out build/kinora-tv.apk build/aligned.apk
"$B/apksigner" verify build/kinora-tv.apk
echo "tv/build/kinora-tv.apk $(stat -c %s build/kinora-tv.apk) bytes"
