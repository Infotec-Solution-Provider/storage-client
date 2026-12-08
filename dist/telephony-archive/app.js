"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
require("dotenv/config");
const node_net_1 = require("node:net");
const telephony_archive_1 = require("../../generated/telephony-archive");
const config_1 = require("./config");
const filesystem_1 = require("./filesystem");
const http_1 = require("./http");
async function start() {
    const url = (0, config_1.requiredEnv)("TELEPHONY_ARCHIVE_DATABASE_URL");
    const token = (0, config_1.requiredEnv)("TELEPHONY_ARCHIVE_TOKEN");
    const host = (0, config_1.requiredEnv)("TELEPHONY_ARCHIVE_LISTEN_HOST");
    const port = Number((0, config_1.requiredEnv)("TELEPHONY_ARCHIVE_LISTEN_PORT"));
    if (!url.startsWith("file:") || token.length < 32 || /\s/.test(token) ||
        !(0, node_net_1.isIP)(host) || host === "0.0.0.0" || host === "::" ||
        !Number.isInteger(port) || port < 1 || port > 65535) {
        throw new Error("Configuração do acervo inválida.");
    }
    const root = await (0, filesystem_1.resolveRoot)((0, config_1.requiredEnv)("TELEPHONY_ARCHIVE_ROOT"));
    const db = new telephony_archive_1.PrismaClient({ datasourceUrl: url });
    const app = (0, http_1.createArchiveApp)({ db, root }, token);
    app.listen(port, host, error => {
        if (error) {
            console.error("Não foi possível escutar na interface configurada.");
            process.exit(1);
        }
        console.log("Conector do acervo telefônico iniciado.");
    });
}
start().catch(() => {
    console.error("Não foi possível iniciar o acervo telefônico. Confira as variáveis e a raiz aprovada.");
    process.exitCode = 1;
});
