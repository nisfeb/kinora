#!/usr/bin/env bash
# Verify fixtures made by make.sh. Usage: fixtures/check.sh [OUTDIR]. Non-zero exit on any mismatch.
set -uo pipefail
OUT=${1:-$HOME/.cache/kinora-fixtures}
M="$OUT/Movies" T="$OUT/TV"
FAILS=0
ok() { # ok DESC EXPECTED ACTUAL
  if [[ $2 == "$3" ]]; then echo "ok   $1"; else echo "FAIL $1: expected '$2' got '$3'"; FAILS=$((FAILS + 1)); fi
}
pr() { ffprobe -v error "$@" 2>/dev/null; }
codecs() { pr -show_entries stream=codec_name -of csv=p=0 "$1" | paste -sd' '; }
dur() { pr -show_entries format=duration -of csv=p=0 "$1" | awk '{printf "%d", $1 + 0.5}'; }
tags() { pr -select_streams "$2" -show_entries stream_tags=language -of csv=p=0 "$1" | paste -sd' '; }
gaps() { # distinct keyframe gaps in whole seconds
  pr -select_streams v:0 -show_entries packet=pts_time,flags -of csv=p=0 "$1" | awk -F, '$2 ~ /K/ {print $1}' | sort -n |
    awk 'NR>1{printf "%.0f\n", $1-p}{p=$1}' | sort -n | uniq | paste -sd' '
}
# counter FILE K: decode the 16 squares of frame K and compare
counter() {
  local f=$1 k=$2 t bits n=0 v
  t=$(awk -v k="$k" 'BEGIN{printf "%.4f", (k - 0.25) / 24}')
  bits=$(ffmpeg -nostdin -v error -ss "$t" -i "$f" -frames:v 1 -vf "crop=iw:iw/16:0:0,scale=16:1:flags=area,format=gray" -f rawvideo - | od -An -tu1 -v)
  for v in $bits; do n=$((n * 2 + (v > 128 ? 1 : 0))); done
  ok "counter $(basename "$f") frame $k" "$k" "$n"
}
counters() { # counters FILE DURATION: three frames
  counter "$1" 24; counter "$1" $(($2 * 12)); counter "$1" $((($2 - 2) * 24))
}
# file F DURATION VIDEO_CODEC AUDIO_CODEC...
file() {
  local f=$1 d=$2; shift 2
  [[ -f $f ]] || { echo "FAIL missing $f"; FAILS=$((FAILS + 1)); return; }
  ok "codecs $(basename "$f")" "$*" "$(codecs "$f")"
  ok "duration $(basename "$f")" "$d" "$(dur "$f")"
  counters "$f" "$d"
}
moov_at() { grep -abo moov "$1" | head -1 | cut -d: -f1; }

if [[ ${KINORA_ONLY:-} != music ]]; then   # KINORA_ONLY=music checks the Music folder alone
H="$M/Harbor Lights (2001)"
file "$H/Harbor Lights (2001) - 720p.mp4" 90 h264 aac
file "$H/Harbor Lights (2001) - 1080p.mkv" 90 h264 aac
ok "harbor 720p keyframe every 2 s" 2 "$(gaps "$H/Harbor Lights (2001) - 720p.mp4")"
ok "harbor 720p faststart" yes "$([[ $(moov_at "$H/Harbor Lights (2001) - 720p.mp4") -lt 4096 ]] && echo yes || echo no)"
ok "harbor 1080p size" 1920x1080 "$(pr -select_streams v -show_entries stream=width,height -of csv=s=x:p=0 "$H/Harbor Lights (2001) - 1080p.mkv")"

I="$M/Iron Valley (2010)/Iron Valley (2010).mkv"
file "$I" 60 hevc ac3
ok "iron ac3 channels" 6 "$(pr -select_streams a -show_entries stream=channels -of csv=p=0 "$I")"
ok "iron irregular keyframes" yes "$([[ $(gaps "$I" | wc -w) -ge 3 ]] && echo yes || echo no)"

file "$M/Paper Moons (2019)/Paper Moons (2019).mkv" 60 av1 opus

