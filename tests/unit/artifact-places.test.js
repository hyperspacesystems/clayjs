/**
 * @jest-environment node
 */
import { placesIn } from '../../src/server/artifact/index.js';

const page = (code) => '<!doctype html><html><head><title>t</title></head><body><script>const db = await window.claude.use("db");' + code + '</script></body></html>';
const LISTENS = (place) => `db.collection('${place}').onSnapshot(draw);`;

// Bug: the owner is not offered the one place of the page, or strangers get a record that only the owner writes.
test.each([
  ['an id after the name', LISTENS('votes') + LISTENS('event') + "db.doc('votes/'+uid).set(body); db.doc('event/info').set(info);", ['votes']],
  ['a template that counts', LISTENS('slots') + "db.doc(`slots/s${shift}-${n}`).acquire({holder}); db.doc('event/details').set(v);", ['slots']],
  ['a name the page asks for', LISTENS('rsvps') + "(key?db.doc('rsvps/'+key):db.collection('rsvps').doc()).set(d)", ['rsvps']],
  ['a collection with a name of its own', "let col; col=db.collection('messages'); draft??=col.doc(); await draft.set(data);", ['messages']],
  ['add()', "db.collection('guests').add({ name })", ['guests']],
  ['one function for all writes', "const save=(path,part)=>db.doc(path).set(part,{merge:true}); for (const c of ['ideas','votes']) db.collection(c).onSnapshot(draw); save('votes/'+uid,{}); save('ideas/'+id,{})", ['ideas', 'votes']],
  ['a collection inside of a record', "db.collection('polls/'+poll+'/votes').onSnapshot(draw); db.doc(`polls/${poll}/votes/${uid}`).set({})", ['polls/votes']],
  ['a text with a quote before it', LISTENS('votes') + "say('Couldn\\'t save'); note(`it's ${n} o'clock`); db.doc('votes/'+uid).set(body)", ['votes']],
])('a place is known by %s', (_name, code, places) => {
  expect(placesIn(page(code))).toEqual({ places, oneRecord: false });
});

// Bug: a page in which two people write over each other is offered to strangers, and each visitor wipes out the last one.
test.each([
  ['one record for everything', "const ref = db.doc('board/main'); ref.set(board); ref.onSnapshot(draw)", true],
  ['one text for everybody', 'window.storage.set(KEY, JSON.stringify(board), true)', true],
  ['a text for one person', 'window.storage.set(KEY, draft)', false],
  ['records that only one person sees', "db.doc(`data/users/${id}/session`).set(s)", false],
  ['a path that is put together somewhere else', 'db.doc(where()).set(s)', false],
  ['an address that looks like a path', "img.src = 'pictures/' + name; db.doc(where()).set(s)", false],
  ['a collection it only reads', "db.collection('news').onSnapshot(draw); db.doc('news/' + id).get()", false],
  ['a comment about a path', "// db.collection('votes').add(vote)\ndb.doc(where()).set(s)", false],
])('a page with %s has no places', (_name, code, oneRecord) => {
  expect(placesIn(page(code))).toEqual({ places: [], oneRecord });
});

// Bug: a page with a picture in its script holds up the site object for minutes, and nobody can open the site.
test('a page with one long line in its script is read as fast as any other', () => {
  const time = (html) => {
    const at = performance.now();
    placesIn(html);
    return performance.now() - at;
  };
  const code = LISTENS('votes') + "db.doc('votes/'+uid).set(body);";
  const plain = time(page(code + 'draw(1, 2);\n'.repeat(15_000)));
  for (const long of ['a'.repeat(150_000), '"' + 'a'.repeat(150_000) + '"', 'a('.repeat(75_000), "'x'+".repeat(40_000), 'a='.repeat(75_000), '`${'.repeat(50_000)]) expect(time(page(code + long))).toBeLessThan(20 * plain + 200);
});
