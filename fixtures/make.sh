#!/usr/bin/env bash
# Generate synthetic media for kinora. Usage: fixtures/make.sh [--force] [OUTDIR]
# Default OUTDIR ~/.cache/kinora-fixtures. Idempotent: existing files are skipped.
# KINORA_ONLY=music makes only the Music folder and touches nothing else.
# KINORA_LOCK names the heavy-job lock, default /tmp/kinora-heavy-1.
# Video: 24 fps testsrc2 + frame/time text + 16-bit frame counter (see fixtures/README in the report).
set -euo pipefail
export SVT_LOG=1   # silence SVT-AV1 banner
HERE=$(cd "$(dirname "$0")" && pwd)
FORCE=0; OUT=
for a in "$@"; do [[ $a == --force ]] && FORCE=1 || OUT=$a; done
OUT=${OUT:-$HOME/.cache/kinora-fixtures}
mkdir -p "$OUT"; OUT=$(cd "$OUT" && pwd)

exec 9>"${KINORA_LOCK:-/tmp/kinora-heavy-1}"
flock 9   # heavy-job slot, held until exit

FONT=$(fc-match -f '%{file}' monospace)
[[ -f $FONT ]] || { echo "no font found via fc-match" >&2; exit 1; }
TMP=$(mktemp -d); trap 'rm -rf "$TMP"' EXIT
START=$SECONDS

# ---------- helpers ----------
need() { [[ $FORCE == 1 || ! -e $1 ]]; }   # true when $1 must be built

# video W H DUR: lavfi source with the frame counter. Bit 15 at left, bit 0 at right,
# 16 squares of W/16 x W/16 along the top edge, pure black/white, bit k set when bitand(n,2^k) != 0.
video() {
  local W=$1 H=$2 D=$3 s=$(($1 / 16)) fs=$(($2 / 10)) c k x
  c="testsrc2=size=${W}x${H}:rate=24:duration=$D,drawbox=x=0:y=0:w=$W:h=$s:color=black:t=fill"
  for k in $(seq 0 15); do
    x=$(((15 - k) * s))
    c+=",drawbox=x=$x:y=0:w=$s:h=$s:color=white:t=fill:enable='gt(bitand(n,$((1 << k))),0)'"
  done
  c+=",drawtext=fontfile=$FONT:fontsize=$fs:fontcolor=white:box=1:boxcolor=black@0.7:x=(w-text_w)/2:y=$((s + fs / 2)):text='frame %{frame_num}  %{pts\\:hms}'"
  echo "$c"
}

# audio FREQ DUR [CHANNELS 1|2|6]: quiet tone plus a 60 ms 1 kHz blip at each whole second
audio() {
  local e="0.04*sin(2*PI*$1*t)+0.8*sin(2*PI*1000*t)*lt(mod(t,1),0.06)" n=${3:-2} l ex
  case $n in 1) l=mono ;; 2) l=stereo ;; 6) l=5.1 ;; esac
  ex=$e; for _ in $(seq 2 "$n"); do ex+="|$e"; done
  echo "aevalsrc='$ex':s=48000:c=$l:d=$2"
}
EN=220; ES=330   # tone per language

# enc OUT ffmpeg-args...: encode to a temp name then rename, so a killed run leaves no half files
enc() {
  local out=$1; shift
  local fmt=matroska; [[ $out == *.mp4 ]] && fmt=mp4
  ffmpeg -nostdin -v error -y "$@" -f $fmt "$out.part" && mv "$out.part" "$out"
}
LAV=(-f lavfi -i)
X264=(-c:v libx264 -preset veryfast -crf 30 -pix_fmt yuv420p)
AAC=(-c:a aac -b:a 96k)

# poster OUT W H TITLE
poster() {
  need "$1" || return 0
  ffmpeg -nostdin -v error -y -f lavfi -i "testsrc2=size=${2}x${3}:rate=1:duration=1,drawtext=fontfile=$FONT:fontsize=$(($2 / 12)):fontcolor=white:box=1:boxcolor=black@0.7:x=(w-text_w)/2:y=h/2:text='$4'" \
    -frames:v 1 -update 1 -q:v 5 "$1"
}

