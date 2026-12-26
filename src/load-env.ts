import { existsSync } from "node:fs";

export function loadLocalEnv(path = ".env"): void {
  if (existsSync(path)) {
    process.loadEnvFile(path);
  }
}
