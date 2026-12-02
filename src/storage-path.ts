import { join } from "node:path";
import "dotenv/config";

export const storageBasePath = process.env["STORAGE_PATH"] || join(process.cwd(), "uploads");