N="$M/Night Ferry (1998)/Night Ferry (1998).mkv"
file "$N" 120 h264 aac aac subrip
ok "night audio languages" "eng spa" "$(tags "$N" a)"
ok "night sub language" eng "$(tags "$N" s)"
g=$(gaps "$N")
ok "night irregular keyframes (>=4 distinct gaps, all 1..9 s)" yes "$([[ $(wc -w <<<"$g") -ge 4 && $(awk '{print $1}' <<<"$g") -ge 1 && $(awk '{print $NF}' <<<"$g") -le 9 ]] && echo yes || echo no)"
ok "night B-frames" yes "$([[ $(pr -show_entries stream=has_b_frames -select_streams v -of csv=p=0 "$N") -ge 1 ]] && echo yes || echo no)"
ok "night chapters" "Intro Main Credits" "$(pr -show_chapters -of default=nw=1 "$N" | grep -o 'TAG:title=.*' | cut -d= -f2 | paste -sd' ')"
[[ -f "$M/Night Ferry (1998)/Night Ferry (1998).es.srt" && -f "$M/Night Ferry (1998)/Night Ferry (1998).en.forced.srt" ]] || { echo "FAIL night external srt"; FAILS=$((FAILS + 1)); }

G="$M/Glass Garden (2015)/Glass Garden (2015).mkv"
file "$G" 60 h264 aac hdmv_pgs_subtitle
grep -q '<mpaa>' "$M/Glass Garden (2015)/movie.nfo" && { echo "FAIL glass nfo has a rating"; FAILS=$((FAILS + 1)); }

Q="$M/Quiet Storm (2022)/Quiet Storm (2022).mp4"
file "$Q" 60 h264 aac
ok "quiet moov at end" yes "$([[ $(moov_at "$Q") -gt $(($(stat -c %s "$Q") / 2)) ]] && echo yes || echo no)"
grep -q '<tag>horror</tag>' "$M/Quiet Storm (2022)/movie.nfo" || { echo "FAIL quiet tag"; FAILS=$((FAILS + 1)); }

L="$M/Long Road (2005)/Long Road (2005).mkv"
file "$L" 1320 h264 aac
ok "long size" 320x180 "$(pr -select_streams v -show_entries stream=width,height -of csv=s=x:p=0 "$L")"
ok "long keyframe every 1 s" 1 "$(gaps "$L")"
counter "$L" 31000

file "$M/No Info Here.mkv" 30 h264 aac
B="$M/Broken (2020)/Broken (2020).mkv"
if [[ -s $B ]] && ! ffprobe -v quiet -show_streams "$B" >/dev/null 2>&1; then echo "ok   broken file exists and does not probe"; else echo "FAIL broken file"; FAILS=$((FAILS + 1)); fi

for f in "$T/Tide Pool/Season 01/Tide Pool - S01E01.mkv" "$T/Tide Pool/Season 01/Tide Pool - S01E02-E03.mkv" \
  "$T/Tide Pool/Season 02/Tide Pool - S02E01.mkv" "$T/Tide Pool/Season 02/Tide Pool - S02E02.mkv" \
  "$T/Low Harbor/Season 01/Low Harbor - S01E01.mkv" "$T/Low Harbor/Season 01/Low Harbor - S01E02.mkv"; do
  file "$f" 40 h264 aac
done

# ratings
for p in "Harbor Lights (2001)/movie.nfo:PG" "Iron Valley (2010)/movie.nfo:R" "Paper Moons (2019)/movie.nfo:G" "Night Ferry (1998)/movie.nfo:PG-13" \
  "Quiet Storm (2022)/movie.nfo:NC-17" "Long Road (2005)/movie.nfo:PG"; do
  ok "mpaa ${p%%/*}" "<mpaa>${p##*:}</mpaa>" "$(grep -o '<mpaa>.*</mpaa>' "$M/${p%%:*}")"
done
ok "mpaa Tide Pool" "<mpaa>TV-Y7</mpaa>" "$(grep -o '<mpaa>.*</mpaa>' "$T/Tide Pool/tvshow.nfo")"
ok "mpaa Low Harbor" "<mpaa>TV-MA</mpaa>" "$(grep -o '<mpaa>.*</mpaa>' "$T/Low Harbor/tvshow.nfo")"
ok "low harbor has no episode nfos" 0 "$(find "$T/Low Harbor/Season 01" -name '*.nfo' | wc -l)"
fi

