#!/usr/bin/env node

const { spawn, spawnSync } = require("node:child_process");
const { existsSync, mkdirSync, openSync, readFileSync, writeFileSync } = require("node:fs");
const { join } = require("node:path");

const rootDir = join(__dirname, "..");
const runtimeDir = join(rootDir, ".pixfree-dev");
const logDir = join(runtimeDir, "logs");
const stateFile = join(runtimeDir, "pids.json");

const services = [
  {
    name: "local-api",
    cwd: join(rootDir, "apps", "local-api"),
    command: resolvePythonCommand(),
    args: ["-m", "uvicorn", "app.main:app", "--host", "127.0.0.1", "--port", "8000"],
    url: "http://127.0.0.1:8000/health",
    timeoutMs: 90000,
  },
  {
    name: "worker",
    cwd: rootDir,
    command: resolveNpmCommand(),
    args: ["run", "dev", "--workspace", "apps/worker", "--", "--local", "--port", "8787"],
    url: "http://127.0.0.1:8787/api/config",
    timeoutMs: 45000,
  },
  {
    name: "web",
    cwd: rootDir,
    command: resolveNpmCommand(),
    args: ["run", "dev", "--workspace", "apps/web", "--", "--host", "127.0.0.1", "--port", "5173"],
    url: "http://127.0.0.1:5173",
    timeoutMs: 30000,
  },
];

const action = process.argv[2] ?? "start";

mkdirSync(logDir, { recursive: true });

main();

async function main() {
  try {
    if (action === "start") {
      await startAll();
    } else if (action === "stop") {
      await stopAll();
    } else if (action === "status") {
      await printStatus();
    } else {
      console.error(`Unknown action: ${action}`);
      console.error("Usage: node scripts/dev.js <start|stop|status>");
      process.exitCode = 1;
    }
  } catch (error) {
    console.error(error instanceof Error ? error.message : String(error));
    process.exitCode = 1;
  }
}

async function startAll() {
  const state = loadState();

  for (const service of services) {
    const nextEntry = await ensureStarted(service, state.services[service.name] ?? null);
    if (nextEntry) {
      state.services[service.name] = nextEntry;
    } else {
      delete state.services[service.name];
    }
    saveState(state);
  }

  console.log("Services are ready:");
  for (const service of services) {
    console.log(`- ${service.name}: ${service.url}`);
  }
}

async function stopAll() {
  const state = loadState();
  const names = Object.keys(state.services);

  if (names.length === 0) {
    console.log("No managed services are recorded.");
    return;
  }

  for (const name of names) {
    const entry = state.services[name];
    if (!entry) {
      continue;
    }

    if (isProcessAlive(entry.pid)) {
      await stopProcess(entry.pid);
      console.log(`Stopped ${name} (PID ${entry.pid}).`);
    } else {
      console.log(`Skipped ${name}; PID ${entry.pid} is not running.`);
    }

    delete state.services[name];
    saveState(state);
  }
}

async function printStatus() {
  const state = loadState();

  for (const service of services) {
    const entry = state.services[service.name] ?? null;
    const alive = entry ? isProcessAlive(entry.pid) : false;
    const healthy = await checkHealth(service.url);

    let status = "stopped";
    if (healthy && alive) {
      status = `running (managed, PID ${entry.pid})`;
    } else if (healthy) {
      status = "running (external)";
    } else if (alive) {
      status = `started but unhealthy (managed, PID ${entry.pid})`;
    }

    console.log(`- ${service.name}: ${status} -> ${service.url}`);
  }
}

async function ensureStarted(service, existingEntry) {
  const alreadyHealthy = await checkHealth(service.url);
  if (alreadyHealthy) {
    if (existingEntry && isProcessAlive(existingEntry.pid)) {
      console.log(`${service.name} is already running (PID ${existingEntry.pid}).`);
      return existingEntry;
    }

    console.log(`${service.name} is already running outside the orchestrator.`);
    return null;
  }

  if (existingEntry && isProcessAlive(existingEntry.pid)) {
    await stopProcess(existingEntry.pid);
  }

  const logFile = join(logDir, `${service.name}.log`);
  const stdout = openSync(logFile, "a");
  const stderr = openSync(logFile, "a");
  const child = spawn(service.command, service.args, {
    cwd: service.cwd,
    detached: true,
    stdio: ["ignore", stdout, stderr],
    env: process.env,
    shell: needsShell(service.command),
  });

  child.unref();

  const ready = await waitForHealth(service.url, service.timeoutMs);
  if (!ready) {
    await stopProcess(child.pid);
    throw new Error(`${service.name} did not become healthy in time. Check ${logFile}.`);
  }

  console.log(`Started ${service.name} (PID ${child.pid}).`);
  return {
    pid: child.pid,
    url: service.url,
    logFile,
    startedAt: new Date().toISOString(),
  };
}

function loadState() {
  if (!existsSync(stateFile)) {
    return { services: {} };
  }

  try {
    const parsed = JSON.parse(readFileSync(stateFile, "utf8"));
    return {
      services: parsed.services ?? {},
    };
  } catch {
    return { services: {} };
  }
}

function saveState(state) {
  writeFileSync(stateFile, JSON.stringify(state, null, 2));
}

function resolveNpmCommand() {
  return process.platform === "win32" ? "npm.cmd" : "npm";
}

function needsShell(command) {
  if (process.platform !== "win32") {
    return false;
  }

  const lower = command.toLowerCase();
  return lower.endsWith(".cmd") || lower.endsWith(".bat");
}

function resolvePythonCommand() {
  const candidates = [
    join(rootDir, "apps", "local-api", ".venv", "Scripts", "python.exe"),
    join(rootDir, "apps", "local-api", ".venv", "bin", "python"),
    "python3",
    "python",
  ];

  for (const candidate of candidates) {
    if (candidate.includes("/") || candidate.includes("\\") ? existsSync(candidate) : commandWorks(candidate)) {
      return candidate;
    }
  }

  throw new Error("No Python interpreter found for apps/local-api.");
}

function commandWorks(command) {
  const result = spawnSync(command, ["--version"], { stdio: "ignore" });
  return result.status === 0;
}

function isProcessAlive(pid) {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}

async function stopProcess(pid) {
  if (!pid || !isProcessAlive(pid)) {
    return;
  }

  if (process.platform === "win32") {
    spawnSync("taskkill", ["/PID", String(pid), "/T", "/F"], { stdio: "ignore" });
    return;
  }

  try {
    process.kill(-pid, "SIGTERM");
  } catch {
    process.kill(pid, "SIGTERM");
  }

  const deadline = Date.now() + 5000;
  while (Date.now() < deadline) {
    if (!isProcessAlive(pid)) {
      return;
    }
    await sleep(250);
  }

  try {
    process.kill(-pid, "SIGKILL");
  } catch {
    if (isProcessAlive(pid)) {
      process.kill(pid, "SIGKILL");
    }
  }
}

async function waitForHealth(url, timeoutMs) {
  const deadline = Date.now() + timeoutMs;

  while (Date.now() < deadline) {
    if (await checkHealth(url)) {
      return true;
    }
    await sleep(1000);
  }

  return false;
}

async function checkHealth(url) {
  try {
    const response = await fetch(url, { signal: AbortSignal.timeout(2000) });
    return response.ok;
  } catch {
    return false;
  }
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}
