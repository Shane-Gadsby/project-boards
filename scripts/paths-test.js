const pb = require(require('path').join(__dirname, '..', 'bin', 'pb'));
const w = require('path').win32, x = require('path').posix;
const assert = require('assert');
assert.strictEqual(pb.toBoardPath('C:\\Users\\a\\repo\\docs\\t.md', 'C:\\Users\\a\\repo', w), 'docs/t.md');
assert.strictEqual(pb.toBoardPath('c:\\users\\A\\Repo\\docs\\t.md', 'C:\\Users\\a\\repo', w), 'docs/t.md');
assert.strictEqual(pb.toBoardPath('D:\\other\\t.md', 'C:\\Users\\a\\repo', w), 'D:\\other\\t.md');
assert.strictEqual(pb.toBoardPath('C:\\Users\\a\\repo2\\t.md', 'C:\\Users\\a\\repo', w), 'C:\\Users\\a\\repo2\\t.md');
assert.strictEqual(pb.toBoardPath('C:\\Users\\a\\repo', 'C:\\Users\\a\\repo', w), '.');
assert.strictEqual(pb.toBoardPath('/home/a/repo/x/y.md', '/home/a/repo', x), 'x/y.md');
assert.strictEqual(pb.toBoardPath('/home/a/repo-b/y.md', '/home/a/repo', x), '/home/a/repo-b/y.md');
assert.strictEqual(pb.toBoardPath('/home/a/Repo/y.md', '/home/a/repo', x), '/home/a/Repo/y.md');
assert.strictEqual(pb.fromBoardPath('docs/t.md', 'C:\\Users\\a\\repo', w), 'C:\\Users\\a\\repo\\docs\\t.md');
assert.strictEqual(pb.fromBoardPath('docs/t.md', '/home/b/work/repo', x), '/home/b/work/repo/docs/t.md');
assert.strictEqual(pb.fromBoardPath('/srv/x.md', 'C:\\r', w), '/srv/x.md');
assert.strictEqual(pb.fromBoardPath('D:\\x.md', '/home/b', x), 'D:\\x.md');
// round trip across machines
const stored = pb.toBoardPath('C:\\Users\\a\\repo\\docs\\t.md', 'C:\\Users\\a\\repo', w);
assert.strictEqual(pb.fromBoardPath(stored, '/home/b/repo', x), '/home/b/repo/docs/t.md');
// matching: per-machine entry wins, deepest wins, missing folders skipped
const real = (f) => { if (/gone/.test(f)) throw new Error('no'); return f; };
const list = [{ slug: 'a', path: '/home/a/repo' }, { slug: 'b', path: '/home/a/repo/sub', paths: { pc2: { path: 'D:\\code\\b' } } }, { slug: 'c', path: '/gone/c' }];
assert.strictEqual(pb.matchProject(list, '/home/a/repo/sub/x', 'pc1', real, x).slug, 'b');
assert.strictEqual(pb.matchProject(list, 'D:\\code\\b\\src', 'pc2', real, w).slug, 'b');
assert.strictEqual(pb.matchProject(list, '/home/a/repo/sub/x', 'pc2', real, x).slug, 'a');
assert.strictEqual(pb.matchProject(list, '/elsewhere', 'pc1', real, x), null);
console.log('paths ok');
