import "dotenv/config";
import { isIP } from "node:net";
import { PrismaClient } from "../../generated/telephony-archive";
import { requiredEnv } from "./config";
import { resolveRoot } from "./filesystem";
import { createArchiveApp } from "./http";

async function start() {
  const url = requiredEnv("TELEPHONY_ARCHIVE_DATABASE_URL");
  const token = requiredEnv("TELEPHONY_ARCHIVE_TOKEN");
  const host = requiredEnv("TELEPHONY_ARCHIVE_LISTEN_HOST");
  const port = Number(requiredEnv("TELEPHONY_ARCHIVE_LISTEN_PORT"));
  if (!url.startsWith("file:") || token.length < 32 || /\s/.test(token) ||
      !isIP(host) || host === "0.0.0.0" || host === "::" ||
      !Number.isInteger(port) || port < 1 || port > 65535) {
    throw new Error("Configuração do acervo inválida.");
  }
  const root = await resolveRoot(requiredEnv("TELEPHONY_ARCHIVE_ROOT"));
  const db = new PrismaClient({ datasourceUrl: url });
  const app = createArchiveApp({ db, root }, token);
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
