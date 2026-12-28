#!/bin/bash
# Essai sur téléphone virtuel : ouvre l'appli, trace une boucle, lance l'essai à blanc, éteint l'écran.
mkdir -p resultats; P=fr.seb.sente; T=$1
adb install -r "$T" || exit 1
for x in ACCESS_FINE_LOCATION ACCESS_COARSE_LOCATION POST_NOTIFICATIONS; do adb shell pm grant $P android.permission.$x; done
adb logcat -c; adb emu geo fix 0.7720 47.2230; adb shell am start -W -n $P/.Ecran
for i in $(seq 12); do adb emu geo fix 0.7720 47.2230 >/dev/null; sleep 2; done
adb exec-out screencap -p > resultats/1.png
python3 "$(dirname "$0")/essai.py" 2>&1 | tee resultats/essai.txt
adb logcat -d -s Sente:* AndroidRuntime:E chromium:* > resultats/log.txt
exit 0
