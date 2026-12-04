import bcrypt from "bcryptjs";
import type { Account, ServerSocket } from "../types.ts";
import type { AccountRepository } from "../db/database.ts";
import type { SessionState } from "../state/session.ts";
import type { ServerConfig } from "../config.ts";
import { logger } from "../utils/logger.ts";
import {
  CommonEmailIsValid,
  ServerAccountNameRegex,
  ServerAccountPasswordRegex,
  ServerCharacterNameRegex,
  AccountValidData,
  AccountPurgeInfo,
  getClientIp,
} from "../utils/validation.ts";

export async function handleAccountCreate(
  data: any,
  socket: ServerSocket,
  state: SessionState,
  repo: AccountRepository,
  config: ServerConfig,
  onLogin: (socket: ServerSocket) => void,
  sendServerInfo: (socket?: ServerSocket) => void
): Promise<void> {
  if (
    !data ||
    typeof data !== "object" ||
    typeof data.Name !== "string" ||
    typeof data.AccountName !== "string" ||
    typeof data.Password !== "string" ||
    typeof data.Email !== "string"
  ) {
    socket.emit("CreationResponse", "Invalid account information");
    return;
  }

  if (
    !data.Name.match(ServerCharacterNameRegex) ||
    !data.AccountName.match(ServerAccountNameRegex) ||
    !data.Password.match(ServerAccountPasswordRegex) ||
    (!CommonEmailIsValid(data.Email) && data.Email !== "") ||
    data.Email.length > 100
  ) {
    socket.emit("CreationResponse", "Invalid account information");
    return;
  }

  if (state.pendingCreations.has(socket)) return;
  state.pendingCreations.add(socket);

  try {
    const currentIp = getClientIp(socket);
    const now = Date.now();
    state.accountCreationIP = state.accountCreationIP.filter(
      (entry) => entry.Time >= now - 86_400_000
    );

    if (currentIp) {
      let dayCount = 0;
      let hourCount = 0;
      for (const entry of state.accountCreationIP) {
        if (entry.Address === currentIp) {
          dayCount++;
          if (entry.Time >= now - 3_600_000) hourCount++;
        }
      }

      if (dayCount >= config.maxIpAccountPerDay || hourCount >= config.maxIpAccountPerHour) {
        socket.emit("CreationResponse", "New accounts per day exceeded");
        return;
      }

      state.accountCreationIP.push({ Address: currentIp, Time: now });
    }

    const accountNameUpper = data.AccountName.toUpperCase();
    const existing = repo.findByAccountName(accountNameUpper);
    if (existing) {
      socket.emit("CreationResponse", "Account already exists");
      return;
    }

    const hash = await bcrypt.hash(data.Password.toUpperCase(), 10);
    if (!socket.connected) return;

    const account = repo.withTransaction(() => {
      if (repo.findByAccountName(accountNameUpper)) {
        return null;
      }

      const memberNumber = repo.getNextMemberNumber();
      const createdAt = Date.now();

      const newAcc: Account = {
        AccountName: accountNameUpper,
        Email: data.Email,
        Password: hash,
        MemberNumber: memberNumber,
        Name: data.Name,
        Money: 100,
        Creation: createdAt,
        LastLogin: createdAt,
        Environment: config.environment,
        Lovership: [],
        ItemPermission: 2,
        FriendList: [],
        WhiteList: [],
        BlackList: [],
        ID: socket.id,
        Socket: socket,
      };

      repo.insertAccount(newAcc);
      return newAcc;
    });

    if (!account) {
      socket.emit("CreationResponse", "Account already exists");
      return;
    }

    logger.info("Auth", `Creating new account: ${account.AccountName} (Member #${account.MemberNumber}) ID: ${socket.id} [${account.Environment}]`);
    AccountValidData(account);
    state.accounts.push(account);

    onLogin(socket);

    socket.emit("CreationResponse", {
      ServerAnswer: "AccountCreated",
      OnlineID: account.ID,
      MemberNumber: account.MemberNumber,
    });

    sendServerInfo(socket);
    AccountPurgeInfo(account);
  } catch (err: any) {
    logger.error("Auth", `Error creating account: ${err?.message ?? err}`);
  } finally {
    state.pendingCreations.delete(socket);
  }
}

