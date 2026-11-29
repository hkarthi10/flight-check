import { access, appendFile, readFile, writeFile } from "node:fs/promises";
import { createInterface } from "node:readline/promises";
import { join } from "node:path";

const DEFAULT_API_URL = "http://localhost:8000/api/v1";
const DEFAULT_EVENTS_URL = "http://localhost:8000/api/";
const TEMPLATE = `{
  "apiUrl": "${DEFAULT_API_URL}",
  "eventsUrl": "${DEFAULT_EVENTS_URL}",
  "envKey": "YOUR_CLIENT_SIDE_ENV_KEY"
}
`;
const CONFIG_REMINDER = "# Flight Check config can contain an environment key\nflight-check.json\n";
const ENV_REMINDER = ".env\n";

export interface InitDeps {
  cwd?: string;
  force?: boolean;
  yes?: boolean;
  interactive?: boolean;
  stdin?: NodeJS.ReadableStream;
  stdout?: NodeJS.WritableStream;
  ask?: (question: string, opts?: { hidden?: boolean }) => Promise<string>;
  runCheck?: () => Promise<number>;
}

export interface InitIO {
  log?: (line: string) => void;
  error?: (line: string) => void;
}

type WritableLike = NodeJS.WritableStream & { isTTY?: boolean };

async function askWithReadline(
  question: string,
  hidden: boolean,
  input: NodeJS.ReadableStream,
  output: NodeJS.WritableStream,
): Promise<string> {
  const rl = createInterface({ input, output, terminal: true });
  const writable = output as WritableLike;
  const originalWrite = writable.write.bind(writable) as (chunk: string) => boolean;
  const mute = hidden && writable.isTTY === true;
  try {
    if (mute) {
      originalWrite(question);
      writable.write = ((chunk: string | Uint8Array) => {
        const text = String(chunk);
        return text.includes("\n") ? originalWrite("\n") : true;
      }) as WritableLike["write"];
      return (await rl.question("")).trim();
    }
    return (await rl.question(question)).trim();
  } finally {
    writable.write = originalWrite as WritableLike["write"];
    rl.close();
    if (mute) originalWrite("\n");
  }
}

async function ignoreEntry(cwd: string, name: string, reminder: string, log: (line: string) => void): Promise<void> {
  let existing = "";
  try {
    existing = await readFile(join(cwd, ".gitignore"), "utf8");
  } catch {
    existing = "";
  }
  const escaped = name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  if (new RegExp(`(^|\\r?\\n)\\s*${escaped}\\s*(\\r?\\n|$)`).test(existing)) return;
  const prefix = existing && !existing.endsWith("\n") ? "\n" : "";
  await appendFile(join(cwd, ".gitignore"), prefix + reminder);
  log(`Added ${name} to .gitignore.`);
}

async function runPlaceholder(cwd: string, force: boolean, io: Required<InitIO>): Promise<number> {
  const configPath = join(cwd, "flight-check.json");
  if (!force) {
    try {
      await access(configPath);
      io.error("flight-check.json already exists (use --force to overwrite).");
      return 1;
    } catch {}
  }
  try {
    await writeFile(configPath, TEMPLATE, { flag: force ? "w" : "wx" });
  } catch (e) {
    io.error(
      `Could not write flight-check.json in ${cwd}: ${(e as Error).message}. Check directory permissions or choose a writable cwd, then retry.`,
    );
    return 1;
  }
  await ignoreEntry(cwd, "flight-check.json", CONFIG_REMINDER, io.log);
  io.log("Wrote flight-check.json with placeholders; replace envKey locally and never commit the real key.");
  return 0;
}

async function runInteractive(deps: InitDeps, io: Required<InitIO>): Promise<number> {
  const cwd = deps.cwd ?? process.cwd();
  const ask =
    deps.ask ??
    ((question: string, opts?: { hidden?: boolean }) =>
      askWithReadline(
        question,
        opts?.hidden === true,
        deps.stdin ?? process.stdin,
        deps.stdout ?? process.stdout,
      ));
  const apiUrl = (await ask(`API URL (default ${DEFAULT_API_URL}): `)) || DEFAULT_API_URL;
  const eventsUrl = (await ask(`Events URL (default ${DEFAULT_EVENTS_URL}): `)) || DEFAULT_EVENTS_URL;
  let envKey = "";
  while (!envKey) envKey = await ask("Environment key (required): ", { hidden: true });
  await writeFile(
    join(cwd, ".env"),
    `FLAGSMITH_API_URL=${apiUrl}\nFLAGSMITH_EVENTS_URL=${eventsUrl}\nFLAGSMITH_ENV_KEY=${envKey}\n`,
  );
  await ignoreEntry(cwd, ".env", ENV_REMINDER, io.log);
  io.log("Wrote .env; never commit it.");

  const answer = await ask("Run the check now? (Y/n) ");
  if (answer && !/^y(es)?$/i.test(answer)) {
    io.log("Skipped the check. Run `npx @hkarthi10/flagsmith-flight-check` when ready.");
    return 0;
  }
  if (deps.runCheck) return deps.runCheck();
  const cli = await import("./cli.js");
  return cli.runCli(["doctor"], { cwd });
}

export async function runInit(deps: InitDeps = {}, io: InitIO = {}): Promise<number> {
  const cwd = deps.cwd ?? process.cwd();
  const fullIO: Required<InitIO> = { log: io.log ?? console.log, error: io.error ?? console.error };
  const interactive =
    deps.interactive ?? (!deps.yes && Boolean(process.stdin.isTTY && process.stdout.isTTY));
  return interactive ? runInteractive(deps, fullIO) : runPlaceholder(cwd, deps.force === true, fullIO);
}
