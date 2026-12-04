import type { Account, ServerSocket } from "../types.ts";
import type { AccountRepository } from "../db/database.ts";
import type { SessionState } from "../state/session.ts";
import { OwnershipDelay, LovershipDelay, DifficultyDelay } from "../state/session.ts";
import { logger } from "../utils/logger.ts";
import {
  CommonIsObject,
  CommonEmailIsValid,
  ServerCharacterNicknameRegex,
  SanitizeNames,
  ChatRoomRoleListIsRestrictive,
  PROTECTED_ACCOUNT_KEYS,
  DANGEROUS_KEYS,
} from "../utils/validation.ts";

export function handleAccountUpdate(
  data: any,
  socket: ServerSocket,
  state: SessionState,
  repo: AccountRepository,
  syncChar: (room: any, src: number, target: number) => void
): void {
  if (!CommonIsObject(data)) return;

  const acc = state.getAccount(socket.id);
  if (!acc) return;

  // Protect internal/server-only properties and guard against prototype pollution
  for (const key of Object.keys(data)) {
    if (PROTECTED_ACCOUNT_KEYS.has(key) || DANGEROUS_KEYS.has(key)) {
      delete data[key];
    } else if (key.includes(".")) {
      const parts = key.split(".");
      if (PROTECTED_ACCOUNT_KEYS.has(parts[0]) || parts.some((p) => !p || DANGEROUS_KEYS.has(p))) {
        delete data[key];
      }
    }
  }

  SanitizeNames(data);

  if (data.InventoryData != null) acc.InventoryData = data.InventoryData;
  if (data.ItemPermission != null) acc.ItemPermission = data.ItemPermission;
  if (data.ArousalSettings != null) acc.ArousalSettings = data.ArousalSettings;
  if (data.OnlineSharedSettings != null) acc.OnlineSharedSettings = data.OnlineSharedSettings;
  if (data.Game != null) acc.Game = data.Game;
  if (data.MapData != null) acc.MapData = data.MapData;
  if (data.LabelColor != null) acc.LabelColor = data.LabelColor;
  if (data.Appearance != null) acc.Appearance = data.Appearance;
  if (data.Reputation != null) acc.Reputation = data.Reputation;
  if (data.Description != null) acc.Description = data.Description;
  if (data.BlockItems != null) acc.BlockItems = data.BlockItems;
  if (data.LimitedItems != null) acc.LimitedItems = data.LimitedItems;
  if (data.FavoriteItems != null) acc.FavoriteItems = data.FavoriteItems;
  if (Array.isArray(data.WhiteList)) acc.WhiteList = data.WhiteList;
  if (Array.isArray(data.BlackList)) acc.BlackList = data.BlackList;
  if (Array.isArray(data.FriendList)) acc.FriendList = data.FriendList;

  // Lover NPC handling
  if (
    typeof data.Lover === "string" &&
    data.Lover.startsWith("NPC-") &&
    Array.isArray(acc.Lovership) &&
    acc.Lovership.length < 5
  ) {
    const isLoverPresent = acc.Lovership.some((l) => l.Name === data.Lover);
    if (!isLoverPresent) {
      acc.Lovership.push({ Name: data.Lover });
      data.Lovership = acc.Lovership;
      for (let l = 0; l < data.Lovership.length; l++) {
        delete data.Lovership[l].BeginEngagementOfferedByMemberNumber;
        delete data.Lovership[l].BeginWeddingOfferedByMemberNumber;
        if (data.Lovership[l].BeginDatingOfferedByMemberNumber) {
          data.Lovership.splice(l, 1);
          l -= 1;
        }
      }
      socket.emit("AccountLovership", { Lovership: data.Lovership });
    }
    delete data.Lover;
  }

  if (data.Title != null) acc.Title = data.Title;
  if (data.Nickname === null) {
    acc.Nickname = null;
  } else if (typeof data.Nickname === "string" && data.Nickname.match(ServerCharacterNicknameRegex)) {
    acc.Nickname = data.Nickname;
  } else {
    delete data.Nickname;
  }
  if (data.Crafting != null) acc.Crafting = data.Crafting;

  // Check sync to other players in room
  const syncKeys = [
    "MapData", "Title", "Nickname", "Crafting", "Reputation", "Description",
    "LabelColor", "ItemPermission", "InventoryData", "BlockItems", "LimitedItems",
    "FavoriteItems", "OnlineSharedSettings", "WhiteList", "BlackList"
  ];
  const shouldSync = syncKeys.some((k) => k in data);
  if (acc.ChatRoom && shouldSync) {
    syncChar(acc.ChatRoom, acc.MemberNumber, acc.MemberNumber);
  }

  // Handle single-key delayed update buffers
  const keys = Object.keys(data);
  if (keys.length === 1 && data.Appearance != null) {
    acc.DelayedAppearanceUpdate = data.Appearance;
    logger.verbose("Update", `Keeping Appearance in memory for account: ${acc.AccountName}`);
    return;
  }
  if (keys.length === 1 && data.Skill != null) {
    acc.DelayedSkillUpdate = data.Skill;
    logger.verbose("Update", `Keeping Skill in memory for account: ${acc.AccountName}`);
    return;
  }
  if (keys.length === 1 && data.Game != null) {
    acc.DelayedGameUpdate = data.Game;
    logger.verbose("Update", `Keeping Game in memory for account: ${acc.AccountName}`);
    return;
  }

  if (keys.length > 1) {
    if (data.Appearance != null) delete acc.DelayedAppearanceUpdate;
    if (data.Skill != null) delete acc.DelayedSkillUpdate;
    if (data.Game != null) delete acc.DelayedGameUpdate;
  }

  // Do not persist MapData in database
  delete data.MapData;

  if (Object.keys(data).length > 0) {
    try {
      repo.updateByAccountName(acc.AccountName, data);
    } catch (err: any) {
      logger.error("Database", `Error while updating account ${acc.AccountName}: ${err?.message ?? err}`);
    }
  }
}

