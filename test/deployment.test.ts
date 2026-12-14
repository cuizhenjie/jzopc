import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, existsSync, rmSync, cpSync, symlinkSync, readlinkSync, lstatSync, utimesSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';

const repo = resolve(import.meta.dirname, '..');
function write(path: string, content: string) { mkdirSync(resolve(path, '..'), { recursive: true }); writeFileSync(path, content); }

test('standalone assembly excludes environment files at every copied source and preserves relative links', () => {
  const root = mkdtempSync(join(tmpdir(), 'jizhi-assembly-'));
  try {
    cpSync(join(repo, 'scripts/prepare-deploy.mjs'), join(root, 'scripts/prepare-deploy.mjs'), { recursive: true });
    const stand = join(root, '.next-check/standalone');
    for (const [file, content] of Object.entries({
      'server.js': '// fixture', 'src/app/api/og/fonts/NotoSansSC-Regular.otf': 'font', '.env': 'SECRET',
      'nested/.env.local': 'SECRET', 'node_modules/pkg/index.js': '// package',
    })) write(join(stand, file), content);
    symlinkSync('./pkg', join(stand, 'node_modules/pkg-alias'));
    write(join(root, '.next-check/static/app.js'), '// static');
    write(join(root, '.next-check/static/.env.production'), 'SECRET');
    write(join(root, 'public/logo.svg'), '<svg/>');
    write(join(root, 'public/nested/.env'), 'SECRET');
    const result = spawnSync(process.execPath, [join(root, 'scripts/prepare-deploy.mjs')], { env: { ...process.env, NEXT_DIST_DIR: '.next-check' }, encoding: 'utf8' });
    assert.equal(result.status, 0, result.stderr);
    for (const path of ['.env', 'nested/.env.local', '.next-check/static/.env.production', 'public/nested/.env']) assert.equal(existsSync(join(root, 'deploy', path)), false);
    assert.equal(readlinkSync(join(root, 'deploy/node_modules/pkg-alias')), './pkg');
    assert.ok(existsSync(join(root, 'deploy/.next-check/static/app.js')));
  } finally { rmSync(root, { recursive: true, force: true }); }
});

