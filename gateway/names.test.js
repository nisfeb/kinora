import test from 'node:test';
import assert from 'node:assert/strict';
import { parseName as p, skipDir } from './names.js';

const movie = (rel) => {
  const r = p(rel, 'movie');
  return r && [r.title, r.year];
};
const ep = (rel) => {
  const r = p(rel, 'show');
  return r && [r.show, r.year, r.season, r.eps, r.aired, r.title];
};

test('films: title, year, quality and edition text', () => {
  assert.deepEqual(movie('Harbor Lights (2001)/Harbor Lights (2001) - 4K.mkv'), ['Harbor Lights', 2001]);
  assert.deepEqual(movie('Blade.Runner.2049.2017.1080p.BluRay.x264-GRP.mkv'), ['Blade Runner 2049', 2017]);
  assert.deepEqual(movie('2012 (2009).mkv'), ['2012', 2009]);
  assert.deepEqual(movie("Film (1999) {edition-Director's Cut}.mkv"), ['Film', 1999]);
  assert.deepEqual(movie('Film.Extended.Cut.1080p.mkv'), ['Film', null]);
  assert.deepEqual(movie('Film [1080p] (2005).mkv'), ['Film', 2005]);
  assert.deepEqual(movie('Unrated (2005).mkv'), ['Unrated', 2005]);
  assert.deepEqual(movie('Extended Family (2010).mkv'), ['Extended Family', 2010]);
  assert.deepEqual(movie('Uncut.Gems.2019.1080p.WEB-DL.mkv'), ['Uncut Gems', 2019]);
  assert.deepEqual(movie('Remastered (1999) 1080p.mkv'), ['Remastered', 1999]);
  assert.deepEqual(movie('Mr. Robot Movie (2015).mkv'), ['Mr. Robot Movie', 2015]);
});

test('films: a name that mixes spaces and dots still gives its year', () => {
  assert.deepEqual(movie('Hotel Rwanda 2004.1080p.BluRay.mkv'), ['Hotel Rwanda', 2004]);
  assert.deepEqual(movie('Hotel Rwanda.2004.1080p.mkv'), ['Hotel Rwanda', 2004]);
  assert.deepEqual(movie('Heat 1995.x264.mkv'), ['Heat', 1995]);
  assert.deepEqual(movie('Wonder Woman 1984.2020.mkv'), ['Wonder Woman 1984', 2020]);
  assert.deepEqual(movie('Dr. Strangelove (1964).mkv'), ['Dr. Strangelove', 1964]);
});

test('episodes: a checksum at the end is no title', () => {
  const e = p('Show/[Group] Show - 05 (1080p) [A1B2C3D4].mkv', 'show');
  assert.deepEqual([e.eps, e.title], [[5], '']);
});

test('films: a title may start with a bracket', () => {
  assert.deepEqual(movie('[REC] (2007).mkv'), ['[REC]', 2007]);
  assert.deepEqual(movie('[REC]\u00b2/[REC]\u00b2 (2009).mkv'), ['[REC]\u00b2', 2009]);
  assert.deepEqual(movie('[Group] Film (2005) [1080p].mkv'), ['Film', 2005]);
  assert.deepEqual(movie('[YTS.MX] 1917 (2019).mkv'), ['1917', 2019]);
  assert.deepEqual(movie('[Group] 300 (2006) [1080p].mkv'), ['300', 2006]);
  assert.deepEqual(movie('[RARBG] 21 (2008) [720p].mkv'), ['21', 2008]);
});

test('films: the folder fills in what the file lacks', () => {
  assert.deepEqual(movie('Harbor Lights (2001)/movie.mkv'), ['Harbor Lights', 2001]);
  assert.deepEqual(movie('Harbor Lights (2001)/Harbor Lights - Extended.mkv'), ['Harbor Lights', 2001]);
  assert.deepEqual(movie('1080p.mkv'), ['1080p', null]);
});

test('films: a title after an article, and the years of a set', () => {
  assert.deepEqual(movie('The Final Cut.mkv'), ['The Final Cut', null]);
  assert.deepEqual(movie('The.Final.Cut.2004.1080p.mkv'), ['The Final Cut', 2004]);
  assert.deepEqual(movie('The Film Final Cut.mkv'), ['The Film', null]);
  assert.deepEqual(movie('Saga (2008-2019)/Iron.mkv'), ['Iron', null]);
  assert.deepEqual(ep('Show (2008-2013)/Show S01E02.mkv')?.slice(0, 4), ['Show', 2008, 1, [2]]);
  assert.deepEqual(ep('Show (2008- )/Show S01E02.mkv')?.slice(0, 2), ['Show', 2008]);
});

