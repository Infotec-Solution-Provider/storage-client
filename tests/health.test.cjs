const assert = require("node:assert/strict");
const { spawn } = require("node:child_process");
const { once } = require("node:events");
const { mkdtemp, mkdir, rm, stat } = require("node:fs/promises");
const { createServer } = require("node:net");
const { tmpdir } = require("node:os");
const { join, resolve } = require("node:path");
const { DatabaseSync } = require("node:sqlite");
const { test } = require("node:test");

async function withAgent(t, { configured, createDatabase, createDirectory }) {
    const project = resolve(__dirname, "..");
    const directory = await mkdtemp(join(tmpdir(), "storage-health-"));
    const database = join(directory, "files.sqlite");
    const storage = join(directory, "private-storage-path");
    if (createDatabase) {
        const connection = new DatabaseSync(database);
        connection.exec("CREATE TABLE files (id TEXT NOT NULL PRIMARY KEY)");
        connection.close();
    }
    if (createDirectory) await mkdir(storage);
    const reservedPort = createServer();
    reservedPort.listen(0, "127.0.0.1");
    await once(reservedPort, "listening");
    const { port } = reservedPort.address();
    await new Promise(resolveClose => reservedPort.close(resolveClose));
    const child = spawn(process.execPath, [join(project, "dist", "app.js")], {
        cwd: directory,
        env: {
            ...process.env,
            DOTENV_CONFIG_PATH: join(directory, ".env"),
            DATABASE_URL: `file:${database.replaceAll("\\", "/")}`,
            LISTEN_PORT: String(port),
            STORAGE_PATH: storage,
            STORAGE_HEALTH_AUTHORIZATION: configured ? "test-private-secret" : "",
            WABA_TOKEN: "test-token",
            WABA_PHONE_ID: "test-phone",
        },
    });
    const exited = once(child, "exit");
    t.after(async () => {
        child.kill();
        await exited;
        await rm(directory, { force: true, recursive: true });
    });
    const endpoint = await new Promise((resolveEndpoint, reject) => {
        const timeout = setTimeout(() => reject(new Error("Storage client did not start")), 5000);
        child.once("exit", code => {
            clearTimeout(timeout);
            reject(new Error(`Storage client exited with code ${code}`));
        });
        child.stdout.on("data", chunk => {
            const port = /Server is running on port\s+(\d+)/.exec(chunk.toString())?.[1];
            if (port) {
                clearTimeout(timeout);
                resolveEndpoint(`http://127.0.0.1:${port}/api/health`);
            }
        });
    });
    const health = authorization => fetch(endpoint, { headers: authorization ? { authorization } : {} });
    return { health, database, storage };
}

test("health needs the configured secret and checks existing SQLite metadata and directory", async t => {
    const { health } = await withAgent(t, { configured: true, createDatabase: true, createDirectory: true });
    assert.equal((await health()).status, 401);
    assert.equal((await health("wrong")).status, 401);
    const response = await health("test-private-secret");
    assert.equal(response.status, 200);
    assert.equal(response.headers.get("cache-control"), "no-store, private");
    assert.deepEqual(await response.json(), { service: "storage-client", version: 1, database: "ok", directory: "ok" });
});

test("health reports a missing database and root without creating either", async t => {
    const { health, database, storage } = await withAgent(t, { configured: true, createDatabase: false, createDirectory: false });
    const response = await health("test-private-secret");
    assert.equal(response.status, 503);
    assert.deepEqual(await response.json(), { service: "storage-client", version: 1, database: "failed", directory: "not_created" });
    await assert.rejects(stat(database), { code: "ENOENT" });
    await assert.rejects(stat(storage), { code: "ENOENT" });
});

test("health is disabled until the agent is configured", async t => {
    const { health } = await withAgent(t, { configured: false, createDatabase: false, createDirectory: false });
    assert.equal((await health("test-private-secret")).status, 404);
});