export function handleAccountUpdateEmail(
  data: any,
  socket: ServerSocket,
  state: SessionState,
  repo: AccountRepository
): void {
  if (
    !data ||
    typeof data !== "object" ||
    Array.isArray(data) ||
    typeof data.EmailOld !== "string" ||
    typeof data.EmailNew !== "string"
  ) {
    socket.emit("AccountQueryResult", { Query: "EmailUpdate", Result: false });
    return;
  }

  const acc = state.getAccount(socket.id);
  if (!acc) {
    socket.emit("AccountQueryResult", { Query: "EmailUpdate", Result: false });
    return;
  }

  if (data.EmailNew !== "" && !CommonEmailIsValid(data.EmailNew)) {
    socket.emit("AccountQueryResult", { Query: "EmailUpdate", Result: false });
    return;
  }

  const dbAcc = repo.findByAccountName(acc.AccountName);
  if (!dbAcc) {
    socket.emit("AccountQueryResult", { Query: "EmailUpdate", Result: false });
    return;
  }

  if (dbAcc.Email && data.EmailOld.trim().toLowerCase() !== dbAcc.Email.trim().toLowerCase()) {
    socket.emit("AccountQueryResult", { Query: "EmailUpdate", Result: false });
    return;
  }

  repo.updateByAccountName(acc.AccountName, { Email: data.EmailNew });
  logger.info("Account", `Account ${acc.AccountName} updated email from ${data.EmailOld || "(none)"} to ${data.EmailNew}`);
  socket.emit("AccountQueryResult", { Query: "EmailUpdate", Result: true });
}

