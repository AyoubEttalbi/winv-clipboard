// Run: gjs -m tests/store.test.js
import GLib from 'gi://GLib';
import System from 'system';
import {HistoryStore} from '../extension/store.js';

const root = GLib.dir_make_tmp('winv-XXXXXX');
const dirs = {cacheDir: `${root}/run`, pinnedDir: `${root}/data`};
const png = n => new GLib.Bytes(new Uint8Array([137, 80, 78, 71, n]));
const exists = path => GLib.file_test(path, GLib.FileTest.EXISTS);
const texts = s => s.items.map(i => i.text ?? i.kind).join();
let failed = 0;
const check = (name, ok) => { print(`${ok ? 'ok  ' : 'FAIL'} ${name}`); failed += ok ? 0 : 1; };

let s = new HistoryStore({...dirs, maxItems: 3, maxBytes: 100});
'abc'.split('').forEach(t => s.addText(t));
check('newest first', texts(s) === 'c,b,a');
s.addText('a');
check('copying again moves to top without duplicate', texts(s) === 'a,c,b');
const b = s.items[2].hash;
s.togglePin(b);
'def'.split('').forEach(t => s.addText(t));
check('limit drops oldest unpinned, keeps pinned', texts(s) === 'f,e,d,b');
check('oversized entry ignored', s.addText('x'.repeat(101)) === null && s.items.length === 4);
check('empty text ignored', s.addText('') === null);

const img = s.addImage('image/png', png(1));
const runPath = s.get(img).path;
check('image stored in cache dir', runPath.startsWith(dirs.cacheDir) && exists(runPath));
s.togglePin(img);
check('pinned image moves to data dir', !exists(runPath) && s.get(img).path.startsWith(dirs.pinnedDir));
const gone = s.get(s.addImage('image/png', png(2))).path;
s.clearUnpinned();
check('clear keeps only pinned', texts(s) === 'image,b');
check('clear deletes image files', !exists(gone));

s = new HistoryStore({...dirs, maxItems: 3});
check('pinned survive restart', texts(s) === 'image,b' && s.items.every(i => i.pinned));
check('image bytes survive restart', s.readImage(s.get(img)).equal(png(1)));
const pinnedPath = s.get(img).path;
s.remove(img);
check('remove deletes pinned file', !exists(pinnedPath));
s = new HistoryStore(dirs);
for (let i = 0; i < 2000; i++)
    s.addText(`entry ${i}`);
check('no limit by default', s.items.filter(i => !i.pinned).length === 2000);
s.setLimits(10, 100);
check('a limit can still be set', s.items.filter(i => !i.pinned).length === 10);
GLib.file_set_contents(`${dirs.pinnedDir}/pinned.json`, '{broken');
s = new HistoryStore(dirs);
check('corrupt index is set aside', s.items.length === 0 && exists(`${dirs.pinnedDir}/pinned.json.broken`));
GLib.spawn_command_line_sync(`rm -r ${root}`);
System.exit(failed ? 1 : 0);
