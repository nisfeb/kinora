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
[ -f media/hls/index.m3u8 ] && exit 0
mkdir -p media/hls
ffmpeg -v error -y -f lavfi -i testsrc2=size=640x360:rate=24 -f lavfi -i sine=frequency=440:sample_rate=44100 -t 40 \
  -c:v libx264 -preset veryfast -g 48 -keyint_min 48 -sc_threshold 0 -pix_fmt yuv420p -c:a aac -b:a 64k \
  -movflags +faststart media/clip.mp4
ffmpeg -v error -y -i media/clip.mp4 -c copy -f hls -hls_time 4 -hls_playlist_type vod -hls_segment_type fmp4 \
  -hls_fmp4_init_filename init.mp4 -hls_segment_filename 'media/hls/%d.m4s' media/hls/index.m3u8