export function handleAccountLogin(
  data: any,
  socket: ServerSocket,
  state: SessionState,
  repo: AccountRepository,
  config: ServerConfig,
  onLogin: (socket: ServerSocket) => void,
  sendServerInfo: (socket?: ServerSocket) => void,
  onRoomLeave: (acc: Account) => void
): void {
  if (
    !data ||
    typeof data !== "object" ||
    typeof data.AccountName !== "string" ||
    typeof data.Password !== "string"
  ) {
    socket.emit("LoginResponse", "InvalidNamePassword");
    return;
  }

  if (state.pendingLogins.has(socket)) return;

  const shouldRun = state.loginQueue.length === 0;
  state.loginQueue.push([socket, data.AccountName.toUpperCase(), data.Password]);
  state.pendingLogins.add(socket);

  if (state.loginQueue.length > 16) {
    socket.emit("LoginQueue", state.loginQueue.length);
  }

  if (shouldRun) {
    runLoginQueue(state, repo, config, onLogin, sendServerInfo, onRoomLeave);
  }
}

function runLoginQueue(
  state: SessionState,
  repo: AccountRepository,
  config: ServerConfig,
  onLogin: (socket: ServerSocket) => void,
  sendServerInfo: (socket?: ServerSocket) => void,
  onRoomLeave: (acc: Account) => void
): void {
  if (state.loginQueue.length === 0) return;
  let nx = state.loginQueue[0];

  while (!nx[0].connected) {
    state.pendingLogins.delete(nx[0]);
    state.loginQueue.shift();
    if (state.loginQueue.length === 0) return;
    nx = state.loginQueue[0];
  }

  processLogin(nx[0], nx[1], nx[2], state, repo, config, onLogin, sendServerInfo, onRoomLeave)
    .catch((err: any) => logger.error("Auth", `Login error: ${err?.message ?? err}`))
    .finally(() => {
      state.pendingLogins.delete(nx[0]);
      state.loginQueue.shift();
      if (state.loginQueue.length > 0) {
        setTimeout(() => runLoginQueue(state, repo, config, onLogin, sendServerInfo, onRoomLeave), 50);
      }
    });
}

async function processLogin(
  socket: ServerSocket,
  accountName: string,
  passwordRaw: string,
  state: SessionState,
  repo: AccountRepository,
  config: ServerConfig,
  onLogin: (socket: ServerSocket) => void,
  sendServerInfo: (socket?: ServerSocket) => void,
  onRoomLeave: (acc: Account) => void
): Promise<void> {
  const result = repo.findByAccountName(accountName);

  if (!socket.connected) return;
  if (!result) {
    socket.emit("LoginResponse", "InvalidNamePassword");
    return;
  }

  const match = await bcrypt.compare(passwordRaw.toUpperCase(), result.Password);
  if (!socket.connected) return;
  if (!match) {
    socket.emit("LoginResponse", "InvalidNamePassword");
    return;
  }

  // Disconnect duplicate logged accounts
  for (const acc of state.accounts) {
    if (acc && acc.AccountName === result.AccountName) {
      acc.Socket.emit("ForceDisconnect", "ErrorDuplicatedLogin");
      acc.Socket.disconnect(true);
      state.removeAccount(acc.ID, repo, onRoomLeave);
      break;
    }
  }

  if (result.MemberNumber == null) {
    result.MemberNumber = repo.getNextMemberNumber();
    repo.updateByAccountName(result.AccountName, { MemberNumber: result.MemberNumber });
    logger.info("Auth", `Assigning missing member number: ${result.MemberNumber} for account: ${result.AccountName}`);
  }

  if (!Array.isArray(result.Lovership)) {
    result.Lovership = result.Lovership != null ? [result.Lovership] : [];
  }

  result.LastLogin = Date.now();
  repo.updateByAccountName(result.AccountName, { LastLogin: result.LastLogin });

  result.ID = socket.id;
  result.Environment = config.environment;
  AccountValidData(result);
  state.removeFromChatRoom(result.MemberNumber);
  state.accounts.push(result);

  onLogin(socket);

  const clientPayload = { ...result };
  delete clientPayload.Password;
  delete clientPayload.Email;

  socket.compress(false).emit("LoginResponse", clientPayload);
  result.Socket = socket;
  sendServerInfo(socket);
  AccountPurgeInfo(result);

  logger.verbose("Auth", `Login account: ${result.AccountName} (Member #${result.MemberNumber}) ID: ${socket.id} [${result.Environment}]`);
}

