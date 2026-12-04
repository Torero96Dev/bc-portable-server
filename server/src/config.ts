import * as path from "@std/path";

export interface ServerConfig {
  port: number;
  fallbackPort: number;
  host: string;
  environment: string;
  databasePath: string;
  clientPath: string;
  customScriptsPath: string;
  maxHttpBufferSize: number;
  ipConnectionLimit: number;
  ipConnectionRateLimit: number;
  clientMessageRateLimit: number;
  maxIpAccountPerDay: number;
  maxIpAccountPerHour: number;
  logLevel: "standard" | "verbose";
}

const DEFAULT_CONFIG: ServerConfig = {
  port: 80,
  fallbackPort: 4288,
  host: "0.0.0.0",
  environment: "PROD",
  databasePath: "./bondageclub.sqlite",
  clientPath: "./Bondage-College/BondageClub",
  customScriptsPath: "./custom-scripts",
  maxHttpBufferSize: 2_000_000,
  ipConnectionLimit: 64,
  ipConnectionRateLimit: 30,
  clientMessageRateLimit: 100,
  maxIpAccountPerDay: 12,
  maxIpAccountPerHour: 4,
  logLevel: "standard",
};

export function loadConfig(): { config: ServerConfig; baseDir: string } {
  // Determine root directory: if compiled binary, directory of the binary.
  // If running via 'deno run', check current working directory or its parent.
  let baseDir = Deno.build.standalone
    ? path.dirname(Deno.execPath())
    : Deno.cwd();

  // If cwd is inside server/, move up to workspace root if config.json or Bondage-College is there
  if (!Deno.build.standalone) {
    try {
      const parentDir = path.resolve(baseDir, "..");
      if (
        !Deno.statSync(path.join(baseDir, "config.json")).isFile &&
        Deno.statSync(path.join(parentDir, "config.json")).isFile
      ) {
        baseDir = parentDir;
      }
    } catch {
      try {
        const parentDir = path.resolve(baseDir, "..");
        Deno.statSync(path.join(parentDir, "config.json"));
        baseDir = parentDir;
      } catch {
        // baseDir remains cwd
      }
    }
  }

  const configPath = path.join(baseDir, "config.json");
  let loaded: Partial<ServerConfig> = {};

  try {
    const raw = Deno.readTextFileSync(configPath);
    loaded = JSON.parse(raw);
  } catch (_err) {
    // Write default config.json if not present
    try {
      Deno.writeTextFileSync(
        configPath,
        JSON.stringify(DEFAULT_CONFIG, null, 2) + "\n",
      );
    } catch {
      // Ignore if cannot write
    }
  }

  const config: ServerConfig = {
    ...DEFAULT_CONFIG,
    ...loaded,
  };

  // CLI argument overrides (--port 8080, --verbose, --log-level=verbose)
  for (let i = 0; i < Deno.args.length; i++) {
    const arg = Deno.args[i];
    if (arg === "--port" && i + 1 < Deno.args.length) {
      config.port = Number(Deno.args[++i]);
    } else if (arg.startsWith("--port=")) {
      config.port = Number(arg.split("=")[1]);
    } else if (arg === "--host" && i + 1 < Deno.args.length) {
      config.host = Deno.args[++i];
    } else if (arg.startsWith("--host=")) {
      config.host = arg.split("=")[1];
    } else if (arg === "--verbose" || arg === "-v") {
      config.logLevel = "verbose";
    } else if (arg === "--log-level" && i + 1 < Deno.args.length) {
      const val = Deno.args[++i].toLowerCase();
      config.logLevel = (val === "verbose" || val === "full" || val === "debug") ? "verbose" : "standard";
    } else if (arg.startsWith("--log-level=")) {
      const val = arg.split("=")[1].toLowerCase();
      config.logLevel = (val === "verbose" || val === "full" || val === "debug") ? "verbose" : "standard";
    }
  }

  // Environment variable overrides
  const envPort = Deno.env.get("PORT");
  if (envPort) config.port = Number(envPort);
  const envHost = Deno.env.get("HOST");
  if (envHost) config.host = envHost;
  const envMaxPerDay = Deno.env.get("MAX_IP_ACCOUNT_PER_DAY");
  if (envMaxPerDay) config.maxIpAccountPerDay = parseInt(envMaxPerDay, 10) || config.maxIpAccountPerDay;
  const envMaxPerHour = Deno.env.get("MAX_IP_ACCOUNT_PER_HOUR");
  if (envMaxPerHour) config.maxIpAccountPerHour = parseInt(envMaxPerHour, 10) || config.maxIpAccountPerHour;
  const envLog = Deno.env.get("LOG_LEVEL") || Deno.env.get("VERBOSE");
  if (envLog) {
    const val = envLog.toLowerCase();
    config.logLevel = (val === "verbose" || val === "full" || val === "debug" || val === "1" || val === "true")
      ? "verbose"
      : "standard";
  }

  // Resolve absolute paths
  config.databasePath = path.isAbsolute(config.databasePath)
    ? config.databasePath
    : path.resolve(baseDir, config.databasePath);

  config.clientPath = path.isAbsolute(config.clientPath)
    ? config.clientPath
    : path.resolve(baseDir, config.clientPath);

  config.customScriptsPath = path.isAbsolute(config.customScriptsPath)
    ? config.customScriptsPath
    : path.resolve(baseDir, config.customScriptsPath);

  return { config, baseDir };
}

