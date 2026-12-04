const startTime = performance.now();

import { createServer } from "node:http";
import os from "node:os";
import * as path from "@std/path";
import { Server as SocketIOServer } from "socket.io";
import { loadConfig } from "./config.ts";
import { AccountRepository } from "./db/database.ts";
import { SessionState } from "./state/session.ts";
import { createHttpHandler, getLoadedModCount } from "./http/static.ts";
import { logger } from "./utils/logger.ts";
import { getClientIp } from "./utils/validation.ts";
import type { ServerSocket, Account } from "./types.ts";
import {
  handleAccountCreate,
  handleAccountLogin,
  handlePasswordReset,
  handlePasswordResetProcess,
} from "./handlers/auth.ts";
import {
  handleAccountUpdate,
  handleAccountUpdateEmail,
  handleAccountQuery,
  handleAccountBeep,
  handleAccountOwnership,
  handleAccountLovership,
  handleAccountDifficulty,
} from "./handlers/account.ts";
import {
  handleChatRoomSearch,
  handleChatRoomCreate,
  handleChatRoomJoin,
  handleChatRoomChat,
  handleChatRoomGame,
  handleChatRoomCharacterUpdate,
  handleChatRoomCharacterExpressionUpdate,
  handleChatRoomCharacterMapDataUpdate,
  handleChatRoomCharacterPoseUpdate,
  handleChatRoomCharacterArousalUpdate,
  handleChatRoomCharacterItemUpdate,
  handleChatRoomAdmin,
  handleChatRoomAllowItem,
  chatRoomRemove,
  chatRoomMessage,
  chatRoomSyncCharacter,
} from "./handlers/chatroom.ts";

const { config, baseDir } = loadConfig();
logger.setLevel(config.logLevel);

const repo = new AccountRepository(config.databasePath);
const state = new SessionState();
const httpHandler = createHttpHandler(config);

const httpServer = createServer(httpHandler);

const io = new SocketIOServer(httpServer, {
  maxHttpBufferSize: config.maxHttpBufferSize,
  pingTimeout: 30000,
  pingInterval: 50000,
  upgradeTimeout: 30000,
  serveClient: false,
  httpCompression: true,
  perMessageDeflate: true,
  allowEIO3: false,
  cors: { origin: "*" },
});

function sendServerInfo(targetSocket?: ServerSocket): void {
  const info = {
    Time: Date.now(),
    OnlinePlayers: state.accounts.length,
  };
  if (targetSocket) {
    targetSocket.emit("ServerInfo", info);
  } else {
    io.sockets.volatile.emit("ServerInfo", info);
  }
}

function onRoomLeave(acc: Account): void {
  chatRoomRemove(acc, "ServerDisconnect", [], state, io);
}

function onLogin(socket: ServerSocket): void {
  socket.removeAllListeners("AccountCreate");
  socket.removeAllListeners("AccountLogin");
  socket.removeAllListeners("PasswordReset");
  socket.removeAllListeners("PasswordResetProcess");

  socket.on("AccountUpdate", (data) =>
    handleAccountUpdate(data, socket, state, repo, (r, s, t) => chatRoomSyncCharacter(r, s, t))
  );
  socket.on("AccountUpdateEmail", (data) => handleAccountUpdateEmail(data, socket, state, repo));
  socket.on("AccountQuery", (data) => handleAccountQuery(data, socket, state, repo));
  socket.on("AccountBeep", (data) => handleAccountBeep(data, socket, state));
  socket.on("AccountOwnership", (data) =>
    handleAccountOwnership(
      data,
      socket,
      state,
      repo,
      (r, s, c, t, tg, d) => chatRoomMessage(r, s, c, t, tg, d, io),
      (r, s, t) => chatRoomSyncCharacter(r, s, t)
    )
  );
  socket.on("AccountLovership", (data) =>
    handleAccountLovership(
      data,
      socket,
      state,
      repo,
      (r, s, c, t, tg, d) => chatRoomMessage(r, s, c, t, tg, d, io),
      (r, s, t) => chatRoomSyncCharacter(r, s, t)
    )
  );
  socket.on("AccountDifficulty", (data) => handleAccountDifficulty(data, socket, state, repo));

  socket.on("AccountDisconnect", () => state.removeAccount(socket.id, repo, onRoomLeave));
  socket.on("disconnect", () => state.removeAccount(socket.id, repo, onRoomLeave));

  socket.on("ChatRoomSearch", (data) => handleChatRoomSearch(data, socket, state));
  socket.on("ChatRoomCreate", (data) => handleChatRoomCreate(data, socket, state, io));
  socket.on("ChatRoomJoin", (data) => handleChatRoomJoin(data, socket, state, io));
  socket.on("ChatRoomLeave", () => {
    const acc = state.getAccount(socket.id);
    if (acc) chatRoomRemove(acc, "ServerLeave", [], state, io);
  });
  socket.on("ChatRoomChat", (data) => handleChatRoomChat(data, socket, state, io));
  socket.on("ChatRoomGame", (data) => handleChatRoomGame(data, socket, state, io));
  socket.on("ChatRoomCharacterUpdate", (data) => handleChatRoomCharacterUpdate(data, socket, state, io));
  socket.on("ChatRoomCharacterExpressionUpdate", (data) => handleChatRoomCharacterExpressionUpdate(data, socket, state));
  socket.on("ChatRoomCharacterMapDataUpdate", (data) => handleChatRoomCharacterMapDataUpdate(data, socket, state));
  socket.on("ChatRoomCharacterPoseUpdate", (data) => handleChatRoomCharacterPoseUpdate(data, socket, state));
  socket.on("ChatRoomCharacterArousalUpdate", (data) => handleChatRoomCharacterArousalUpdate(data, socket, state));
  socket.on("ChatRoomCharacterItemUpdate", (data) => handleChatRoomCharacterItemUpdate(data, socket, state));
  socket.on("ChatRoomAdmin", (data) => handleChatRoomAdmin(data, socket, state, io));
  socket.on("ChatRoomAllowItem", (data) => handleChatRoomAllowItem(data, socket, state));
}

