#!/bin/sh
# Makes a 40 second test clip once, and some music (below): an MP4 and the same as HLS with fMP4
# segments of 4 seconds. Run it inside flock when other jobs share the machine.
set -e
cd "$(dirname "$0")"
# Music: 8 seconds of a tone in three formats, and the same as HLS with 6 second segments.
# It goes to music/, which git ignores.
if [ ! -f music/hls/index.m3u8 ]; then
  mkdir -p music/hls
  ffmpeg -v error -y -f lavfi -i sine=frequency=330:sample_rate=44100 -t 8 -b:a 64k music/tone.mp3
  ffmpeg -v error -y -f lavfi -i sine=frequency=330:sample_rate=44100 -t 8 music/tone.flac
  ffmpeg -v error -y -f lavfi -i sine=frequency=330:sample_rate=44100 -t 8 -c:a aac -b:a 64k music/tone.m4a
  ffmpeg -v error -y -i music/tone.m4a -c copy -f hls -hls_time 6 -hls_playlist_type vod -hls_segment_type fmp4 \
    -hls_fmp4_init_filename init.mp4 -hls_segment_filename 'music/hls/%d.m4s' music/hls/index.m3u8
fi
# Photos: eight invented pictures, each as a thumb and a view, in three shapes (mock/photos.js). They go to media/photos/.
if [ ! -f media/photos/7-view.jpg ]; then
  mkdir -p media/photos
  for k in 0 1 2 3 4 5 6 7; do
    case $((k % 3)) in 0) t=480x320; v=1280x853;; 1) t=320x480; v=853x1280;; 2) t=480x480; v=1280x1280;; esac
    for n in thumb view; do
      if [ $n = thumb ]; then s=$t; else s=$v; fi
      ffmpeg -v error -y -f lavfi -i "gradients=s=$s:c0=0x$(printf '%02x%02x%02x' $((k*30+20)) $((200-k*20)) $((90+k*15))):c1=0x$(printf '%02x%02x%02x' $((230-k*25)) $((60+k*20)) $((120+k*10))):c2=0x203050:n=3:seed=$k:speed=0" -frames:v 1 -q:v 5 media/photos/$k-$n.jpg
    done
  done
fi
[ -f media/hls/index.m3u8 ] && exit 0
mkdir -p media/hls
ffmpeg -v error -y -f lavfi -i testsrc2=size=640x360:rate=24 -f lavfi -i sine=frequency=440:sample_rate=44100 -t 40 \
  -c:v libx264 -preset veryfast -g 48 -keyint_min 48 -sc_threshold 0 -pix_fmt yuv420p -c:a aac -b:a 64k \
  -movflags +faststart media/clip.mp4
ffmpeg -v error -y -i media/clip.mp4 -c copy -f hls -hls_time 4 -hls_playlist_type vod -hls_segment_type fmp4 \
  -hls_fmp4_init_filename init.mp4 -hls_segment_filename 'media/hls/%d.m4s' media/hls/index.m3u8