test('release fixtures: reject traversal, architecture mismatch and duplicate IDs; restore prior release on HTTP failure', () => {
  const root = mkdtempSync(join(tmpdir(), 'jizhi-release-'));
  const app = join(root, 'app');
  const bin = join(root, 'bin');
  mkdirSync(bin);
  const scripts: Record<string, string> = {
    uname: 'echo Linux', sleep: 'exit 0',
    id: 'case "$1" in -u) echo "$MOCK_UID";; -un) echo "$MOCK_USER";; *) exit 1;; esac',
    flock: '[ "$*" = "-n 9" ] && [ "$MOCK_BUSY" != yes ]',
    setfacl: 'echo "$*" >> "$MOCK_APP/acl.log"; [ "$MOCK_ACL_FAIL" != yes ]',
    systemctl: 'echo "$*" >> "$MOCK_APP/restart.log"; case "$(readlink "$MOCK_APP/current")" in */restart-fail) exit 1;; */good) [ "$MOCK_ROLLBACK_FAIL" != yes ];; esac',
    pm2: 'echo "$*" >> "$MOCK_APP/pm2.log"',
    rm: 'case "$*" in */cleanup-fail) exit 1;; esac; exec /bin/rm "$@"',
    curl: 'case "$(readlink "$MOCK_APP/current")" in */bad|*/bad-rollback) printf 500;; *) case "$*" in */api/leads) printf 405;; *) printf 200;; esac;; esac',
  };
  for (const [name, body] of Object.entries(scripts)) writeFileSync(join(bin, name), '#!/bin/sh\n' + body + '\n', { mode: 0o755 });
  function archive(id: string, arch: string = process.arch, traversal = false, links = 'normal', restricted = '') {
    const path = join(root, id + '.tar.gz');
    const made = spawnSync('python3', ['-c', `import io,json,tarfile,sys
p,release,arch,traversal,links,restricted=sys.argv[1:]
with tarfile.open(p,'w:gz') as t:
 if restricted=='directory':
  i=tarfile.TarInfo('public'); i.type=tarfile.DIRTYPE; i.mode=0o700; t.addfile(i)
 for name,value in {'server.js':'// fixture','.next/static/app.js':'// static','public/logo.svg':'svg','RELEASE-METADATA.json':json.dumps({'platform':'linux','arch':arch,'releaseId':release})}.items():
  data=value.encode(); i=tarfile.TarInfo(name); i.size=len(data)
  if restricted=='file' and name=='server.js': i.mode=0o600
  t.addfile(i,io.BytesIO(data))
 symlinks = {'escape':{'pivot':'.','escape-link':'pivot/../previous/server.js'}, 'cycle':{'cycle-a':'cycle-b','cycle-b':'cycle-a'},
             'cache':{'.next/cache':'static'}, 'server':{'.next/server':'static'}, 'route-cache':{'.next/server/route-cache':'../static'}}
 for name,target in symlinks.get(links, {'server-alias.js':'server.js'}).items():
  i=tarfile.TarInfo(name); i.type=tarfile.SYMTYPE; i.linkname=target; i.mode=0o600; t.addfile(i)
 if traversal=='yes':
  data=b'escape'; i=tarfile.TarInfo('../escaped'); i.size=len(data); t.addfile(i,io.BytesIO(data))
`, path, id, arch, traversal ? 'yes' : 'no', links, restricted], { encoding: 'utf8' });
    assert.equal(made.status, 0, made.stderr);
    writeFileSync(path + '.sha256', `${createHash('sha256').update(readFileSync(path)).digest('hex')}  ${id}.tar.gz\n`);
    return path;
  }
  function run(path: string, id: string, overrides: Record<string, string> = {}) {
    return spawnSync('bash', [join(repo, 'scripts/deploy-release.sh'), path, id, app], {
      encoding: 'utf8',
      env: {
        ...process.env, PATH: `${bin}:${process.env.PATH}`, MOCK_APP: app, MOCK_UID: '1001', MOCK_USER: 'jimei',
        PROCESS_MANAGER: 'systemd', HEALTH_ATTEMPTS: '1', HEALTH_INTERVAL: '0', KEEP_RELEASES: '5', ...overrides,
      },
    });
  }
  try {
    const good = archive('good');
    for (const [user, uid] of [['root', '0'], ['jimei', '0'], ['jizhi', '999'], ['other', '1002']]) {
      const rejected = run(good, 'good', { MOCK_USER: user, MOCK_UID: uid, SUDO: '', USER: 'jimei' });
      assert.notEqual(rejected.status, 0);
      assert.match(rejected.stderr, /仅允许使用 jimei/);
      assert.equal(existsSync(app), false);
    }
    assert.match(run(good, 'good', { MOCK_BUSY: 'yes' }).stderr, /已有发布/);
    assert.notEqual(run(good, '../outside').status, 0);
    assert.notEqual(run(archive('wrong', 'unsupported'), 'wrong').status, 0);
    assert.notEqual(run(archive('escape', process.arch, true), 'escape').status, 0);
    assert.equal(existsSync(join(root, 'escaped')), false);
    for (const kind of ['file', 'directory']) {
      const id = `private-${kind}`;
      const rejected = run(archive(id, process.arch, false, 'normal', kind), id);
      assert.notEqual(rejected.status, 0);
      assert.match(rejected.stderr, /jizhi 需要文件可读、目录可读且可遍历/);
      assert.equal(existsSync(join(app, 'releases', id)), false);
    }
    for (const mode of ['escape', 'cycle']) {
      const id = `links-${mode}`;
      const rejected = run(archive(id, process.arch, false, mode), id);
      assert.notEqual(rejected.status, 0);
      assert.match(rejected.stderr, /链接/);
      assert.equal(existsSync(join(app, 'releases', id)), false);
    }
    const mismatch = archive('checksum-wrong-file');
    writeFileSync(mismatch + '.sha256', readFileSync(good + '.sha256'));
    const wrongFile = run(mismatch, 'checksum-wrong-file');
    assert.notEqual(wrongFile.status, 0);
    assert.match(wrongFile.stderr, /文件名必须匹配/);
    const duplicate = archive('checksum-duplicate');
    const record = readFileSync(duplicate + '.sha256', 'utf8');
    writeFileSync(duplicate + '.sha256', record + record);
    assert.notEqual(run(duplicate, 'checksum-duplicate').status, 0);
    const corrupt = archive('checksum-corrupt');
    writeFileSync(corrupt + '.sha256', `${'0'.repeat(64)}  checksum-corrupt.tar.gz\n`);
    assert.notEqual(run(corrupt, 'checksum-corrupt').status, 0);
    for (const mode of ['cache', 'server', 'route-cache']) {
      const id = `link-${mode}`;
      const rejected = run(archive(id, process.arch, false, mode), id);
      assert.notEqual(rejected.status, 0);
      assert.match(rejected.stderr, /缓存路径必须是真实目录/);
      assert.equal(existsSync(join(app, 'acl.log')), false);
      assert.equal(existsSync(join(app, 'current')), false);
    }
    const first = run(good, 'good', { SERVICE_NAME: 'other', APP_USER: 'other' });
    assert.equal(first.status, 0, first.stderr + first.stdout);
    const previous = readlinkSync(join(app, 'current'));
    assert.equal(readlinkSync(join(previous, 'server-alias.js')), 'server.js');
    const restart = '--no-ask-password restart jizhi.service\n';
    const restarts = () => readFileSync(join(app, 'restart.log'), 'utf8');
    assert.equal(restarts(), restart);
    const caches = ['.next/cache', '.next/server/route-cache'].map(path => join(previous, path));
    for (const cache of caches) assert.ok(lstatSync(cache).isDirectory());
    assert.equal(readFileSync(join(app, 'acl.log'), 'utf8'), `-m u:jizhi:rwx,d:u:jizhi:rwx,d:u:jimei:rwx -- ${caches.join(' ')}\n`);
    assert.notEqual(run(archive('no-acl'), 'no-acl', { MOCK_ACL_FAIL: 'yes' }).status, 0);
    assert.equal(readlinkSync(join(app, 'current')), previous);
    assert.equal(restarts(), restart);
    assert.notEqual(run(good, 'good').status, 0);
    assert.equal(readlinkSync(join(app, 'current')), previous);
    const failedRestart = run(archive('restart-fail'), 'restart-fail');
    assert.notEqual(failedRestart.status, 0);
    assert.equal(readlinkSync(join(app, 'current')), previous);
    assert.equal(restarts(), restart.repeat(3));
    const bad = run(archive('bad'), 'bad');
    assert.notEqual(bad.status, 0);
    assert.equal(readlinkSync(join(app, 'current')), previous);
    assert.match(bad.stdout + bad.stderr, /回滚/);
    assert.equal(restarts(), restart.repeat(5));
    const denied = run(archive('bad-rollback'), 'bad-rollback', { MOCK_ROLLBACK_FAIL: 'yes' });
    assert.notEqual(denied.status, 0);
    assert.equal(readlinkSync(join(app, 'current')), previous);
    assert.match(denied.stderr, /回滚重启失败，请手动检查/);
    assert.doesNotMatch(denied.stdout + denied.stderr, /站点恢复正常/);
    assert.equal(restarts(), restart.repeat(7));
    const stale = join(app, 'releases/cleanup-fail');
    mkdirSync(stale);
    utimesSync(stale, 1, 1);
    const pm2 = run(archive('alternate'), 'alternate', { PROCESS_MANAGER: 'pm2', KEEP_RELEASES: '2' });
    assert.equal(pm2.status, 0, pm2.stderr + pm2.stdout);
    assert.match(pm2.stdout, /清理旧版本失败.*cleanup-fail/);
    assert.ok(existsSync(previous));
    assert.equal(restarts(), restart.repeat(7));
    assert.match(readFileSync(join(app, 'pm2.log'), 'utf8'), /^delete jizhi\nstart .*pm2\.config\.cjs --cwd .* --update-env\nsave\n$/);
  } finally { rmSync(root, { recursive: true, force: true }); }
});