io.on("connection", (socket: ServerSocket) => {
  const address = getClientIp(socket);

  // Rate limiting & concurrency checks
  const currentCount = state.activeConnections.get(address) || 0;
  if (currentCount >= config.ipConnectionLimit) {
    logger.warn("Security", `Rejecting connection (IP connection limit reached) from ${address}`);
    socket.emit("ForceDisconnect", "ErrorRateLimited");
    socket.disconnect(true);
    return;
  }

  const timestamps = state.connectionTimestamps.get(address) || [];
  const now = Date.now();
  const recent = timestamps.filter((t) => now - t <= 1000);
  if (recent.length >= config.ipConnectionRateLimit) {
    logger.warn("Security", `Rejecting connection (IP rate limit exceeded) from ${address}`);
    socket.emit("ForceDisconnect", "ErrorRateLimited");
    socket.disconnect(true);
    return;
  }

  recent.push(now);
  state.connectionTimestamps.set(address, recent);
  state.activeConnections.set(address, currentCount + 1);

  socket.once("disconnect", () => {
    const count = state.activeConnections.get(address) || 1;
    if (count <= 1) {
      state.activeConnections.delete(address);
      const ts = state.connectionTimestamps.get(address);
      if (ts) {
        const nowDisconnect = Date.now();
        const activeTs = ts.filter((t) => nowDisconnect - t <= 1000);
        if (activeTs.length === 0) {
          state.connectionTimestamps.delete(address);
        } else {
          state.connectionTimestamps.set(address, activeTs);
        }
      }
    } else {
      state.activeConnections.set(address, count - 1);
    }
  });

  // Client message sliding window rate limiter
  const messageBucket: number[] = [];
  socket.onAny(() => {
    const now = Date.now();
    messageBucket.push(now);
    while (messageBucket.length > 0 && now - messageBucket[0] > 1000) {
      messageBucket.shift();
    }
    if (messageBucket.length > config.clientMessageRateLimit) {
      logger.warn("Security", `Force disconnecting ${socket.id} (Client message rate limit exceeded)`);
      socket.emit("ForceDisconnect", "ErrorRateLimited");
      socket.disconnect(true);
    }
  });

  // Handlers for unauthenticated state
  socket.on("AccountCreate", (data) =>
    handleAccountCreate(data, socket, state, repo, config, onLogin, sendServerInfo)
  );
  socket.on("AccountLogin", (data) =>
    handleAccountLogin(data, socket, state, repo, config, onLogin, sendServerInfo, onRoomLeave)
  );
  socket.on("PasswordReset", (data) => handlePasswordReset(data, socket, state, repo));
  socket.on("PasswordResetProcess", (data) => handlePasswordResetProcess(data, socket, state, repo));

  sendServerInfo(socket);
});

// Periodic background tasks
setInterval(() => {
  const now = Date.now();
  for (const [ip, ts] of state.connectionTimestamps.entries()) {
    const recent = ts.filter((t) => now - t <= 1000);
    if (recent.length === 0) {
      state.connectionTimestamps.delete(ip);
    } else {
      state.connectionTimestamps.set(ip, recent);
    }
  }
  state.accountCreationIP = state.accountCreationIP.filter(
    (entry) => entry.Time >= now - 86_400_000
  );
  sendServerInfo();
}, 60000);
setInterval(() => state.flushDelayedUpdates(repo), 30000);