test('films: a folder with several titles names only the copies of its own film', () => {
  const many = (rel) => {
    const r = p(rel, 'movie', true);
    return [r.title, r.year];
  };
  assert.deepEqual(movie('Harbor Lights (2001)/hl-1080p.mkv'), ['Harbor Lights', 2001]);
  assert.deepEqual(many('Saga (1999)/Saga.mkv'), ['Saga', 1999]);
  assert.deepEqual(many('Saga (1999)/Saga - Restored.mkv'), ['Saga', 1999]);
  assert.deepEqual(many('Saga (1999)/Saga-cd2.mkv'), ['Saga', 1999]);
  assert.deepEqual(many('Sagas/Saga+subs.avi'), many('Sagas/Saga.avi'));
  assert.deepEqual(many('Sagas/Saga + Subs.avi'), ['Saga', null]);
  assert.deepEqual(many('Sagas/Saga Subs.avi'), ['Saga Subs', null]);
  assert.deepEqual(many('Saga (1999)/Saga 2.mkv'), ['Saga 2', null]);
  assert.deepEqual(many('Saga (1999)/Saga The Return.mkv'), ['Saga The Return', null]);
  assert.deepEqual(many('Saga (1999)/Other Thing.mkv'), ['Other Thing', null]);
});

test('a show may be called Extras, and a film Sample Size', () => {
  assert.deepEqual(ep('Extras/Season 1/Extras - S01E01.mkv')?.slice(0, 4), ['Extras', null, 1, [1]]);
  assert.equal(ep('Show/Extras/x.mkv'), null);
  assert.equal(ep('@eaDir/x.mkv'), null);
  assert.equal(skipDir('Extras', 'show', true), false);
  assert.equal(skipDir('Extras', 'show'), true);
  assert.equal(skipDir('Extras', 'movie', true), true);
  assert.deepEqual(movie('Sample Size (2009).mkv'), ['Sample Size', 2009]);
  assert.equal(movie('sample-film.2009.mkv'), null);
  assert.deepEqual(movie('Sample Size (2009)/Sample Size.mkv'), ['Sample Size', 2009]);
  assert.equal(movie('Film (2009)/Sample.mkv'), null);
});

test('extras, samples and trailers are skipped', () => {
  for (const r of ['Film (2001)/Extras/x.mkv', 'Film/Plex Versions/TV/x.mkv', 'Film/Sample/x.mkv', 'sample.mkv', 'Film-sample.mkv',
    'Film-trailer.mkv', 'Film trailer.mkv', 'Film/Behind The Scenes/a.mkv', '.hidden/x.mkv', 'Film/Featurettes/a.mkv']) {
    assert.equal(p(r, 'movie'), null, r);
  }
  assert.ok(p('The Big Short (2015).mkv', 'movie'));
});

test('episodes: a year in the title stays, and numbers go to four digits', () => {
  assert.deepEqual(ep('Show/Season 1/Show - S01E01 - The 2005 Incident.mkv')?.[5], 'The 2005 Incident');
  assert.deepEqual(ep('One Piece (1999)/Season 21/One Piece - S21E1050 - Title.mkv')?.slice(2, 4), [21, [1050]]);
  assert.deepEqual(ep('One Piece/One Piece - 1050.mkv')?.slice(2, 4), [1, [1050]]);
  assert.deepEqual(ep('Show/Season 1/1050 - Name.mkv')?.slice(2, 4), [1, [1050]]);
  assert.deepEqual(ep('Show/Show.S100E01.mkv')?.slice(2, 4), [100, [1]]);
});

