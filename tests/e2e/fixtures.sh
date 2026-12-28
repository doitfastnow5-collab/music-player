#!/bin/sh
# Generates test tones only. Nothing here is part of the app.
D=${1:?dir}; mkdir -p "$D"; cd "$D" || exit 1
ff() { ffmpeg -v error -y "$@"; }
ff -f lavfi -i color=red:s=400x300 -frames:v 1 red.jpg; ff -f lavfi -i color=blue:s=300x300 -frames:v 1 blue.png
i=1; for n in Alpha Bravo Charlie Delta; do
 ff -f lavfi -i "sine=frequency=$((200*i)):duration=4" -i red.jpg -map 0:a -map 1:v -c:v copy -disposition:v attached_pic -metadata title="$n" -metadata artist="Tone Band" -metadata album="Tones" -metadata track=$i -id3v2_version 3 "$n.mp3"; i=$((i+1)); done
ff -f lavfi -i "sine=frequency=900:duration=40" -metadata title="שיר ארוך" -metadata artist="זמר" -metadata album="אלבום" long.flac
ff -f lavfi -i "sine=frequency=700:duration=30" "Some Artist - Untagged.wav"
ff -f lavfi -i "sine=frequency=500:duration=4" -metadata title="Opus Song" o.opus
echo "this is not audio" > fake.mp3; : > empty.mp3; head -c 3000 /dev/urandom > noise.m4a