export function handleAccountQuery(
  data: any,
  socket: ServerSocket,
  state: SessionState,
  repo: AccountRepository
): void {
  if (!CommonIsObject(data) || typeof data.Query !== "string") return;

  const acc = state.getAccount(socket.id);
  if (!acc) return;

  if (data.Query === "OnlineFriends" && Array.isArray(acc.FriendList)) {
    const friends: any[] = [];
    const index: number[] = [];

    for (const other of state.accounts) {
      if (other.Environment !== acc.Environment) continue;

      const loverNumbers: number[] = [];
      if (Array.isArray(other.Lovership)) {
        for (const l of other.Lovership) {
          if (l?.MemberNumber != null) loverNumbers.push(l.MemberNumber);
        }
      }

      const isOwned = other.Ownership?.MemberNumber != null && other.Ownership.MemberNumber === acc.MemberNumber;
      const isLover = loverNumbers.includes(acc.MemberNumber);

      if (isOwned || isLover) {
        friends.push(buildFriendInfo(isOwned ? "Submissive" : "Lover", other));
        index.push(other.MemberNumber);
      }
    }

    for (const friendNum of acc.FriendList) {
      if (typeof friendNum === "number" && !index.includes(friendNum)) {
        for (const other of state.accounts) {
          if (
            other.MemberNumber === friendNum &&
            other.Environment === acc.Environment &&
            Array.isArray(other.FriendList) &&
            other.FriendList.includes(acc.MemberNumber)
          ) {
            friends.push(buildFriendInfo("Friend", other));
            break;
          }
        }
      }
    }

    socket.emit("AccountQueryResult", { Query: data.Query, Result: friends });
  }

  if (data.Query === "EmailStatus") {
    const dbAcc = repo.findByAccountName(acc.AccountName);
    const hasEmail = !!(dbAcc && dbAcc.Email && dbAcc.Email !== "");
    socket.emit("AccountQueryResult", { Query: data.Query, Result: hasEmail });
  }
}

function buildFriendInfo(type: "Submissive" | "Lover" | "Friend", account: Account): any {
  const friendInfo: any = {
    Type: type,
    MemberNumber: account.MemberNumber,
    MemberName: account.Name,
    MemberNickname: account.Nickname,
  };

  if (account.ChatRoom) {
    if (ChatRoomRoleListIsRestrictive(account.ChatRoom.Visibility)) {
      friendInfo.Private = true;
      if (type === "Friend") return friendInfo;
    }
    friendInfo.ChatRoomSpace = account.ChatRoom.Space;
    friendInfo.ChatRoomName = account.ChatRoom.Name;
    friendInfo.ChatRoomMemberCount = account.ChatRoom.Account.length;
    friendInfo.ChatRoomLimit = account.ChatRoom.Limit;
  }

  return friendInfo;
}

export function handleAccountBeep(data: any, socket: ServerSocket, state: SessionState): void {
  if (!CommonIsObject(data) || typeof data.MemberNumber !== "number") return;

  const acc = state.getAccount(socket.id);
  if (!acc) return;

  for (const other of state.accounts) {
    if (other.MemberNumber === data.MemberNumber && other.Environment === acc.Environment) {
      const isFriend = Array.isArray(other.FriendList) && other.FriendList.includes(acc.MemberNumber);
      const isOwner = other.Ownership?.MemberNumber === acc.MemberNumber;
      const isLeash = data.BeepType === "Leash";

      if (isFriend || isOwner || isLeash) {
        other.Socket.emit("AccountBeep", {
          MemberNumber: acc.MemberNumber,
          MemberName: acc.Name,
          ChatRoomSpace: !acc.ChatRoom || data.IsSecret ? null : acc.ChatRoom.Space,
          ChatRoomName: !acc.ChatRoom || data.IsSecret ? null : acc.ChatRoom.Name,
          Private: !acc.ChatRoom || data.IsSecret ? null : ChatRoomRoleListIsRestrictive(acc.ChatRoom.Visibility),
          BeepType: data.BeepType || null,
          Message: data.Message,
        });
        break;
      }
    }
  }
}