# el TAG VALUE: print an NFO element when VALUE is not empty
el() { [[ -n ${2:-} ]] && printf '  <%s>%s</%s>\n' "$1" "$2" "$1" || true; }
# movie_nfo FILE TITLE YEAR MPAA PLOT TAGLINE GENRE STUDIO ACTOR ROLE SET TAG AIRED
movie_nfo() {
  need "$1" || return 0
  { echo '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'; echo '<movie>'
    el title "$2"; el originaltitle "$2"; el year "$3"; el mpaa "$4"; el plot "$5"; el tagline "$6"
    el genre "$7"; el studio "$8"
    [[ -n $9 ]] && printf '  <actor>\n    <name>%s</name>\n    <role>%s</role>\n  </actor>\n' "$9" "${10}"
    [[ -n ${11} ]] && printf '  <set>\n    <name>%s</name>\n  </set>\n' "${11}"
    el tag "${12}"; el premiered "${13}"; echo '</movie>'; } >"$1"
}
# srt FILE "text1" "text2" ...: cues at 2 s, 6 s, 10 s ... lasting 2 s
srt() {
  local f=$1 i=1 t; shift; : >"$f"
  for t in "$@"; do
    printf '%d\n00:00:%02d,000 --> 00:00:%02d,000\n%s\n\n' $i $((i * 4 - 2)) $((i * 4)) "$t" >>"$f"; i=$((i + 1))
  done
}