# ---------- music ----------
U="$OUT/Music"
tagv() { pr -show_entries format_tags:stream_tags -of default=nw=1 "$1" | grep -i "^TAG:$2=" | head -1 | cut -d= -f2-; }
level() { # level FILE START: loudest sample in the 50 ms from START, in whole dB
  ffmpeg -nostdin -hide_banner -ss "$2" -t 0.05 -i "$1" -af volumedetect -f null - 2>&1 | sed -n 's/.*max_volume: \(-\?[0-9]*\).*/\1/p'
}
# song FILE CODECS: 24 s, the right codecs, a blip at 5 s and quiet at 5.5 s
song() {
  local f=$U/$1
  [[ -f $f ]] || { echo "FAIL missing $f"; FAILS=$((FAILS + 1)); return; }
  ok "codecs $1" "$2" "$(codecs "$f")"
  ok "duration $1" 24 "$(dur "$f")"
  ok "blip $1" yes "$([[ $(level "$f" 5) -gt -12 && $(level "$f" 5.5) -lt -20 ]] && echo yes || echo no)"
}
AV="Aurora Vale/Glass Meridian (2019)" DH="Dune Harbor/Salt Roads (2021)" VA="Various Artists/Harbor Mix (2020)"
song "$AV/CD1/01 - First Light.flac" flac
song "$AV/CD1/02 - Long Shadow.flac" flac
song "$AV/CD2/01 - Second Wind.flac" flac
song "$AV/CD2/02 - Last Tide.flac" flac
song "$DH/01 - Dust.mp3" "mp3 mjpeg"
song "$DH/02 - Wind.m4a" aac
song "$DH/03 - Rain.ogg" vorbis
song "$DH/04 - Stars.opus" opus
song "$VA/01 - Tide.mp3" mp3
song "$VA/02 - Gull.flac" flac
song "$VA/03 - Buoy.m4a" aac
song "Untagged.wav" pcm_s16le
for t in "$AV/CD1/01 - First Light.flac:title:First Light" "$AV/CD1/01 - First Light.flac:track:1/2" "$AV/CD1/01 - First Light.flac:disc:1/2" \
  "$AV/CD2/01 - Second Wind.flac:disc:2/2" "$AV/CD1/01 - First Light.flac:album_artist:Aurora Vale" "$AV/CD1/01 - First Light.flac:publisher:Meridian Records" \
  "$DH/01 - Dust.mp3:publisher:Sandbar Music" "$DH/03 - Rain.ogg:publisher:Sandbar Music" "$DH/04 - Stars.opus:album:Salt Roads" \
  "$DH/02 - Wind.m4a:album_artist:Dune Harbor" "$DH/02 - Wind.m4a:date:2021" "$VA/03 - Buoy.m4a:artist:Mara Quill"; do
  IFS=: read -r f k v <<<"$t"
  ok "tag $k of $(basename "$f")" "$v" "$(tagv "$U/$f" "$k")"
done
ok "compilation has no album artist" "" "$(tagv "$U/$VA/01 - Tide.mp3" album_artist)$(tagv "$U/$VA/02 - Gull.flac" album_artist)$(tagv "$U/$VA/03 - Buoy.m4a" album_artist)"
ok "untagged wav has no tags" "" "$(pr -show_entries format_tags -of default=nw=1 "$U/Untagged.wav")"
ok "cover in the first mp3 only" "1 0" "$(for f in "$DH/01 - Dust.mp3" "$DH/02 - Wind.m4a"; do pr -select_streams v -show_entries stream=codec_name -of csv=p=0 "$U/$f" | wc -l; done | paste -sd' ')"
ok "folder cover" "600x600" "$(pr -show_entries stream=width,height -of csv=s=x:p=0 "$U/$AV/cover.jpg")"
ok "mpaa Salt Roads" "<mpaa>R</mpaa>" "$(grep -o '<mpaa>.*</mpaa>' "$U/$DH/album.nfo")"

echo; ((FAILS)) && { echo "$FAILS check(s) failed"; exit 1; }
echo "all checks passed"