export function handleAccountOwnership(
  data: any,
  socket: ServerSocket,
  state: SessionState,
  repo: AccountRepository,
  chatRoomMessage: (room: any, sender: number, content: string, type: string, target?: number | null, dict?: any[]) => void,
  syncChar: (room: any, src: number, target: number) => void
): void {
  if (!CommonIsObject(data) || typeof data.MemberNumber !== "number") return;

  const acc = state.getAccount(socket.id);
  if (!acc) return;

  const now = Date.now();

  // Submissive breaking ownership trial or collared stage after delay
  if (
    acc.Ownership?.Stage != null &&
    acc.Ownership.Start != null &&
    (acc.Ownership.Stage === 0 || acc.Ownership.Start + OwnershipDelay <= now) &&
    data.Action === "Break"
  ) {
    if (
      !acc.Difficulty ||
      acc.Difficulty.Level == null ||
      acc.Difficulty.Level <= 2 ||
      acc.Ownership.Stage === 0
    ) {
      acc.Owner = "";
      acc.Ownership = null;
      repo.updateByAccountName(acc.AccountName, { Ownership: null, Owner: "" });
      socket.emit("AccountOwnership", { ClearOwnership: true });
      return;
    }
  }

  if (!acc.ChatRoom) return;
  const targetAcc = acc.ChatRoom.Account.find((a) => a.MemberNumber === data.MemberNumber);

  // Dominant releasing submissive not in room
  if (!targetAcc && data.Action === "Release" && acc.MemberNumber && data.MemberNumber) {
    const targetDb = repo.findByMemberNumber(data.MemberNumber);
    if (
      targetDb &&
      targetDb.Ownership?.MemberNumber === acc.MemberNumber
    ) {
      repo.updateByMemberNumber(data.MemberNumber, { Owner: "", Ownership: null });
      chatRoomMessage(acc.ChatRoom, acc.MemberNumber, "ReleaseSuccess", "ServerMessage", acc.MemberNumber);

      const liveTarget = state.getAccountByMemberNumber(data.MemberNumber);
      if (liveTarget) {
        liveTarget.Owner = "";
        liveTarget.Ownership = null;
        liveTarget.Socket.emit("AccountOwnership", { ClearOwnership: true });
        if (liveTarget.ChatRoom) {
          syncChar(liveTarget.ChatRoom, liveTarget.MemberNumber, liveTarget.MemberNumber);
          chatRoomMessage(liveTarget.ChatRoom, liveTarget.MemberNumber, "ReleaseByOwner", "ServerMessage", liveTarget.MemberNumber);
        }
      }
    } else {
      chatRoomMessage(acc.ChatRoom, acc.MemberNumber, "ReleaseFail", "ServerMessage", acc.MemberNumber);
    }
    return;
  }

  if (!targetAcc) return;

  // Dominant setting notes
  if (
    data.Action === "UpdateNotes" &&
    targetAcc.Ownership?.Stage === 1 &&
    targetAcc.Ownership.MemberNumber === acc.MemberNumber
  ) {
    targetAcc.Ownership.Notes = typeof data.Notes === "string" && data.Notes.length > 0
      ? data.Notes.slice(0, 4000)
      : undefined;

    const payload = { Ownership: targetAcc.Ownership, Owner: targetAcc.Owner };
    repo.updateByAccountName(targetAcc.AccountName, payload);
    targetAcc.Socket.emit("AccountOwnership", payload);
    syncChar(targetAcc.ChatRoom, targetAcc.MemberNumber, targetAcc.MemberNumber);
    return;
  }

  // Dominant releasing submissive in room
  if (data.Action === "Release" && targetAcc.Ownership?.MemberNumber === acc.MemberNumber) {
    const isTrial = typeof targetAcc.Ownership.Stage !== "number" || targetAcc.Ownership.Stage === 0;
    targetAcc.Owner = "";
    targetAcc.Ownership = null;
    repo.updateByAccountName(targetAcc.AccountName, { Ownership: null, Owner: "" });
    targetAcc.Socket.emit("AccountOwnership", { ClearOwnership: true });

    chatRoomMessage(acc.ChatRoom, acc.MemberNumber, isTrial ? "EndOwnershipTrial" : "EndOwnership", "ServerMessage", null, [
      { Tag: "SourceCharacter", Text: acc.Name, MemberNumber: acc.MemberNumber },
      { Tag: "TargetCharacter", Text: targetAcc.Name, MemberNumber: targetAcc.MemberNumber },
    ]);
    syncChar(acc.ChatRoom, targetAcc.MemberNumber, targetAcc.MemberNumber);
    return;
  }

  // Dominant proposes
  if (!acc.Ownership?.MemberNumber || acc.Ownership.MemberNumber !== data.MemberNumber) {
    if (!targetAcc.BlackList.includes(acc.MemberNumber) && (!targetAcc.Owner || targetAcc.Owner === "")) {
      if (!targetAcc.Ownership?.MemberNumber) {
        if (acc.MemberNumber === data.MemberNumber) return;
        if (data.Action === "Propose") {
          targetAcc.Owner = "";
          targetAcc.Ownership = { StartTrialOfferedByMemberNumber: acc.MemberNumber };
          chatRoomMessage(acc.ChatRoom, acc.MemberNumber, "OfferStartTrial", "ServerMessage", targetAcc.MemberNumber, [
            { Tag: "SourceCharacter", Text: acc.Name, MemberNumber: acc.MemberNumber }
          ]);
        } else {
          socket.emit("AccountOwnership", { MemberNumber: data.MemberNumber, Result: "CanOfferStartTrial" });
        }
      }

      if (
        targetAcc.Ownership?.MemberNumber === acc.MemberNumber &&
        !targetAcc.Ownership.EndTrialOfferedByMemberNumber &&
        targetAcc.Ownership.Stage === 0 &&
        targetAcc.Ownership.Start != null &&
        targetAcc.Ownership.Start + OwnershipDelay <= now
      ) {
        if (data.Action === "Propose") {
          targetAcc.Ownership.EndTrialOfferedByMemberNumber = acc.MemberNumber;
          chatRoomMessage(acc.ChatRoom, acc.MemberNumber, "OfferEndTrial", "ServerMessage", null, [
            { Tag: "SourceCharacter", Text: acc.Name, MemberNumber: acc.MemberNumber }
          ]);
        } else {
          socket.emit("AccountOwnership", { MemberNumber: data.MemberNumber, Result: "CanOfferEndTrial" });
        }
      }
    }
  }

  // Submissive accepts
  if (acc.Ownership != null && (!acc.Ownership.MemberNumber || acc.Ownership.MemberNumber === data.MemberNumber)) {
    if (!targetAcc.BlackList.includes(acc.MemberNumber)) {
      if (acc.Ownership.StartTrialOfferedByMemberNumber === data.MemberNumber) {
        if (data.Action === "Accept") {
          acc.Owner = "";
          acc.Ownership = { MemberNumber: data.MemberNumber, Name: targetAcc.Name, Start: now, Stage: 0 };
          const payload = { Ownership: acc.Ownership, Owner: acc.Owner };
          repo.updateByAccountName(acc.AccountName, payload);
          socket.emit("AccountOwnership", payload);
          chatRoomMessage(acc.ChatRoom, acc.MemberNumber, "StartTrial", "ServerMessage", null, [
            { Tag: "SourceCharacter", Text: acc.Name, MemberNumber: acc.MemberNumber }
          ]);
          syncChar(acc.ChatRoom, acc.MemberNumber, acc.MemberNumber);
        } else {
          socket.emit("AccountOwnership", { MemberNumber: data.MemberNumber, Result: "CanStartTrial" });
        }
      }

      if (
        acc.Ownership.Stage === 0 &&
        acc.Ownership.EndTrialOfferedByMemberNumber === data.MemberNumber
      ) {
        if (data.Action === "Accept") {
          acc.Owner = targetAcc.Name;
          acc.Ownership = { MemberNumber: data.MemberNumber, Name: targetAcc.Name, Start: now, Stage: 1 };
          const payload = { Ownership: acc.Ownership, Owner: acc.Owner };
          repo.updateByAccountName(acc.AccountName, payload);
          socket.emit("AccountOwnership", payload);
          chatRoomMessage(acc.ChatRoom, acc.MemberNumber, "EndTrial", "ServerMessage", null, [
            { Tag: "SourceCharacter", Text: acc.Name, MemberNumber: acc.MemberNumber }
          ]);
          syncChar(acc.ChatRoom, acc.MemberNumber, acc.MemberNumber);
        } else {
          socket.emit("AccountOwnership", { MemberNumber: data.MemberNumber, Result: "CanEndTrial" });
        }
      }
    }
  }
}

