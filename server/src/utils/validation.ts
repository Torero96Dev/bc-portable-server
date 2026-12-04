// Validation utilities and permissions ported from app.js

export const ServerAccountEmailRegex = /^[a-zA-Z0-9@.!#$%&'*+/=?^_`{|}~-]{5,100}$/;
export const ServerAccountNameRegex = /^[a-zA-Z0-9]{1,20}$/;
export const ServerAccountPasswordRegex = /^[a-zA-Z0-9]{1,20}$/;
export const ServerAccountResetNumberRegex = /^[0-9]{1,20}$/;
export const ServerCharacterNameRegex = /^[a-zA-Z ]{1,20}$/;
export const ServerCharacterNicknameRegex = /^[\p{L}\p{Nd}\p{Z}'\-]{1,20}$/u;
export const ServerChatRoomNameRegex = /^[\x20-\x7E]{1,20}$/;
export const ServerChatMessageMaxLength = 2000;
export const ServerChatRoomDescriptionMaxLength = 300;

export const PROTECTED_ACCOUNT_KEYS = new Set([
  "Name",
  "AccountName",
  "Password",
  "Email",
  "Creation",
  "LastLogin",
  "Pose",
  "ActivePose",
  "ChatRoom",
  "ID",
  "Socket",
  "Inventory",
  "_id",
  "MemberNumber",
  "Environment",
  "Ownership",
  "Lovership",
  "Difficulty",
  "AssetFamily",
  "DelayedAppearanceUpdate",
  "DelayedSkillUpdate",
  "DelayedGameUpdate",
]);

export const DANGEROUS_KEYS = new Set(["__proto__", "constructor", "prototype"]);

export function getClientIp(socket: any): string {
  const forwarded = socket?.handshake?.headers?.["x-forwarded-for"];
  if (typeof forwarded === "string" && forwarded.trim() !== "") {
    const hops = forwarded.split(",");
    const lastHop = hops[hops.length - 1].trim();
    if (lastHop !== "") return lastHop;
  }
  return socket?.conn?.remoteAddress || socket?.handshake?.address || "127.0.0.1";
}

export function CommonIsObject(value: unknown): value is Record<string, any> {
  return !!value && typeof value === "object" && !Array.isArray(value);
}

export function CommonEmailIsValid(email: string): boolean {
  if (!email || typeof email !== "string") return false;
  if (!ServerAccountEmailRegex.test(email)) return false;
  const parts = email.split("@");
  if (parts.length !== 2) return false;
  if (parts[1].indexOf(".") === -1) return false;
  return true;
}

export function CommonParseInt(thing: unknown, defaultValue = 0, base = 10): number {
  if (typeof thing !== "string" && typeof thing !== "number") return defaultValue;
  if (typeof thing === "number") {
    return Number.isInteger(thing) ? thing : defaultValue;
  }
  const int = parseInt(thing, base);
  return Number.isInteger(int) ? int : defaultValue;
}

export function SanitizeNames(obj: any): void {
  if (obj === null || typeof obj !== "object") return;
  for (const [k, v] of Object.entries(obj)) {
    if (k.startsWith("$")) {
      delete obj[k];
    } else {
      SanitizeNames(v);
    }
  }
}

export function ChatRoomRoleListIsRestrictive(roles?: string[]): boolean {
  if (!roles || !Array.isArray(roles)) return false;
  return !roles.includes("All");
}

export function ChatRoomAccountHasAnyRole(acc: any, room: any, roles?: string[]): boolean {
  if (acc == null || roles == null || !Array.isArray(roles)) return false;
  if (roles.includes("All")) return true;
  if (roles.includes("Admin") && Array.isArray(room.Admin) && room.Admin.includes(acc.MemberNumber)) return true;
  if (roles.includes("Whitelist") && Array.isArray(room.Whitelist) && room.Whitelist.includes(acc.MemberNumber)) return true;
  return false;
}

export function ChatRoomDominantValue(account: any): number {
  if (account?.Reputation && Array.isArray(account.Reputation)) {
    for (const rep of account.Reputation) {
      if (rep?.Type === "Dominant" && typeof rep.Value === "number") {
        return CommonParseInt(rep.Value, 0);
      }
    }
  }
  return 0;
}

export function AccountShouldSendBlackList(acc: any): boolean {
  return acc?.ItemPermission === 1 || acc?.ItemPermission === 2;
}

export function ChatRoomGetAllowItem(source: any, target: any): boolean {
  if (!source || !target) return false;
  AccountValidData(source);
  AccountValidData(target);

  if (
    target.ItemPermission <= 0 ||
    source.MemberNumber === target.MemberNumber ||
    (target.Ownership?.MemberNumber != null && target.Ownership.MemberNumber === source.MemberNumber)
  ) {
    return true;
  }

  if (target.ItemPermission === 1 && target.BlackList.indexOf(source.MemberNumber) < 0) {
    return true;
  }

  const loversNumbers: number[] = [];
  if (Array.isArray(target.Lovership)) {
    for (const lover of target.Lovership) {
      if (lover?.MemberNumber != null) loversNumbers.push(lover.MemberNumber);
    }
  }

  if (
    target.ItemPermission === 2 &&
    target.BlackList.indexOf(source.MemberNumber) < 0 &&
    (ChatRoomDominantValue(source) + 25 >= ChatRoomDominantValue(target) ||
      target.WhiteList.indexOf(source.MemberNumber) >= 0 ||
      loversNumbers.indexOf(source.MemberNumber) >= 0)
  ) {
    return true;
  }

  if (
    target.ItemPermission === 3 &&
    (target.WhiteList.indexOf(source.MemberNumber) >= 0 || loversNumbers.indexOf(source.MemberNumber) >= 0)
  ) {
    return true;
  }

  if (target.ItemPermission === 4 && loversNumbers.indexOf(source.MemberNumber) >= 0) {
    return true;
  }

  return false;
}

export function AccountValidData(account: any): void {
  if (account != null) {
    if (account.ItemPermission == null || typeof account.ItemPermission !== "number") account.ItemPermission = 2;
    if (account.WhiteList == null || !Array.isArray(account.WhiteList)) account.WhiteList = [];
    if (account.BlackList == null || !Array.isArray(account.BlackList)) account.BlackList = [];
    if (account.FriendList == null || !Array.isArray(account.FriendList)) account.FriendList = [];
  }
}

export function AccountPurgeInfo(a: any): void {
  if (!a) return;
  delete a.Log;
  delete a.Skill;
  delete a.Wardrobe;
  delete a.WardrobeCharacterNames;
  delete a.ChatSettings;
  delete a.VisualSettings;
  delete a.AudioSettings;
  delete a.GameplaySettings;
  delete a.Email;
  delete a.Password;
  delete a.LastLogin;
  delete a.GhostList;
  delete a.HiddenItems;
}

