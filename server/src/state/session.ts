import type { Account, Chatroom, ServerSocket } from "../types.ts";
import type { AccountRepository } from "../db/database.ts";
import { logger } from "../utils/logger.ts";

export const OwnershipDelay = 604800000; // 7 days
export const LovershipDelay = 604800000;
export const DifficultyDelay = 604800000;

export const ChatRoomMessageType = [
  "Chat",
  "Action",
  "Activity",
  "Emote",
  "Whisper",
  "Hidden",
  "Status",
];

export class SessionState {
  public accounts: Account[] = [];
  public chatRooms: Chatroom[] = [];

  // Active connections and rate limiting
  public activeConnections = new Map<string, number>();
  public connectionTimestamps = new Map<string, number[]>();

  // Login & creation guards
  public loginQueue: [ServerSocket, string, string][] = [];
  public pendingLogins = new WeakSet<ServerSocket>();
  public pendingCreations = new WeakSet<ServerSocket>();

  // Password reset tracking
  public passwordResetProgress: { AccountName: string; ResetNumber: string }[] = [];
  public nextPasswordReset = 0;

  // Account creation IP rate limits (per hour/day)
  public accountCreationIP: { Address: string; Time: number }[] = [];

  public getAccount(id: string): Account | null {
    for (const acc of this.accounts) {
      if (acc.ID === id) return acc;
    }
    return null;
  }

  public getAccountByMemberNumber(memberNumber: number): Account | null {
    for (const acc of this.accounts) {
      if (acc.MemberNumber === memberNumber) return acc;
    }
    return null;
  }

  public removeFromChatRoom(memberNumber: number): void {
    if (!memberNumber || this.chatRooms.length === 0) return;

    for (let c = this.chatRooms.length - 1; c >= 0; c--) {
      const room = this.chatRooms[c];
      if (room && Array.isArray(room.Account)) {
        for (let a = room.Account.length - 1; a >= 0; a--) {
          if (room.Account[a]?.MemberNumber === memberNumber) {
            room.Account.splice(a, 1);
          }
        }
        if (room.Account.length === 0) {
          this.chatRooms.splice(c, 1);
        }
      }
    }
  }

  public flushDelayedUpdates(repo: AccountRepository): void {
    if (this.accounts.length > 0) {
      logger.verbose("Database", "Scanning for account delayed updates");
    }
    for (const acc of this.accounts) {
      if (!acc) continue;
      this.flushDelayedUpdateOne(acc, repo);
    }
  }

  public flushDelayedUpdateOne(acc: Account, repo: AccountRepository): void {
    if (
      acc.DelayedAppearanceUpdate == null &&
      acc.DelayedSkillUpdate == null &&
      acc.DelayedGameUpdate == null
    ) {
      return;
    }

    const updateObj: Record<string, any> = {};
    if (acc.DelayedAppearanceUpdate != null) updateObj.Appearance = acc.DelayedAppearanceUpdate;
    if (acc.DelayedSkillUpdate != null) updateObj.Skill = acc.DelayedSkillUpdate;
    if (acc.DelayedGameUpdate != null) updateObj.Game = acc.DelayedGameUpdate;

    logger.verbose("Database", `Updating Appearance, Skill or Game in database for account: ${acc.AccountName}`);
    try {
      repo.updateByAccountName(acc.AccountName, updateObj);
      delete acc.DelayedAppearanceUpdate;
      delete acc.DelayedSkillUpdate;
      delete acc.DelayedGameUpdate;
    } catch (err: any) {
      logger.error("Database", `Error while updating account ${acc.AccountName}: ${err?.message ?? err}`);
    }
  }

  public removeAccount(id: string, repo: AccountRepository, onRoomLeave?: (acc: Account) => void): void {
    if (!id) return;

    for (let i = 0; i < this.accounts.length; i++) {
      const acc = this.accounts[i];
      if (acc.ID === id) {
        logger.verbose("Auth", `Disconnecting account: ${acc.AccountName} ID: ${id}`);
        if (onRoomLeave) onRoomLeave(acc);
        this.accounts.splice(i, 1);
        this.flushDelayedUpdateOne(acc, repo);
        break;
      }
    }
  }
}

