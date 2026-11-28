import { access, appendFile, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";

const TEMPLATE = `{
  "apiUrl": "http://localhost:8000/api/v1",
  "eventsUrl": "http://localhost:8000/api/",
  "envKey": "YOUR_CLIENT_SIDE_ENV_KEY"
}
`;

const REMINDER = "# Flight Check config can contain an environment key\nflight-check.json\n";

export interface InitDeps {
  cwd?: string;
  force?: boolean;
}

export interface InitIO {
  log?: (line: string) => void;
  error?: (line: string) => void;
}

export async function runInit(deps: InitDeps = {}, io: InitIO = {}): Promise<number> {
  const cwd = deps.cwd ?? process.cwd();
  const log = io.log ?? console.log;
  const error = io.error ?? console.error;
  const configPath = join(cwd, "flight-check.json");
  const gitignorePath = join(cwd, ".gitignore");

  if (!deps.force) {
    try {
      await access(configPath);
      error("flight-check.json already exists (use --force to overwrite).");
      return 1;
    } catch {}
  }

  try {
    await writeFile(configPath, TEMPLATE, { flag: deps.force ? "w" : "wx" });
  } catch (e) {
    error(`Could not write flight-check.json: ${(e as Error).message}`);
    return 1;
  }

  let existing = "";
  try {
    existing = await readFile(gitignorePath, "utf8");
  } catch {
    existing = "";
  }
  if (!/(^|\r?\n)\s*flight-check\.json\s*(\r?\n|$)/.test(existing)) {
    const prefix = existing && !existing.endsWith("\n") ? "\n" : "";
    await appendFile(gitignorePath, prefix + REMINDER);
    log("Added flight-check.json to .gitignore.");
  }
  log("Wrote flight-check.json with placeholders; replace envKey locally and never commit the real key.");
  return 0;
}
