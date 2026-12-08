import "dotenv/config";
import { PrismaClient } from "../../generated/telephony-archive";
import { requiredEnv } from "./config";
import { resolveRoot } from "./filesystem";
import { indexArchive } from "./indexer";

async function run() {
  const args = process.argv.slice(2);
  const dryRun = args.includes("--dry-run");
  if (args.length > Number(dryRun)) throw new Error("Use somente --dry-run.");
  const url = requiredEnv("TELEPHONY_ARCHIVE_DATABASE_URL");
  if (!url.startsWith("file:")) throw new Error("Catálogo do acervo inválido.");
  const root = await resolveRoot(requiredEnv("TELEPHONY_ARCHIVE_ROOT"));
  const db = new PrismaClient({ datasourceUrl: url });
  try {
    const report = await indexArchive({ db, root }, dryRun);
    console.log(JSON.stringify(report, null, 2));
    if (report.unavailableDirectories) process.exitCode = 1;
  } finally {
    await db.$disconnect();
  }
}

run().catch(() => {
  console.error("Inventário do acervo não publicado. Confira a raiz aprovada, a migração do catálogo ou outra reindexação em curso.");
  process.exitCode = 1;
});
