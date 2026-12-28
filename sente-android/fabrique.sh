#!/bin/bash
# Fabrique sente.apk avec les seuls outils du SDK Android (aucune bibliothèque extérieure).
# Demande : ANDROID_HOME, CLE (keystore), CLE_MDP, VERSION (numéro croissant)
set -euo pipefail
cd "$(dirname "$0")"; O=sortie; rm -rf $O; mkdir -p $O/gen $O/classes $O/assets/sente $O/dex
BT=$(ls -d "$ANDROID_HOME"/build-tools/3[5-9].* | sort -V | tail -1); JAR=$ANDROID_HOME/platforms/android-35/android.jar
cp -r ../sente/. $O/assets/sente/
"$BT/aapt2" compile --dir res -o $O/res.zip
"$BT/aapt2" link -o $O/base.apk -I "$JAR" --manifest AndroidManifest.xml --java $O/gen ${ESSAI:+--debug-mode} -A $O/assets --min-sdk-version 29 --target-sdk-version 35 --version-code "$VERSION" --version-name "1.$VERSION" $O/res.zip
javac -encoding UTF-8 -nowarn --release 17 -cp "$JAR" -d $O/classes $(find src $O/gen -name '*.java')
"$BT/d8" --release --min-api 29 --lib "$JAR" --output $O/dex $(find $O/classes -name '*.class')
(cd $O/dex && zip -q ../base.apk classes.dex)
"$BT/zipalign" -f 4 $O/base.apk $O/sente.apk
"$BT/apksigner" sign --ks "$CLE" --ks-pass "pass:$CLE_MDP" --ks-key-alias sente $O/sente.apk
"$BT/apksigner" verify --print-certs $O/sente.apk | head -3; ls -la $O/sente.apk
