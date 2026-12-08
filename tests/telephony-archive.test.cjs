const assert = require("node:assert/strict");
const { once } = require("node:events");
const { execFileSync } = require("node:child_process");
const fs = require("node:fs/promises");
const os = require("node:os");
const path = require("node:path");
const test = require("node:test");
const { PrismaClient } = require("../generated/telephony-archive");
const { resolveRoot } = require("../dist/telephony-archive/filesystem");
const { createArchiveApp } = require("../dist/telephony-archive/http");
const { indexArchive } = require("../dist/telephony-archive/indexer");

function validWave() {
  const wave = Buffer.alloc(46);
  wave.write("RIFF", 0);
  wave.writeUInt32LE(wave.length - 8, 4);
  wave.write("WAVEfmt ", 8);
  wave.writeUInt32LE(16, 16);
  wave.writeUInt16LE(1, 20);
  wave.writeUInt16LE(1, 22);
  wave.writeUInt32LE(8000, 24);
  wave.writeUInt32LE(16000, 28);
  wave.writeUInt16LE(2, 32);
  wave.writeUInt16LE(16, 34);
  wave.write("data", 36);
  wave.writeUInt32LE(2, 40);
  return wave;
}

test("publica inventário incremental e serve somente os originais indexados", async t => {
  const workspace = await fs.mkdtemp(path.join(os.tmpdir(), "g33-archive-"));
  const rootPath = path.join(workspace, "delphi");
  const operatorPath = path.join(rootPath, "Operador.Teste");
  const externalPath = path.join(workspace, "fora");
  const dbUrl = "file:" + path.join(workspace, "fixture.db").replaceAll("\\", "/");
  await fs.mkdir(operatorPath, { recursive: true });
  await fs.mkdir(externalPath);
  let db;
  let server;
  t.after(async () => {
    if (server) {
      const closed = new Promise(resolve => server.close(resolve));
      server.closeAllConnections();
      await closed;
    }
    await db?.$disconnect();
    await fs.rm(workspace, { recursive: true, force: true });
  });
  const env = { ...process.env, CHECKPOINT_DISABLE: "1", TELEPHONY_ARCHIVE_DATABASE_URL: dbUrl };
  execFileSync(process.execPath, ["dist/telephony-archive/db-prepare.js"], { env });
  execFileSync(process.execPath, ["node_modules/prisma/build/index.js", "migrate", "deploy",
    "--schema", "prisma/archive/schema.prisma"], { env });
  db = new PrismaClient({ datasourceUrl: dbUrl });
  const root = await resolveRoot(rootPath);
  const token = "a".repeat(32);
  server = createArchiveApp({ db, root }, token).listen(0, "127.0.0.1");
  await once(server, "listening");
  const host = `http://127.0.0.1:${server.address().port}`;
  const request = (route, headers = { authorization: "Bearer " + token }) =>
    fetch(host + "/api/telephony-archive" + route, { headers });
  const query = "/inventory?from=2026-11-01&to=2026-12-01";
  assert.equal((await request(query, {})).status, 401);
  assert.equal((await request(query)).status, 503);
  assert.equal((await fetch(host + "/api/storage")).status, 404);
  const wave = validWave();
  const mp3 = Buffer.alloc(427);
  mp3.set([73, 68, 51, 4, 0, 0, 0, 0, 0, 0, 255, 251, 144, 100]);
  const wavePath = path.join(operatorPath, "00000022_30-11-2026_12.30.05.wav");
  const sameDateMp3 = path.join(operatorPath, "22_30-11-2026-12-30-05.mp3");
  await fs.writeFile(wavePath, wave);
  await fs.writeFile(sameDateMp3, mp3);
  await fs.writeFile(path.join(operatorPath, "SEM_RESULTADO_29-11-2026-08-00-00.mp3"), mp3);
  await fs.writeFile(path.join(operatorPath, "00000033_28-11-2026_12.30.05.wav"), "wav truncado");
  const unknown = path.join(operatorPath, "nome-sem-data.wav");
  await fs.writeFile(unknown, wave);
  await fs.utimes(unknown, new Date("2026-11-28T01:00:00Z"), new Date("2026-11-28T01:00:00Z"));
  await fs.writeFile(path.join(externalPath, "123_01-12-2026-12-30-10.mp3"), mp3);
  await fs.symlink(externalPath, path.join(rootPath, "link"), "junction");

  const dryRun = await indexArchive({ db, root }, true);
  assert.equal(dryRun.published, false);
  assert.equal(dryRun.skippedLinks, 1);
  assert.equal((await request(query)).status, 503);
  const initial = await indexArchive({ db, root }, false);
  assert.equal(initial.published, true);
  assert.equal(initial.indexed, 4);
  assert.equal(initial.invalidMedia, 1);
  assert.equal(initial.ambiguous, 2);
  assert.equal(initial.duplicates, 2);
  assert.equal(initial.unknownDate, 1);
  assert.equal(initial.earliest, "2026-11-27 22:00:00");
  assert.equal(JSON.stringify(initial).includes("Operador.Teste"), false);

  const firstPage = await (await request(query + "&limit=1")).json();
  const secondPage = await (await request(query + "&cursor=" + firstPage.nextCursor)).json();
  const [first] = firstPage.items;
  assert.equal(first.localAt, "2026-11-30 12:30:05");
  assert.equal(first.operatorKey, "operador.teste");
  assert.equal(first.customerCode, 22);
  assert.equal(first.ambiguous, true);
  assert.equal(first.dateSource, "filename");
  assert.equal("relativePath" in first, false);
  assert.equal(secondPage.items.length, 3);
  assert.equal(new Set([first.id, ...secondPage.items.map(item => item.id)]).size, 4);
  const explicit = "&beforeLocalAt=" + encodeURIComponent(first.localAt) + "&beforeId=" + first.id;
  assert.deepEqual(await (await request(query + explicit)).json(), secondPage);
  assert.equal((await request(query + "&cursor=invalid")).status, 400);
  assert.equal((await request("/files/../meta")).status, 404);
  assert.deepEqual(await (await request("/files/" + first.id + "/meta")).json(), first);

  const wav = [first, ...secondPage.items].find(item => item.format === "wav" && item.customerCode === 22);
  const range = await request("/files/" + wav.id, { authorization: "Bearer " + token, range: "bytes=0-3" });
  assert.equal(range.status, 206);
  assert.equal(range.headers.get("Content-Range"), "bytes 0-3/46");
  assert.equal(range.headers.get("Content-Type"), "audio/wav");
  assert.equal(await range.text(), "RIFF");
  const invalidRange = await request("/files/" + wav.id, {
    authorization: "Bearer " + token, range: "bytes=46-48",
  });
  assert.equal(invalidRange.status, 416);
  const mp3Entry = [first, ...secondPage.items].find(item => item.format === "mp3");
  const response = await request("/files/" + mp3Entry.id);
  assert.equal(response.headers.get("Content-Type"), "audio/mpeg");
  assert.deepEqual(Buffer.from(await response.arrayBuffer()), mp3);

  const second = await indexArchive({ db, root }, false);
  assert.equal(second.reused, 4, JSON.stringify(second));
  assert.deepEqual(await (await request(query + "&limit=1")).json(), firstPage);
  await fs.unlink(wavePath);
  assert.equal((await request("/files/" + wav.id)).status, 404);
  const updated = await indexArchive({ db, root }, false);
  assert.equal(updated.removed, 1);
  assert.equal(updated.ambiguous, 0);
  const all = await (await request(query)).json();
  assert.equal(all.items.some(item => item.id === wav.id), false);
  assert.equal(all.items.length, 3);

  await fs.rename(rootPath, path.join(workspace, "desmontado"));
  assert.equal((await request(query)).status, 503);
});