# ---------- jobs ----------
mk_harbor() {
  local d="$OUT/Movies/Harbor Lights (2001)"; mkdir -p "$d"
  poster "$d/poster.jpg" 600 900 "Harbor Lights" &
  poster "$d/fanart.jpg" 1280 720 "Harbor Lights" &
  wait
  movie_nfo "$d/movie.nfo" "Harbor Lights" 2001 PG "A lighthouse keeper and a ferry pilot race a storm to save the last night boat." "Some lights never go out." Drama "Gull Rock Pictures" "Mara Quillon" "Keeper Joss" "" "" 2001-06-15
  local f="$d/Harbor Lights (2001) - 720p.mp4"
  need "$f" && enc "$f" "${LAV[@]}" "$(video 1280 720 90)" "${LAV[@]}" "$(audio $EN 90)" "${X264[@]}" -g 48 -keyint_min 48 -sc_threshold 0 "${AAC[@]}" -movflags +faststart
  return 0
}
mk_harbor1080() {
  local d="$OUT/Movies/Harbor Lights (2001)" f; mkdir -p "$d"; f="$d/Harbor Lights (2001) - 1080p.mkv"
  need "$f" && enc "$f" "${LAV[@]}" "$(video 1920 1080 90)" "${LAV[@]}" "$(audio $EN 90)" "${X264[@]}" -crf 32 "${AAC[@]}"
  return 0
}
mk_iron() {
  local d="$OUT/Movies/Iron Valley (2010)" f; mkdir -p "$d"; f="$d/Iron Valley (2010).mkv"
  movie_nfo "$d/movie.nfo" "Iron Valley" 2010 R "A retired foreman returns to a flooded mining town to settle an old debt." "The mine remembers." Thriller "Coldwater Films" "Dennis Aldous" "Foreman Hale" "" "" 2010-10-01
  need "$f" && enc "$f" "${LAV[@]}" "$(video 1280 720 60)" "${LAV[@]}" "$(audio $EN 60 6)" \
    -c:v libx265 -preset ultrafast -crf 32 -pix_fmt yuv420p -force_key_frames 0,3,4.5,10,17,18,30,41,47,55 \
    -x265-params "keyint=9999:min-keyint=1:scenecut=0:forced-idr=1:log-level=error" -c:a ac3 -b:a 192k
  return 0
}
mk_paper() {
  local d="$OUT/Movies/Paper Moons (2019)" f; mkdir -p "$d"; f="$d/Paper Moons (2019).mkv"
  movie_nfo "$d/movie.nfo" "Paper Moons" 2019 G "Two children fold a paper moon that begins to glow." "Make a wish, fold it twice." Family "Origami Works" "Lin Verrell" "Narrator" "" "" 2019-12-01
  need "$f" && enc "$f" "${LAV[@]}" "$(video 1280 720 60)" "${LAV[@]}" "$(audio $EN 60)" \
    -c:v libsvtav1 -preset 8 -crf 35 -g 240 -pix_fmt yuv420p -c:a libopus -b:a 48k
  return 0
}
mk_night() {
  local d="$OUT/Movies/Night Ferry (1998)" f; mkdir -p "$d"; f="$d/Night Ferry (1998).mkv"
  movie_nfo "$d/movie.nfo" "Night Ferry" 1998 PG-13 "A deckhand on the last ferry notices that one passenger never leaves the rail." "Every crossing has a stranger." Mystery "Foghorn Studio" "Pablo Ferreiro" "Deckhand Ruiz" "Harbor Collection" "mystery" 1998-03-20
  srt "$d/Night Ferry (1998).es.srt" "Hola, capitan." "El mar esta quieto." "Alguien nos sigue." "Llegamos al puerto."
  srt "$d/Night Ferry (1998).en.forced.srt" "[in Spanish] The captain is lying."
  srt "$TMP/nf-en.srt" "Hello, captain." "The sea is calm." "Someone is following us." "We have reached the port."
  cat >"$TMP/nf.ffmeta" <<'M'
;FFMETADATA1
[CHAPTER]
TIMEBASE=1/1000
START=0
END=10000
title=Intro
[CHAPTER]
TIMEBASE=1/1000
START=10000
END=100000
title=Main
[CHAPTER]
TIMEBASE=1/1000
START=100000
END=120000
title=Credits
M
  # gaps between keyframes: 3 1 8 2 9 1 7 9 1 9 7 9 1 9 7 9 1 8 9 1 (then 9 to the end)
  need "$f" && enc "$f" "${LAV[@]}" "$(video 1280 720 120)" "${LAV[@]}" "$(audio $EN 120)" "${LAV[@]}" "$(audio $ES 120)" \
    -i "$TMP/nf-en.srt" -i "$TMP/nf.ffmeta" -map 0:v -map 1:a -map 2:a -map 3:s -map_chapters 4 \
    "${X264[@]}" -bf 3 -g 10000 -keyint_min 1 -sc_threshold 0 \
    -force_key_frames 0,3,4,12,14,23,24,31,40,41,50,57,66,67,76,83,92,93,101,110,111 \
    "${AAC[@]}" -c:s srt \
    -metadata:s:a:0 language=eng -metadata:s:a:0 title=English -metadata:s:a:1 language=spa -metadata:s:a:1 title=Espanol \
    -metadata:s:s:0 language=eng -metadata:s:s:0 title=English
  return 0
}
mk_glass() {
  local d="$OUT/Movies/Glass Garden (2015)" f; mkdir -p "$d"; f="$d/Glass Garden (2015).mkv"
  movie_nfo "$d/movie.nfo" "Glass Garden" 2015 "" "A botanist builds a greenhouse on the roof of an empty hotel." "Grow something fragile." Drama "Pane Pictures" "Iris Tolliver" "Dr Wen" "" "" 2015-04-10
  python3 "$HERE/pgs.py" "$TMP/glass.sup" 1280 720
  need "$f" && enc "$f" "${LAV[@]}" "$(video 1280 720 60)" "${LAV[@]}" "$(audio $EN 60)" -i "$TMP/glass.sup" \
    -map 0:v -map 1:a -map 2:s "${X264[@]}" "${AAC[@]}" -c:s copy -metadata:s:s:0 language=eng
  return 0
}
mk_quiet() {
  local d="$OUT/Movies/Quiet Storm (2022)" f; mkdir -p "$d"; f="$d/Quiet Storm (2022).mp4"
  movie_nfo "$d/movie.nfo" "Quiet Storm" 2022 NC-17 "A family hears something knocking from inside the walls during a blizzard." "Do not answer the door." Horror "Blackbarn Films" "Tamsin Orrel" "Mother" "" horror 2022-10-28
  need "$f" && enc "$f" "${LAV[@]}" "$(video 1280 720 60)" "${LAV[@]}" "$(audio $EN 60)" "${X264[@]}" "${AAC[@]}"   # no faststart: moov at end
  return 0
}
mk_long() {
  local d="$OUT/Movies/Long Road (2005)" f; mkdir -p "$d"; f="$d/Long Road (2005).mkv"
  movie_nfo "$d/movie.nfo" "Long Road" 2005 PG "A courier drives across the country with a parcel she is not allowed to open." "Eleven hundred miles of nothing." Adventure "Milepost Media" "Ana Brightwell" "Courier Beck" "" "" 2005-08-12
  need "$f" && enc "$f" "${LAV[@]}" "$(video 320 180 1320)" "${LAV[@]}" "$(audio $EN 1320 1)" \
    -c:v libx264 -preset veryfast -crf 36 -maxrate 100k -bufsize 200k -g 24 -keyint_min 24 -sc_threshold 0 -pix_fmt yuv420p -c:a aac -b:a 24k
  return 0
}
mk_noinfo() {
  local f="$OUT/Movies/No Info Here.mkv"; mkdir -p "$OUT/Movies"
  need "$f" && enc "$f" "${LAV[@]}" "$(video 1280 720 30)" "${LAV[@]}" "$(audio $EN 30)" "${X264[@]}" "${AAC[@]}"
  return 0
}
mk_broken() {
  local f="$OUT/Movies/Broken (2020)/Broken (2020).mkv"; mkdir -p "${f%/*}"
  # valid EBML magic, then 3000 bytes of noise, cut off mid-stream
  need "$f" && { printf '\x1a\x45\xdf\xa3\x9f\x42\x86\x81\x01'; head -c 3000 /dev/urandom; } >"$f"
  return 0
}
# ep FILE TONE: 40 s episode
ep() { need "$1" && enc "$1" "${LAV[@]}" "$(video 1280 720 40)" "${LAV[@]}" "$(audio "$2" 40)" "${X264[@]}" "${AAC[@]}"; return 0; }
# ep_nfo FILE TITLE SEASON EPISODE PLOT AIRED
ep_nfo() {
  need "$1" || return 0
  { echo '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'; echo '<episodedetails>'
    el title "$2"; el season "$3"; el episode "$4"; el plot "$5"; el aired "$6"; echo '</episodedetails>'; } >"$1"
}
mk_tide() {
  local d="$OUT/TV/Tide Pool"; mkdir -p "$d/Season 01" "$d/Season 02"
  poster "$d/poster.jpg" 600 900 "Tide Pool"
  need "$d/tvshow.nfo" && cat >"$d/tvshow.nfo" <<'N'
<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<tvshow>
  <title>Tide Pool</title>
  <year>2018</year>
  <mpaa>TV-Y7</mpaa>
  <plot>A curious crab named Pip explores the creatures living in one small tide pool.</plot>
  <tagline>Small pool, big adventures.</tagline>
  <genre>Animation</genre>
  <studio>Shoreline Kids</studio>
  <actor>
    <name>Odette Marsh</name>
    <role>Pip the Crab</role>
  </actor>
  <tag>kids</tag>
  <premiered>2018-09-03</premiered>
</tvshow>
N
  ep "$d/Season 01/Tide Pool - S01E01.mkv" $EN
  ep "$d/Season 01/Tide Pool - S01E02-E03.mkv" $EN
  ep "$d/Season 02/Tide Pool - S02E01.mkv" $EN
  ep "$d/Season 02/Tide Pool - S02E02.mkv" $EN
  ep_nfo "$d/Season 01/Tide Pool - S01E01.nfo" "Pip Wakes Up" 1 1 "Pip leaves his shell and meets a sea star." 2018-09-03
  ep_nfo "$d/Season 01/Tide Pool - S01E02-E03.nfo" "The Big Wave" 1 2 "A wave rearranges the pool and everyone must find a new home." 2018-09-10
  ep_nfo "$d/Season 02/Tide Pool - S02E01.nfo" "Low Tide" 2 1 "The water drains away and Pip has to stay calm." 2019-09-02
}
mk_low() {
  local d="$OUT/TV/Low Harbor"; mkdir -p "$d/Season 01"
  need "$d/tvshow.nfo" && cat >"$d/tvshow.nfo" <<'N'
<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<tvshow>
  <title>Low Harbor</title>
  <year>2021</year>
  <mpaa>TV-MA</mpaa>
  <plot>A harbor master uncovers a smuggling ring run by the town's most respected family.</plot>
  <tagline>Nothing stays buried at low tide.</tagline>
  <genre>Crime</genre>
  <studio>Breakwater TV</studio>
  <actor>
    <name>Rafael Dunmore</name>
    <role>Harbor Master Cole</role>
  </actor>
  <premiered>2021-01-14</premiered>
</tvshow>
N
  ep "$d/Season 01/Low Harbor - S01E01.mkv" $EN
  ep "$d/Season 01/Low Harbor - S01E02.mkv" $ES
}