export function handlePasswordReset(
  data: any,
  socket: ServerSocket,
  state: SessionState,
  repo: AccountRepository
): void {
  if (typeof data !== "string" || !data || !CommonEmailIsValid(data)) {
    return;
  }

  if (state.nextPasswordReset > Date.now()) {
    socket.emit("PasswordResetResponse", "RetryLater");
    return;
  }
  state.nextPasswordReset = Date.now() + 5000;

  const results = repo.findByEmail(data);
  if (!results || results.length === 0) {
    socket.emit("PasswordResetResponse", "NoAccountOnEmail");
    return;
  }

  logger.info("Auth", `Password reset requested for email: ${data}`);
  for (const acc of results) {
    const bytes = new Uint8Array(6);
    crypto.getRandomValues(bytes);
    let randomVal = 0;
    for (const b of bytes) {
      randomVal = randomVal * 256 + b;
    }
    const resetNumber = (randomVal % 1_000_000_000_000).toString();
    const existingIdx = state.passwordResetProgress.findIndex(
      (p) => p.AccountName.trim() === acc.AccountName.trim()
    );
    if (existingIdx >= 0) {
      state.passwordResetProgress[existingIdx].ResetNumber = resetNumber;
    } else {
      state.passwordResetProgress.push({ AccountName: acc.AccountName, ResetNumber: resetNumber });
    }
    logger.info("Auth", `Reset code for account ${acc.AccountName}: ${resetNumber}`);
  }

  socket.emit("PasswordResetResponse", "EmailSent");
}

export async function handlePasswordResetProcess(
  data: any,
  socket: ServerSocket,
  state: SessionState,
  repo: AccountRepository
): Promise<void> {
  if (
    !data ||
    typeof data !== "object" ||
    typeof data.AccountName !== "string" ||
    typeof data.ResetNumber !== "string" ||
    typeof data.NewPassword !== "string" ||
    !ServerAccountNameRegex.test(data.AccountName) ||
    !ServerAccountPasswordRegex.test(data.NewPassword)
  ) {
    socket.emit("PasswordResetResponse", "InvalidPasswordResetInfo");
    return;
  }

  const accountName = data.AccountName.toUpperCase();
  const resetIdx = state.passwordResetProgress.findIndex(
    (p) => p.AccountName === accountName && p.ResetNumber === data.ResetNumber
  );

  if (resetIdx === -1) {
    socket.emit("PasswordResetResponse", "InvalidPasswordResetInfo");
    return;
  }

  state.passwordResetProgress.splice(resetIdx, 1);

  try {
    const hash = await bcrypt.hash(data.NewPassword.toUpperCase(), 10);
    repo.updateByAccountName(accountName, { Password: hash });

    logger.info("Auth", `Updating password for account: ${accountName}`);
    if (socket.connected) {
      socket.emit("PasswordResetResponse", "PasswordResetSuccessful");
    }
  } catch (err: any) {
    logger.error("Auth", `Password reset error for ${accountName}: ${err?.message ?? err}`);
  }
}