// OS-specific signal listeners for graceful shutdown
const handleShutdown = () => {
  console.log("\n[Shutdown] Saving state and closing SQLite database...");
  state.flushDelayedUpdates(repo);
  repo.close();
  Deno.exit(0);
};

Deno.addSignalListener("SIGINT", handleShutdown);
if (Deno.build.os === "windows") {
  Deno.addSignalListener("SIGBREAK", handleShutdown);
} else {
  Deno.addSignalListener("SIGTERM", handleShutdown);
}

// Styling & network utilities
const isColor = !Deno.noColor;
const c = {
  bold: (s: string) => (isColor ? `\x1b[1m${s}\x1b[22m` : s),
  dim: (s: string) => (isColor ? `\x1b[2m${s}\x1b[22m` : s),
  green: (s: string) => (isColor ? `\x1b[32m${s}\x1b[39m` : s),
  cyan: (s: string) => (isColor ? `\x1b[36m${s}\x1b[39m` : s),
};

function getNetworkAddress(): string | null {
  try {
    const interfaces = os.networkInterfaces();
    let bestIp: string | null = null;
    let fallbackIp: string | null = null;

    for (const [name, addrs] of Object.entries(interfaces)) {
      for (const net of addrs || []) {
        if (net.family === "IPv4" && !net.internal) {
          const isVirtual = /vmware|virtual|vethernet|wsl/i.test(name) || net.address.startsWith("192.168.56.");
          if (!isVirtual) {
            if (/wi-fi|wlan|wireless|lan/i.test(name) || !bestIp) {
              bestIp = net.address;
            }
          } else if (!fallbackIp) {
            fallbackIp = net.address;
          }
        }
      }
    }
    return bestIp || fallbackIp;
  } catch {
    return null;
  }
}

function formatDisplayPath(fullPath: string, rootDir: string): string {
  let rel = path.relative(rootDir, fullPath);
  rel = rel.replace(/\\/g, "/");
  if (!rel.startsWith(".") && !rel.startsWith("/")) {
    rel = "./" + rel;
  }
  return rel;
}

// Start HTTP & WebSocket server with automatic fallback
function startServer(port: number, isFallback = false) {
  const onError = (err: any) => {
    httpServer.removeListener("error", onError);
    if (!isFallback && (err.code === "EACCES" || err.code === "EADDRINUSE" || err.code === "WSAEACCES")) {
      console.warn(`[Warning] Port ${port} is unavailable (${err.code}). Trying fallback port ${config.fallbackPort}...`);
      startServer(config.fallbackPort, true);
    } else {
      console.error("[Fatal Error] Failed to bind server:", err);
      Deno.exit(1);
    }
  };

  httpServer.once("error", onError);

  try {
    httpServer.listen(port, config.host, () => {
      httpServer.removeListener("error", onError);
      const portStr = port === 80 ? "" : `:${port}`;
      const netIp = getNetworkAddress();
      const nextMember = repo.getNextMemberNumber();
      const modCount = getLoadedModCount(config.customScriptsPath);
      const dbPathStr = formatDisplayPath(config.databasePath, baseDir);
      const assetsPathStr = formatDisplayPath(config.clientPath, baseDir);
      const modsPathStr = formatDisplayPath(config.customScriptsPath, baseDir);
      const duration = Math.round(performance.now() - startTime);

      console.log("");
      console.log(`${c.bold("BC PORTABLE SERVER")}  ${c.green("v1.0.0")}`);
      console.log("");
      console.log(`  ${c.green("➜")}  ${c.bold("Local:")}    ${c.cyan(`http://localhost${portStr}/BondageClub/`)}`);
      if (netIp) {
        console.log(`  ${c.green("➜")}  ${c.bold("Network:")}  ${c.cyan(`http://${netIp}${portStr}/BondageClub/`)}`);
      }
      console.log("");
      console.log(`  ${c.dim("•")} ${c.dim("Database:")}  ${dbPathStr} ${c.dim(`(Next Member #${nextMember})`)}`);
      console.log(`  ${c.dim("•")} ${c.dim("Assets:")}    ${assetsPathStr}`);
      console.log(`  ${c.dim("•")} ${c.dim("Mods:")}      ${modsPathStr} ${c.dim(`(${modCount} loaded)`)}`);
      console.log("");
      console.log(`  ${c.green(`ready in ${duration}ms.`)} ${c.dim("Press Ctrl+C to stop.")}`);
      console.log("");
    });
  } catch (err: any) {
    onError(err);
  }
}

startServer(config.port);