# ---------- music: about 24 s each, a tone of its own and a blip at every whole second ----------
TAGNAMES=(title artist album_artist album track disc date genre publisher)
# meta TITLE ARTIST ALBUMARTIST ALBUM TRACK DISC DATE GENRE PUBLISHER: fills META, empty values are left out
meta() { META=(); local a=("$@") i; for i in "${!TAGNAMES[@]}"; do [[ -n ${a[i]:-} ]] && META+=(-metadata "${TAGNAMES[i]}=${a[i]}"); done; return 0; }
# snd OUT FREQ FORMAT ffmpeg-args...: the args come after the sound input and before the output
snd() {
  local out=$1 f=$2 fmt=$3; shift 3
  need "$out" || return 0
  mkdir -p "${out%/*}"
  ffmpeg -nostdin -v error -y "${LAV[@]}" "$(audio "$f" 24 2)" "$@" -f "$fmt" "$out.part" && mv "$out.part" "$out"
}
mk_music() {
  local M="$OUT/Music"
  local A="$M/Aurora Vale/Glass Meridian (2019)" D="$M/Dune Harbor/Salt Roads (2021)" V="$M/Various Artists/Harbor Mix (2020)"
  local P=(-map_metadata -1) cv="$TMP/salt.jpg"
  mkdir -p "$A" "$D" "$V"
  poster "$A/cover.jpg" 600 600 "Glass Meridian"
  poster "$cv" 600 600 "Salt Roads"
  # two discs in folders, flac, a cover beside the files
  meta "First Light" "Aurora Vale" "Aurora Vale" "Glass Meridian" 1/2 1/2 2019 Ambient "Meridian Records"
  snd "$A/CD1/01 - First Light.flac" 262 flac "${P[@]}" "${META[@]}" -c:a flac
  meta "Long Shadow" "Aurora Vale" "Aurora Vale" "Glass Meridian" 2/2 1/2 2019 Ambient "Meridian Records"
  snd "$A/CD1/02 - Long Shadow.flac" 294 flac "${P[@]}" "${META[@]}" -c:a flac
  meta "Second Wind" "Aurora Vale" "Aurora Vale" "Glass Meridian" 1/2 2/2 2019 Ambient "Meridian Records"
  snd "$A/CD2/01 - Second Wind.flac" 330 flac "${P[@]}" "${META[@]}" -c:a flac
  meta "Last Tide" "Aurora Vale" "Aurora Vale" "Glass Meridian" 2/2 2/2 2019 Ambient "Meridian Records"
  snd "$A/CD2/02 - Last Tide.flac" 349 flac "${P[@]}" "${META[@]}" -c:a flac
  # four containers, a cover inside the first file only, and an album.nfo that rates the album R
  meta "Dust" "Dune Harbor" "Dune Harbor" "Salt Roads" 1/4 "" 2021 Folk "Sandbar Music"
  snd "$D/01 - Dust.mp3" 392 mp3 -i "$cv" "${P[@]}" -map 0:a -map 1:v "${META[@]}" -c:a libmp3lame -b:a 128k -c:v copy -id3v2_version 3 -disposition:v:0 attached_pic
  meta "Wind" "Dune Harbor" "Dune Harbor" "Salt Roads" 2/4 "" 2021 Folk "Sandbar Music"
  snd "$D/02 - Wind.m4a" 440 ipod "${P[@]}" "${META[@]}" -c:a aac -b:a 96k
  meta "Rain" "Dune Harbor" "Dune Harbor" "Salt Roads" 3/4 "" 2021 Folk "Sandbar Music"
  snd "$D/03 - Rain.ogg" 494 ogg "${P[@]}" "${META[@]}" -c:a libvorbis -q:a 3
  meta "Stars" "Dune Harbor" "Dune Harbor" "Salt Roads" 4/4 "" 2021 Folk "Sandbar Music"
  snd "$D/04 - Stars.opus" 523 ogg "${P[@]}" "${META[@]}" -c:a libopus -b:a 64k
  need "$D/album.nfo" && printf '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<album>\n  <title>Salt Roads</title>\n  <mpaa>R</mpaa>\n</album>\n' >"$D/album.nfo"
  # a compilation: no album artist, three artists
  meta "Tide" "Aurora Vale" "" "Harbor Mix" 1 "" 2020 Mixed ""
  snd "$V/01 - Tide.mp3" 587 mp3 "${P[@]}" "${META[@]}" -c:a libmp3lame -b:a 128k
  meta "Gull" "Dune Harbor" "" "Harbor Mix" 2 "" 2020 Mixed ""
  snd "$V/02 - Gull.flac" 659 flac "${P[@]}" "${META[@]}" -c:a flac
  meta "Buoy" "Mara Quill" "" "Harbor Mix" 3 "" 2020 Mixed ""
  snd "$V/03 - Buoy.m4a" 698 ipod "${P[@]}" "${META[@]}" -c:a aac -b:a 96k
  # nothing at all: no tags and no folder
  snd "$M/Untagged.wav" 784 wav "${P[@]}" -fflags +bitexact -c:a pcm_s16le
  return 0
}

# ---------- run, at most 6 at a time ----------
JOBS="long harbor1080 harbor night iron paper glass quiet noinfo broken tide low music"
[[ ${KINORA_ONLY:-} == music ]] && { JOBS=music; TOUCH=$OUT/Music; }
for j in $JOBS; do
  while (($(jobs -rp | wc -l) >= 6)); do wait -n || true; done
  ( "mk_$j" || { echo "FAILED: $j" >&2; touch "$TMP/fail"; } ) &
done
wait
[[ -e $TMP/fail ]] && exit 1
find "${TOUCH:-$OUT}" -name '*.part' -delete
echo "done in $((SECONDS - START)) s, $(du -sh "$OUT" | cut -f1) in $OUT"