export function handleAccountLovership(
  data: any,
  socket: ServerSocket,
  state: SessionState,
  repo: AccountRepository,
  chatRoomMessage: (room: any, sender: number, content: string, type: string, target?: number | null, dict?: any[]) => void,
  syncChar: (room: any, src: number, target: number) => void
): void {
  if (!CommonIsObject(data) || typeof data.MemberNumber !== "number") return;

  const acc = state.getAccount(socket.id);
  if (!acc) return;

  const now = Date.now();

  const updateLovershipDb = (lovers: any[], memberNumber: number, emitSocket?: ServerSocket) => {
    const cleanLovers = lovers.map((l) => {
      const copy = { ...l };
      delete copy.BeginEngagementOfferedByMemberNumber;
      delete copy.BeginWeddingOfferedByMemberNumber;
      return copy;
    }).filter((l) => !l.BeginDatingOfferedByMemberNumber);

    repo.updateByMemberNumber(memberNumber, { Lovership: cleanLovers });
    if (emitSocket) emitSocket.emit("AccountLovership", { Lovership: cleanLovers });
  };

  // Break relationship
  if (data.Action === "Break") {
    const accLoversNumbers = acc.Lovership.map((l) => l.MemberNumber ?? -1);
    const al = accLoversNumbers.indexOf(data.MemberNumber);

    if (
      al >= 0 &&
      acc.Lovership[al].Stage != null &&
      acc.Lovership[al].Start != null &&
      (acc.Lovership[al].Stage !== 2 || acc.Lovership[al].Start! + LovershipDelay <= now)
    ) {
      const targetDb = repo.findByMemberNumber(data.MemberNumber);
      if (targetDb && Array.isArray(targetDb.Lovership)) {
        const targetLovers = targetDb.Lovership;
        const tl = targetLovers.findIndex((l: any) => l.MemberNumber === acc.MemberNumber);
        if (tl >= 0) {
          targetLovers.splice(tl, 1);
          const liveTarget = state.getAccountByMemberNumber(data.MemberNumber);
          if (liveTarget) {
            liveTarget.Lovership = targetLovers;
            liveTarget.Socket.emit("AccountLovership", { Lovership: liveTarget.Lovership });
            if (liveTarget.ChatRoom) syncChar(liveTarget.ChatRoom, liveTarget.MemberNumber, liveTarget.MemberNumber);
          }
          updateLovershipDb(targetLovers, data.MemberNumber);
        }
      }

      if (data.MemberNumber !== acc.MemberNumber) {
        if (al < acc.Lovership.length && acc.Lovership[al].MemberNumber === data.MemberNumber) {
          acc.Lovership.splice(al, 1);
        }
        updateLovershipDb(acc.Lovership, acc.MemberNumber, socket);
      }
      return;
    } else if (data.MemberNumber < 0 && data.Name) {
      const idx = acc.Lovership.findIndex((l) => l.Name === data.Name);
      if (idx >= 0) {
        acc.Lovership.splice(idx, 1);
        updateLovershipDb(acc.Lovership, acc.MemberNumber, socket);
      }
      return;
    }
  }

  // Chatroom lover proposals & acceptance
  if (!acc.ChatRoom) return;

  const accLoversNumbers = acc.Lovership.map((l) => l.MemberNumber ?? l.BeginDatingOfferedByMemberNumber ?? -1);
  const al = accLoversNumbers.indexOf(data.MemberNumber);

  // Propose
  if ((acc.Lovership.length < 5 && al < 0) || al >= 0) {
    for (const roomAcc of acc.ChatRoom.Account) {
      if (roomAcc.MemberNumber === data.MemberNumber && !roomAcc.BlackList.includes(acc.MemberNumber)) {
        const targetLovers = roomAcc.Lovership.map((l) => l.MemberNumber ?? l.BeginDatingOfferedByMemberNumber ?? -1);
        const tl = targetLovers.indexOf(acc.MemberNumber);

        if (acc.MemberNumber === roomAcc.MemberNumber) return;

        // Step 1 / 6: Propose dating
        if (roomAcc.Lovership.length < 5 && tl < 0) {
          if (data.Action === "Propose") {
            roomAcc.Lovership.push({ BeginDatingOfferedByMemberNumber: acc.MemberNumber });
            chatRoomMessage(acc.ChatRoom, acc.MemberNumber, "OfferBeginDating", "ServerMessage", roomAcc.MemberNumber, [
              { Tag: "SourceCharacter", Text: acc.Name, MemberNumber: acc.MemberNumber }
            ]);
          } else {
            socket.emit("AccountLovership", { MemberNumber: data.MemberNumber, Result: "CanOfferBeginDating" });
          }
        }

        // Step 3 / 6: Propose engagement
        if (
          tl >= 0 &&
          !roomAcc.Lovership[tl].BeginEngagementOfferedByMemberNumber &&
          roomAcc.Lovership[tl].Stage === 0 &&
          roomAcc.Lovership[tl].Start != null &&
          roomAcc.Lovership[tl].Start! + LovershipDelay <= now
        ) {
          if (data.Action === "Propose") {
            roomAcc.Lovership[tl].BeginEngagementOfferedByMemberNumber = acc.MemberNumber;
            chatRoomMessage(acc.ChatRoom, acc.MemberNumber, "OfferBeginEngagement", "ServerMessage", roomAcc.MemberNumber, [
              { Tag: "SourceCharacter", Text: acc.Name, MemberNumber: acc.MemberNumber }
            ]);
          } else {
            socket.emit("AccountLovership", { MemberNumber: data.MemberNumber, Result: "CanOfferBeginEngagement" });
          }
        }

        // Step 5 / 6: Propose wedding
        if (
          tl >= 0 &&
          !roomAcc.Lovership[tl].BeginWeddingOfferedByMemberNumber &&
          roomAcc.Lovership[tl].Stage === 1 &&
          roomAcc.Lovership[tl].Start != null &&
          roomAcc.Lovership[tl].Start! + LovershipDelay <= now
        ) {
          if (data.Action === "Propose") {
            roomAcc.Lovership[tl].BeginWeddingOfferedByMemberNumber = acc.MemberNumber;
            chatRoomMessage(acc.ChatRoom, acc.MemberNumber, "OfferBeginWedding", "ServerMessage", roomAcc.MemberNumber, [
              { Tag: "SourceCharacter", Text: acc.Name, MemberNumber: acc.MemberNumber }
            ]);
          } else {
            socket.emit("AccountLovership", { MemberNumber: data.MemberNumber, Result: "CanOfferBeginWedding" });
          }
        }
      }
    }
  }

  // Accept
  if (acc.Lovership.length <= 5 && al >= 0) {
    for (const roomAcc of acc.ChatRoom.Account) {
      if (roomAcc.MemberNumber === data.MemberNumber && !roomAcc.BlackList.includes(acc.MemberNumber)) {
        const targetLovers = roomAcc.Lovership.map((l) => l.MemberNumber ?? l.BeginDatingOfferedByMemberNumber ?? -1);
        const tl = targetLovers.indexOf(acc.MemberNumber);

        // Accept dating
        if (
          acc.Lovership[al].BeginDatingOfferedByMemberNumber === data.MemberNumber &&
          (roomAcc.Lovership.length < 5 || tl >= 0)
        ) {
          if (data.Action === "Accept") {
            acc.Lovership[al] = { MemberNumber: data.MemberNumber, Name: roomAcc.Name, Start: now, Stage: 0 };
            if (tl >= 0) {
              roomAcc.Lovership[tl] = { MemberNumber: acc.MemberNumber, Name: acc.Name, Start: now, Stage: 0 };
            } else {
              roomAcc.Lovership.push({ MemberNumber: acc.MemberNumber, Name: acc.Name, Start: now, Stage: 0 });
            }
            updateLovershipDb(acc.Lovership, acc.MemberNumber, socket);
            updateLovershipDb(roomAcc.Lovership, roomAcc.MemberNumber, roomAcc.Socket);
            chatRoomMessage(acc.ChatRoom, acc.MemberNumber, "BeginDating", "ServerMessage", null, [
              { Tag: "SourceCharacter", Text: acc.Name, MemberNumber: acc.MemberNumber },
              { Tag: "TargetCharacter", Text: acc.Lovership[al].Name, MemberNumber: acc.Lovership[al].MemberNumber }
            ]);
            syncChar(acc.ChatRoom, acc.MemberNumber, acc.MemberNumber);
            syncChar(acc.ChatRoom, acc.MemberNumber, roomAcc.MemberNumber);
          } else {
            socket.emit("AccountLovership", { MemberNumber: data.MemberNumber, Result: "CanBeginDating" });
          }
        }

        // Accept engagement
        if (
          acc.Lovership[al].Stage === 0 &&
          acc.Lovership[al].BeginEngagementOfferedByMemberNumber === data.MemberNumber
        ) {
          if (data.Action === "Accept") {
            acc.Lovership[al] = { MemberNumber: data.MemberNumber, Name: roomAcc.Name, Start: now, Stage: 1 };
            roomAcc.Lovership[tl] = { MemberNumber: acc.MemberNumber, Name: acc.Name, Start: now, Stage: 1 };
            updateLovershipDb(acc.Lovership, acc.MemberNumber, socket);
            updateLovershipDb(roomAcc.Lovership, roomAcc.MemberNumber, roomAcc.Socket);
            chatRoomMessage(acc.ChatRoom, acc.MemberNumber, "BeginEngagement", "ServerMessage", null, [
              { Tag: "SourceCharacter", Text: acc.Name, MemberNumber: acc.MemberNumber },
              { Tag: "TargetCharacter", Text: acc.Lovership[al].Name, MemberNumber: acc.Lovership[al].MemberNumber }
            ]);
            syncChar(acc.ChatRoom, acc.MemberNumber, acc.MemberNumber);
            syncChar(acc.ChatRoom, acc.MemberNumber, roomAcc.MemberNumber);
          } else {
            socket.emit("AccountLovership", { MemberNumber: data.MemberNumber, Result: "CanBeginEngagement" });
          }
        }

        // Accept wedding
        if (
          acc.Lovership[al].Stage === 1 &&
          acc.Lovership[al].BeginWeddingOfferedByMemberNumber === data.MemberNumber
        ) {
          if (data.Action === "Accept") {
            acc.Lovership[al] = { MemberNumber: data.MemberNumber, Name: roomAcc.Name, Start: now, Stage: 2 };
            roomAcc.Lovership[tl] = { MemberNumber: acc.MemberNumber, Name: acc.Name, Start: now, Stage: 2 };
            updateLovershipDb(acc.Lovership, acc.MemberNumber, socket);
            updateLovershipDb(roomAcc.Lovership, roomAcc.MemberNumber, roomAcc.Socket);
            chatRoomMessage(acc.ChatRoom, acc.MemberNumber, "BeginWedding", "ServerMessage", null, [
              { Tag: "SourceCharacter", Text: acc.Name, MemberNumber: acc.MemberNumber },
              { Tag: "TargetCharacter", Text: acc.Lovership[al].Name, MemberNumber: acc.Lovership[al].MemberNumber }
            ]);
            syncChar(acc.ChatRoom, acc.MemberNumber, acc.MemberNumber);
            syncChar(acc.ChatRoom, acc.MemberNumber, roomAcc.MemberNumber);
          } else {
            socket.emit("AccountLovership", { MemberNumber: data.MemberNumber, Result: "CanBeginWedding" });
          }
        }
      }
    }
  }
}

export function handleAccountDifficulty(
  data: any,
  socket: ServerSocket,
  state: SessionState,
  repo: AccountRepository
): void {
  if (typeof data !== "number" || data < 0 || data > 3) return;

  const acc = state.getAccount(socket.id);
  if (!acc) return;

  const now = Date.now();
  const lastChange = acc.Difficulty?.LastChange ?? acc.Creation;

  if (data <= 1 || lastChange + DifficultyDelay < now) {
    const newDifficulty = { Level: data as 0 | 1 | 2 | 3, LastChange: now };
    acc.Difficulty = newDifficulty;
    repo.updateByAccountName(acc.AccountName, { Difficulty: newDifficulty });
    logger.verbose("Account", `Updating account ${acc.AccountName} difficulty to ${data}`);
  }
}