test('episodes: SxxEyy, 1x02, doubles and ranges', () => {
  assert.deepEqual(ep('Show/Season 1/Show - S01E02 - A Title 720p.mkv'), ['Show', null, 1, [2], '', 'A Title']);
  assert.deepEqual(ep('Show/Season 1/Show - S01E02-E03.mkv')?.slice(2, 4), [1, [2, 3]]);
  assert.deepEqual(ep('Show/Show S01E01E02.mkv')?.slice(2, 4), [1, [1, 2]]);
  assert.deepEqual(ep('Show/Show S01E01-E03.mkv')?.slice(2, 4), [1, [1, 2, 3]]);
  assert.deepEqual(ep('Show/Show S01E02-03.mkv')?.slice(2, 4), [1, [2, 3]]);
  assert.deepEqual(ep('Show (2010)/Season 02/Show.2x05.The.Title.mkv'), ['Show', 2010, 2, [5], '', 'The Title']);
  assert.deepEqual(ep('Show/1x02-03.mkv')?.slice(2, 4), [1, [2, 3]]);
  assert.deepEqual(ep('Show/Season 2/Show - 2x09-2x10.mkv')?.slice(2, 4), [2, [9, 10]]);
  assert.deepEqual(ep('Show/Season 2/Show - 2x09-2x10 - Title x264.mkv')?.slice(2), [2, [9, 10], '', 'Title']);
  assert.deepEqual(ep('Show/Season 1/Show - S01E01-S01E02.mkv')?.slice(2, 4), [1, [1, 2]]);
  // the end of one season and the start of the next is not the first episode of this one
  assert.deepEqual(ep('Show/Show S01E05-S02E01.mkv')?.slice(2, 4), [1, [5]]);
  assert.deepEqual(ep('Show/Show 01x05-02x01.mkv')?.slice(2, 4), [1, [5]]);
});

test('episodes: a number after a dash, as fans name them', () => {
  assert.deepEqual(ep('Anime/[Grp] Anime - 01 [1080p].mkv')?.slice(0, 5), ['Anime', null, 1, [1], '']);
  assert.deepEqual(ep('Show/Season 2/Show - 10.mkv')?.slice(2, 4), [2, [10]]);
  assert.deepEqual(ep('Show/Show - 03v2 (720p).mkv')?.slice(2, 4), [1, [3]]);
  assert.deepEqual(ep('Show/Season 1/Show - 04 - The Title.mkv')?.slice(2), [1, [4], '', 'The Title']);
  assert.deepEqual(ep('Show/Specials/Show - 02.mkv')?.slice(2, 4), [0, [2]]);
  assert.deepEqual(ep('Show (2020)/[Grp] Show S2 - 05 [1080p].mkv')?.slice(2), [2, [5], '', '']);
  // an extra with a number is not a copy of an episode
  assert.deepEqual(ep('Show/Making Of - 1.mkv')?.slice(2), [0, [], '', 'Making Of - 1']);
  assert.deepEqual(ep('Show 2/Making Of 2 - 1.mkv')?.slice(2, 4), [0, []]);
  // the folder and the file seldom write the name in the very same way
  for (const [f, season] of [["Marvel's Agents/Marvels Agents - 03.mkv", 1], ['Amélie Show/Amelie Show - 03.mkv', 1], ['Love, Death & Robots/Love Death and Robots - 03.mkv', 1],
    ['Steel Brotherhood/[Grp] Steel - Brotherhood - 03 [1080p].mkv', 1], ['Spider-Man/Spiderman - 03.mkv', 1],
    ['Show/Show 2 - 03.mkv', 2], ['Show/Show Season 2 - 03.mkv', 2], ['Show/Show S2 - 03.mkv', 2], ['Apollo 13/Apollo 13 - 03.mkv', 1], ['Apollo 13/Apollo 13 S2 - 03.mkv', 2]]) {
    assert.deepEqual(ep(f)?.slice(2, 4), [season, [3]], f);
  }
  assert.deepEqual(ep('Show/Season 1/Behind the Scenes - 2.mkv')?.slice(3), [[], '', 'Behind the Scenes - 2']);
  // quality words in brackets are no title, and other words are
  assert.equal(ep('Show/Season 1/Show - 07 (BD 1080p x265).mkv')?.[5], '');
  assert.equal(ep('Show/Season 1/Show S01E07 (Part One).mkv')?.[5], '(Part One)');
  assert.deepEqual(ep('Show/Show - 10 Years Later.mkv')?.slice(2, 4), [0, []]);
});

test('episodes: quality text is not an episode', () => {
  assert.equal(ep('Show/Season 2/Show S02E01 720p.mkv')?.[5], '');
  assert.equal(ep('Show/Season 2/Show - S02E01 - WEB-DL 1080p.mkv')?.[5], '');
  assert.deepEqual(ep('Show/Show.S01E01-720p.mkv')?.slice(2, 4), [1, [1]]);
  assert.deepEqual(ep('Show/Season 1/Show.1920x1080.mkv')?.slice(2, 4), [1, []]);
  assert.deepEqual(ep('Show/Season 1/Show.x264.mkv')?.slice(2, 4), [1, []]);
});

