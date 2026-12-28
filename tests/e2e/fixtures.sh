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
rm -rf album album.zip photos.zip broken.zip; mkdir album; cp Alpha.mp3 "album/Tone Band - 01 Alpha.mp3"; cp Bravo.mp3 "album/Tone Band - 02 Bravo.mp3"; cp long.flac "album/03 שיר.flac"; cp red.jpg album/cover.jpg
zip -q -r album.zip album; zip -q photos.zip red.jpg blue.png; head -c 20000 album.zip > broken.zip
rm -rf one; mkdir one; ff -f lavfi -i "sine=frequency=300:duration=5" -metadata title="From Zip" -metadata artist="Zip Band" one/z.mp3; cp Alpha.mp3 one/; rm -f one.zip; zip -q -r one.zip one
