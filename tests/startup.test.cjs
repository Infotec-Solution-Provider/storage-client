const assert = require('node:assert/strict');
const { spawnSync } = require('node:child_process');
const { once } = require('node:events');
const { mkdtempSync, rmdirSync } = require('node:fs');
const net = require('node:net');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');

test('exits with failure when the HTTP port is already in use', async (t) => {
    const project = path.resolve(__dirname, '..');
    const workingDirectory = mkdtempSync(path.join(os.tmpdir(), 'storage-client-startup-'));
    t.after(() => rmdirSync(workingDirectory));

    const portOwner = net.createServer();
    portOwner.listen(0);
    await once(portOwner, 'listening');
    t.after(() => new Promise((resolve) => portOwner.close(resolve)));

    const result = spawnSync(process.execPath, [path.join(project, 'dist', 'app.js')], {
        cwd: workingDirectory,
        env: {
            ...process.env,
            DOTENV_CONFIG_PATH: path.join(workingDirectory, '.env'),
            LISTEN_PORT: String(portOwner.address().port),
            WABA_TOKEN: 'test-token',
            WABA_PHONE_ID: 'test-phone',
        },
        encoding: 'utf8',
        timeout: 10000,
    });

    assert.ifError(result.error);
    assert.equal(result.status, 1);
    assert.match(result.stderr, /EADDRINUSE/);
    assert.doesNotMatch(result.stdout, /Server is running on port/);
});
