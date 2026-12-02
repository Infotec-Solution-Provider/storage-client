"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.storageBasePath = void 0;
const node_path_1 = require("node:path");
require("dotenv/config");
exports.storageBasePath = process.env["STORAGE_PATH"] || (0, node_path_1.join)(process.cwd(), "uploads");