test('episodes: dates, season folders, specials and loose files', () => {
  assert.deepEqual(ep('Daily/Daily.2020.03.04.Guest.mkv'), ['Daily', null, 2020, [], '2020-03-04', 'Guest']);
  assert.equal(ep('Daily/Daily.2020.13.45.mkv')[4], '');
  assert.deepEqual(ep('Show/Season 3/01 - Pilot.mkv')?.slice(2, 4), [3, [1]]);
  assert.deepEqual(ep('Show/Season 3/Episode 7.mkv')?.slice(2, 4), [3, [7]]);
  assert.deepEqual(ep('Show/Specials/Show - S00E01.mkv')?.slice(2, 4), [0, [1]]);
  assert.deepEqual(ep('Show/Specials/Behind it.mkv')?.slice(2, 4), [0, []]);
  assert.deepEqual(ep('Show/Season 2/1080p.mkv')?.slice(2, 4), [2, []]);
  assert.deepEqual(ep('Show.Name.S01E02.mkv')?.slice(0, 4), ['Show Name', null, 1, [2]]);
  assert.deepEqual(ep('Loose.Film.mkv')?.slice(0, 4), ['Loose Film', null, 0, []]);
  assert.equal(ep('Show/Season 1/Sample/x.mkv'), null);
});

test('music: the path says artist, album, year, disc, track and title', () => {
  const m = (rel) => {
    const r = p(rel, 'music');
    return [r.artist, r.album, r.year, r.disc, r.track, r.title];
  };
  assert.deepEqual(m('Artist/Album (2019)/CD1/03 - Title.flac'), ['Artist', 'Album', 2019, 1, 3, 'Title']);
  assert.deepEqual(m('Artist/Album/Disc 2/1-04. Song.mp3'), ['Artist', 'Album', null, 2, 4, 'Song']);
  assert.deepEqual(m('Artist/Album/12-01 Song.mp3'), ['Artist', 'Album', null, 12, 1, 'Song']);
  assert.deepEqual(m('Album [2001]/Song.mp3'), [null, 'Album', 2001, null, null, 'Song']);
  assert.deepEqual(m('Song.mp3'), [null, null, null, null, null, 'Song']);
  assert.deepEqual(m('1999.mp3'), [null, null, null, null, null, '1999']);
  assert.equal(p('Artist/Album/CD1/03 - Title.flac', 'music').albumDir, 'Artist/Album');
});

test('music has no extras folders and no samples', () => {
  assert.equal(p('Other/Sample.mp3', 'music').title, 'Sample');
  assert.equal(p('Other/Sample.mp3', 'movie'), null);
  assert.equal(skipDir('Extras', 'music'), false);
  assert.equal(skipDir('@eaDir', 'music'), true);
  assert.equal(skipDir('.hidden', 'music'), true);
});

test('shows: a resolution is not an episode number', () => {
  for (const n of ['Show/Season 1/Show - 1080.mkv', 'Show/Season 1/Show - 2160 - Name.mkv', 'Show/Season 1/1080 - Name.mkv', 'Show - S01E02-1080.mkv']) {
    assert.ok(!p(n, 'show').eps.some((e) => e >= 1000), n);
  }
});

test('episodes: loose files that only differ after the year or in their number stay apart', () => {
  const ep = (rel) => { const e = p(rel, 'show'); return [e.season, e.eps, e.title]; };
  assert.deepEqual(ep('Bear Cub/Bear Cub (1995) - Snow Day _ Duck - Ep. 28-TLid.mkv'), [1, [28], 'Snow Day Duck']);
  assert.deepEqual(ep('Harbor/Harbor [1995] 720p E02 BRRip H264 AC3 - GRP.mp4'), [1, [2], '']);
  assert.deepEqual(ep('Cook Off/Cook Off 1994 Episode 36 Tuna Battle.mkv'), [1, [36], 'Tuna Battle']);
  assert.deepEqual(ep('Cook Off/Mr Cook 1995 Final Part 2.mkv'), [0, [], 'Mr Cook Final Part 2']);
  // not the show's own number, and parts of one episode are not copies
  assert.deepEqual(ep('Harbor/Making Of Episode 1.mkv').slice(0, 2), [0, []]);
  assert.deepEqual(ep('Harbor/Harbor - Episode 01 - Part 1.mp4'), [0, [], 'Harbor - Episode 01 - Part 1']);
});
