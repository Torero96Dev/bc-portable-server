import type { Server } from "socket.io";
import type { Account, Chatroom, ServerSocket } from "../types.ts";
import type { SessionState } from "../state/session.ts";
import { logger } from "../utils/logger.ts";
import {
  CommonIsObject,
  CommonParseInt,
  ServerChatRoomNameRegex,
  ServerChatMessageMaxLength,
  ServerChatRoomDescriptionMaxLength,
  ChatRoomAccountHasAnyRole,
  ChatRoomGetAllowItem,
  AccountShouldSendBlackList,
  ChatRoomRoleListIsRestrictive,
} from "../utils/validation.ts";
import { ChatRoomMessageType } from "../state/session.ts";

const ROOM_LIMIT_DEFAULT = 10;
const ROOM_LIMIT_MINIMUM = 2;
const ROOM_LIMIT_MAXIMUM = 20;
const ChatRoomSearchMaxResults = 240;

function generateRoomId(): string {
  const bytes = new Uint8Array(12);
  crypto.getRandomValues(bytes);
  return btoa(String.fromCharCode(...bytes)).replace(/[/+=]/g, "");
}

export function chatRoomMessage(
  cr: Chatroom | null | undefined,
  sender: number,
  content: string,
  type: string,
  target: number | null = null,
  dictionary?: any[],
  io?: Server
): void {
  if (!cr || !io) return;

  const payload = { Sender: sender, Content: content, Type: type, Dictionary: dictionary };
  if (target == null) {
    io.to("chatroom-" + cr.ID).emit("ChatRoomMessage", payload);
  } else {
    for (const acc of cr.Account) {
      if (acc && acc.MemberNumber === target) {
        acc.Socket.emit("ChatRoomMessage", payload);
        return;
      }
    }
  }
}

export function chatRoomSyncGetCharSharedData(acc: Account): any {
  const whiteList: number[] = [];
  const blackList: number[] = [];
  const sendBlacklist = AccountShouldSendBlackList(acc);

  if (acc.ChatRoom && Array.isArray(acc.ChatRoom.Account)) {
    for (const b of acc.ChatRoom.Account) {
      if (Array.isArray(acc.WhiteList) && acc.WhiteList.includes(b.MemberNumber)) {
        whiteList.push(b.MemberNumber);
      }
      if (sendBlacklist && Array.isArray(acc.BlackList) && acc.BlackList.includes(b.MemberNumber)) {
        blackList.push(b.MemberNumber);
      }
    }
  }

  return {
    ID: acc.ID,
    Name: acc.Name,
    AssetFamily: acc.AssetFamily,
    Title: acc.Title,
    Nickname: acc.Nickname,
    Appearance: acc.Appearance,
    ActivePose: acc.ActivePose,
    Reputation: acc.Reputation,
    Creation: acc.Creation,
    Lovership: acc.Lovership,
    Description: acc.Description,
    Owner: acc.Owner,
    MemberNumber: acc.MemberNumber,
    LabelColor: acc.LabelColor,
    ItemPermission: acc.ItemPermission,
    InventoryData: acc.InventoryData,
    Ownership: acc.Ownership,
    BlockItems: acc.BlockItems,
    LimitedItems: acc.LimitedItems,
    FavoriteItems: acc.FavoriteItems,
    ArousalSettings: acc.ArousalSettings,
    OnlineSharedSettings: acc.OnlineSharedSettings,
    WhiteList: whiteList,
    BlackList: blackList,
    Game: acc.Game,
    MapData: acc.MapData,
    Crafting: acc.Crafting,
    Difficulty: acc.Difficulty,
  };
}

export function chatRoomGetData(cr: Chatroom, sourceMemberNumber: number): any {
  if (!cr) return;

  return {
    Name: cr.Name,
    Language: cr.Language,
    Description: cr.Description,
    Admin: cr.Admin,
    Whitelist: cr.Whitelist,
    Ban: cr.Ban,
    Background: cr.Background,
    Custom: cr.Custom,
    Limit: cr.Limit,
    Game: cr.Game,
    SourceMemberNumber: sourceMemberNumber,
    Visibility: cr.Visibility,
    Access: cr.Access,
    Private: cr.Private,
    Locked: cr.Locked,
    MapData: cr.MapData,
    BlockCategory: cr.BlockCategory,
    Space: cr.Space,
    Character: cr.Account.map(chatRoomSyncGetCharSharedData),
  };
}

export function chatRoomGetProperties(cr: Chatroom, sourceMemberNumber: number): any {
  if (!cr) return;

  return {
    Name: cr.Name,
    Language: cr.Language,
    Description: cr.Description,
    Admin: cr.Admin,
    Whitelist: cr.Whitelist,
    Ban: cr.Ban,
    Background: cr.Background,
    Custom: cr.Custom,
    Limit: cr.Limit,
    Game: cr.Game,
    SourceMemberNumber: sourceMemberNumber,
    Visibility: cr.Visibility,
    Access: cr.Access,
    Private: cr.Private,
    Locked: cr.Locked,
    MapData: cr.MapData,
    BlockCategory: cr.BlockCategory,
    Space: cr.Space,
  };
}

export function chatRoomSync(cr: Chatroom, sourceMemberNumber: number, io: Server): void {
  if (!cr) return;
  io.to("chatroom-" + cr.ID).emit("ChatRoomSync", chatRoomGetData(cr, sourceMemberNumber));
}

export function chatRoomSyncCharacter(cr: Chatroom, sourceMemberNumber: number, targetMemberNumber: number): void {
  if (!cr) return;
  const target = cr.Account.find((a) => a.MemberNumber === targetMemberNumber);
  const source = cr.Account.find((a) => a.MemberNumber === sourceMemberNumber);
  if (!target || !source) return;

  const characterData = {
    SourceMemberNumber: sourceMemberNumber,
    Character: chatRoomSyncGetCharSharedData(target),
  };

  source.Socket.to("chatroom-" + cr.ID).emit("ChatRoomSyncCharacter", characterData);
}

export function chatRoomSyncMemberJoin(cr: Chatroom, character: Account): void {
  if (!cr) return;

  const joinData = {
    SourceMemberNumber: character.MemberNumber,
    Character: chatRoomSyncGetCharSharedData(character),
    WhiteListedBy: [] as number[],
    BlackListedBy: [] as number[],
  };

  for (const b of cr.Account) {
    if (Array.isArray(b.WhiteList) && b.WhiteList.includes(character.MemberNumber)) {
      joinData.WhiteListedBy.push(b.MemberNumber);
    }
    if (AccountShouldSendBlackList(b) && Array.isArray(b.BlackList) && b.BlackList.includes(character.MemberNumber)) {
      joinData.BlackListedBy.push(b.MemberNumber);
    }
  }

  character.Socket.to("chatroom-" + cr.ID).emit("ChatRoomSyncMemberJoin", joinData);
  character.Socket.emit("ChatRoomSync", chatRoomGetData(cr, character.MemberNumber));
}

export function chatRoomSyncMemberLeave(cr: Chatroom, sourceMemberNumber: number, io: Server): void {
  if (!cr) return;
  io.to("chatroom-" + cr.ID).emit("ChatRoomSyncMemberLeave", { SourceMemberNumber: sourceMemberNumber });
}

export function chatRoomSyncRoomProperties(cr: Chatroom, sourceMemberNumber: number, io: Server): void {
  if (!cr) return;
  io.to("chatroom-" + cr.ID).emit("ChatRoomSyncRoomProperties", chatRoomGetProperties(cr, sourceMemberNumber));
}

export function chatRoomSyncReorderPlayers(cr: Chatroom, io: Server): void {
  if (!cr) return;
  io.to("chatroom-" + cr.ID).emit("ChatRoomSyncReorderPlayers", {
    PlayerOrder: cr.Account.map((a) => a.MemberNumber),
  });
}

export function chatRoomSyncSingle(acc: Account, sourceMemberNumber: number, io: Server): void {
  if (!acc.ChatRoom) return;
  io.to("chatroom-" + acc.ChatRoom.ID).emit("ChatRoomSyncSingle", {
    SourceMemberNumber: sourceMemberNumber,
    Character: chatRoomSyncGetCharSharedData(acc),
  });
}

export function chatRoomRemove(
  acc: Account,
  reason: string,
  dictionary: any[],
  state: SessionState,
  io: Server
): void {
  if (!acc.ChatRoom) return;

  acc.Socket.leave("chatroom-" + acc.ChatRoom.ID);

  const room = acc.ChatRoom;
  const idx = room.Account.findIndex((a) => a.ID === acc.ID);
  if (idx >= 0) {
    room.Account.splice(idx, 1);
  }

  logger.verbose("Room", `Account ${acc.AccountName} (#${acc.MemberNumber}) left room "${room.Name}" (${reason})`);

  if (room.Account.length === 0) {
    const roomIdx = state.chatRooms.findIndex((r) => r.Name === room.Name);
    if (roomIdx >= 0) state.chatRooms.splice(roomIdx, 1);
    logger.verbose("Room", `Chat room "${room.Name}" was destroyed. Rooms left: ${state.chatRooms.length}`);
  } else {
    if (!dictionary || dictionary.length === 0) {
      dictionary = [{ Tag: "SourceCharacter", Text: acc.Name, MemberNumber: acc.MemberNumber }];
    }
    chatRoomMessage(room, acc.MemberNumber, reason, "Action", null, dictionary, io);
    chatRoomSyncMemberLeave(room, acc.MemberNumber, io);
  }

  acc.ChatRoom = undefined;
}

export function handleChatRoomSearch(
  data: any,
  socket: ServerSocket,
  state: SessionState
): void {
  if (!CommonIsObject(data) || typeof data.Query !== "string" || data.Query.length > 20) return;

  const acc = state.getAccount(socket.id);
  if (!acc) return;

  const query = data.Query.trim().toUpperCase();
  let spaces: string[] = [];
  if (typeof data.Space === "string" && data.Space.length <= 100) {
    spaces = [data.Space];
  } else if (Array.isArray(data.Space)) {
    spaces = data.Space.filter((s: unknown): s is string => typeof s === "string" && s.length <= 100);
  }
  const game = typeof data.Game === "string" && data.Game.length <= 100 ? data.Game : "";
  const fullRooms = typeof data.FullRooms === "boolean" ? data.FullRooms : false;
  const ignoredRooms = Array.isArray(data.Ignore)
    ? data.Ignore.filter((r: unknown): r is string => typeof r === "string" && ServerChatRoomNameRegex.test(r)).map((r) => r.toUpperCase())
    : [];

  const languages: string[] = [];
  if (typeof data.Language === "string" && data.Language !== "") languages.push(data.Language);
  else if (Array.isArray(data.Language)) {
    languages.push(...data.Language.filter((l: unknown): l is string => typeof l === "string"));
  }

  const searchDescs = typeof data.SearchDescs === "boolean" ? data.SearchDescs : false;
  const mapTypes = Array.isArray(data.MapTypes)
    ? data.MapTypes.filter((t: unknown): t is string => typeof t === "string" && t.length < 20)
    : [];

  const reversed = [...state.chatRooms].reverse();
  const results: any[] = [];

  for (const room of reversed) {
    if (!room) continue;
    const roomName = room.Name.toUpperCase();

    if (acc.Environment !== room.Environment) continue;
    if (game !== "" && room.Game !== game) continue;
    if (room.Account.length >= room.Limit && !fullRooms) continue;
    if (!spaces.includes(room.Space)) continue;
    if (Array.isArray(room.Ban) && room.Ban.includes(acc.MemberNumber)) continue;
    if (languages.length > 0 && !languages.includes(room.Language ?? "")) continue;

    if (query !== "") {
      const searchTerms = [roomName];
      if (searchDescs && room.Description) searchTerms.push(room.Description.toUpperCase());
      if (!searchTerms.some((t) => t.includes(query))) continue;
    }

    if (roomName !== query && !ChatRoomAccountHasAnyRole(acc, room, room.Visibility)) continue;
    if (!data.ShowLocked && !ChatRoomAccountHasAnyRole(acc, room, room.Access)) continue;
    if (ignoredRooms.includes(roomName)) continue;
    if (mapTypes.length > 0 && !mapTypes.includes(room.MapData?.Type)) continue;

    // Build friends present
    const friends: any[] = [];
    for (const rAcc of room.Account) {
      if (!rAcc) continue;
      if (rAcc.Ownership?.MemberNumber === acc.MemberNumber) {
        friends.push({ Type: "Submissive", MemberNumber: rAcc.MemberNumber, MemberName: rAcc.Name });
      } else if (acc.FriendList?.includes(rAcc.MemberNumber) && rAcc.FriendList?.includes(acc.MemberNumber)) {
        friends.push({ Type: "Friend", MemberNumber: rAcc.MemberNumber, MemberName: rAcc.Name });
      }
    }

    results.push({
      Name: room.Name,
      Language: room.Language,
      Creator: room.Creator,
      CreatorMemberNumber: room.CreatorMemberNumber,
      Creation: room.Creation,
      MemberCount: room.Account.length,
      MemberLimit: room.Limit,
      Description: room.Description,
      BlockCategory: room.BlockCategory,
      Game: room.Game,
      Friends: friends,
      Space: room.Space,
      Visibility: room.Visibility,
      Access: room.Access,
      Locked: room.Locked,
      Private: room.Private,
      MapType: room.MapData?.Type ?? "Never",
      CanJoin: ChatRoomAccountHasAnyRole(acc, room, room.Access),
    });

    if (results.length >= ChatRoomSearchMaxResults) break;
  }

  socket.emit("ChatRoomSearchResult", results);
}

export function handleChatRoomCreate(
  data: any,
  socket: ServerSocket,
  state: SessionState,
  io: Server
): void {
  if (
    !data ||
    typeof data !== "object" ||
    typeof data.Name !== "string" ||
    typeof data.Description !== "string" ||
    typeof data.Background !== "string"
  ) {
    socket.emit("ChatRoomCreateResponse", "InvalidRoomData");
    return;
  }

  // Backward compatibility block
  const hasVisibility = Array.isArray(data.Visibility);
  const hasPrivate = typeof data.Private === "boolean";
  if (hasVisibility === hasPrivate) {
    socket.emit("ChatRoomCreateResponse", "InvalidRoomData");
    return;
  } else if (hasVisibility) {
    data.Private = !data.Visibility.includes("All");
  } else if (data.Private != null) {
    data.Visibility = data.Private ? ["Admin"] : ["All"];
  }

  const hasAccess = Array.isArray(data.Access);
  const hasLocked = typeof data.Locked === "boolean";
  if (hasAccess && hasLocked) {
    socket.emit("ChatRoomCreateResponse", "InvalidRoomData");
    return;
  } else if (hasAccess) {
    data.Locked = !data.Access.includes("All");
  } else if (hasLocked) {
    data.Access = data.Locked ? ["Admin", "Whitelist"] : ["All"];
  } else {
    data.Locked = false;
    data.Access = ["All"];
  }

  data.Name = data.Name.trim();
  if (
    !data.Name.match(ServerChatRoomNameRegex) ||
    data.Description.length > ServerChatRoomDescriptionMaxLength ||
    data.Background.length > 100
  ) {
    socket.emit("ChatRoomCreateResponse", "InvalidRoomData");
    return;
  }

  const acc = state.getAccount(socket.id);
  if (!acc) {
    socket.emit("ChatRoomCreateResponse", "AccountError");
    return;
  }

  for (const r of state.chatRooms) {
    if (r.Name.toUpperCase().trim() === data.Name.toUpperCase().trim()) {
      socket.emit("ChatRoomCreateResponse", "RoomAlreadyExist");
      return;
    }
  }

  let limit = CommonParseInt(data.Limit, ROOM_LIMIT_DEFAULT);
  if (limit < ROOM_LIMIT_MINIMUM || limit > ROOM_LIMIT_MAXIMUM) limit = ROOM_LIMIT_DEFAULT;

  const space = typeof data.Space === "string" && data.Space.length <= 100 ? data.Space : "";
  const game = typeof data.Game === "string" && data.Game.length <= 100 ? data.Game : "";
  const ban = Array.isArray(data.Ban) && !data.Ban.some((i: unknown) => !Number.isInteger(i)) ? data.Ban : [];
  const whitelist = Array.isArray(data.Whitelist) && !data.Whitelist.some((i: unknown) => !Number.isInteger(i)) ? data.Whitelist : [];
  const admin = Array.isArray(data.Admin) && !data.Admin.some((i: unknown) => !Number.isInteger(i)) ? data.Admin : [acc.MemberNumber];

  chatRoomRemove(acc, "ServerLeave", [], state, io);

  const newRoom: Chatroom = {
    ID: generateRoomId(),
    Name: data.Name,
    Language: data.Language,
    Description: data.Description,
    Background: data.Background,
    Custom: data.Custom,
    Limit: limit,
    Visibility: data.Visibility,
    Access: data.Access,
    Private: data.Private || false,
    Locked: data.Locked || false,
    MapData: data.MapData,
    Environment: acc.Environment,
    Space: space,
    Game: game,
    Creator: acc.Name,
    CreatorMemberNumber: acc.MemberNumber,
    Creation: Date.now(),
    Account: [acc],
    Ban: ban,
    BlockCategory: Array.isArray(data.BlockCategory) ? data.BlockCategory : [],
    Whitelist: whitelist,
    Admin: admin,
  };

  state.chatRooms.push(newRoom);
  acc.ChatRoom = newRoom;
  socket.join("chatroom-" + newRoom.ID);
  socket.emit("ChatRoomCreateResponse", "ChatRoomCreated");
  chatRoomSync(newRoom, acc.MemberNumber, io);
  logger.verbose("Room", `Chat room (${state.chatRooms.length}) "${newRoom.Name}" created by account ${acc.AccountName}, ID: ${socket.id}`);
}

export function handleChatRoomJoin(
  data: any,
  socket: ServerSocket,
  state: SessionState,
  io: Server
): void {
  if (!data || typeof data !== "object" || typeof data.Name !== "string" || data.Name === "") {
    socket.emit("ChatRoomSearchResponse", "InvalidRoomData");
    return;
  }

  const acc = state.getAccount(socket.id);
  if (!acc) {
    socket.emit("ChatRoomSearchResponse", "AccountError");
    return;
  }

  const targetName = data.Name.toUpperCase().trim();
  for (const room of state.chatRooms) {
    if (room.Name.toUpperCase().trim() === targetName && acc.Environment === room.Environment) {
      if (room.Account.length >= room.Limit) {
        socket.emit("ChatRoomSearchResponse", "RoomFull");
        return;
      }

      if (room.Ban.includes(acc.MemberNumber)) {
        socket.emit("ChatRoomSearchResponse", "RoomBanned");
        return;
      }

      if (ChatRoomAccountHasAnyRole(acc, room, room.Access)) {
        if (!acc.ChatRoom || acc.ChatRoom.ID !== room.ID) {
          chatRoomRemove(acc, "ServerLeave", [], state, io);
          acc.ChatRoom = room;
          room.Account.push(acc);
          socket.join("chatroom-" + room.ID);
          socket.emit("ChatRoomSearchResponse", "JoinedRoom");
          chatRoomSyncMemberJoin(room, acc);
          chatRoomMessage(room, acc.MemberNumber, "ServerEnter", "Action", null, [
            { Tag: "SourceCharacter", Text: acc.Name, MemberNumber: acc.MemberNumber },
          ], io);
          logger.verbose("Room", `Account ${acc.AccountName} (#${acc.MemberNumber}) joined room "${room.Name}"`);
          return;
        } else {
          socket.emit("ChatRoomSearchResponse", "AlreadyInRoom");
          return;
        }
      } else {
        socket.emit("ChatRoomSearchResponse", "RoomLocked");
        return;
      }
    }
  }

  socket.emit("ChatRoomSearchResponse", "CannotFindRoom");
}

export function handleChatRoomChat(
  data: any,
  socket: ServerSocket,
  state: SessionState,
  io: Server
): void {
  if (
    !data ||
    typeof data !== "object" ||
    typeof data.Content !== "string" ||
    typeof data.Type !== "string" ||
    !ChatRoomMessageType.includes(data.Type) ||
    data.Content.length > ServerChatMessageMaxLength
  ) {
    return;
  }

  const acc = state.getAccount(socket.id);
  if (acc?.ChatRoom) {
    chatRoomMessage(acc.ChatRoom, acc.MemberNumber, data.Content.trim(), data.Type, data.Target, data.Dictionary, io);
  }
}

export function handleChatRoomGame(
  data: any,
  socket: ServerSocket,
  state: SessionState,
  io: Server
): void {
  if (!data || typeof data !== "object") return;

  const acc = state.getAccount(socket.id);
  if (acc?.ChatRoom) {
    io.to("chatroom-" + acc.ChatRoom.ID).emit("ChatRoomGameResponse", {
      Sender: acc.MemberNumber,
      Data: data,
      RNG: Math.random(),
    });
  }
}

export function handleChatRoomCharacterUpdate(
  data: any,
  socket: ServerSocket,
  state: SessionState,
  io: Server
): void {
  if (
    !data ||
    typeof data !== "object" ||
    typeof data.ID !== "string" ||
    !Array.isArray(data.Appearance)
  ) {
    return;
  }

  const acc = state.getAccount(socket.id);
  if (acc?.ChatRoom && !acc.ChatRoom.Ban.includes(acc.MemberNumber)) {
    for (const roomAcc of acc.ChatRoom.Account) {
      if (roomAcc.ID === data.ID && ChatRoomGetAllowItem(acc, roomAcc)) {
        roomAcc.DelayedAppearanceUpdate = data.Appearance;
        roomAcc.Appearance = data.Appearance;
        roomAcc.ActivePose = data.ActivePose;
        chatRoomSyncSingle(roomAcc, acc.MemberNumber, io);
      }
    }
  }
}

export function handleChatRoomCharacterExpressionUpdate(
  data: any,
  socket: ServerSocket,
  state: SessionState
): void {
  if (!data || typeof data !== "object" || typeof data.Group !== "string" || data.Group === "") return;

  const acc = state.getAccount(socket.id);
  if (acc && Array.isArray(data.Appearance) && data.Appearance.length >= 5) {
    acc.Appearance = data.Appearance;
  }
  if (acc?.ChatRoom) {
    socket.to("chatroom-" + acc.ChatRoom.ID).emit("ChatRoomSyncExpression", {
      MemberNumber: acc.MemberNumber,
      Name: data.Name,
      Group: data.Group,
    });
  }
}

export function handleChatRoomCharacterMapDataUpdate(
  data: any,
  socket: ServerSocket,
  state: SessionState
): void {
  if (!data || typeof data !== "object") return;
  const acc = state.getAccount(socket.id);
  if (acc?.ChatRoom) {
    acc.MapData = data;
    socket.to("chatroom-" + acc.ChatRoom.ID).emit("ChatRoomSyncMapData", {
      MemberNumber: acc.MemberNumber,
      MapData: data,
    });
  }
}

export function handleChatRoomCharacterPoseUpdate(
  data: any,
  socket: ServerSocket,
  state: SessionState
): void {
  if (!data || typeof data !== "object" || Array.isArray(data)) return;
  const acc = state.getAccount(socket.id);
  if (!acc) return;

  let pose: string[] = [];
  if (Array.isArray(data.Pose)) {
    pose = data.Pose.filter((p: any) => typeof p === "string");
  } else if (typeof data.Pose === "string") {
    pose = [data.Pose];
  }

  acc.ActivePose = pose;
  if (acc.ChatRoom) {
    socket.to("chatroom-" + acc.ChatRoom.ID).emit("ChatRoomSyncPose", {
      MemberNumber: acc.MemberNumber,
      Pose: pose,
    });
  }
}

export function handleChatRoomCharacterArousalUpdate(
  data: any,
  socket: ServerSocket,
  state: SessionState
): void {
  if (!data || typeof data !== "object") return;
  const acc = state.getAccount(socket.id);
  if (acc?.ArousalSettings && typeof acc.ArousalSettings === "object") {
    acc.ArousalSettings.OrgasmTimer = data.OrgasmTimer;
    acc.ArousalSettings.OrgasmCount = data.OrgasmCount;
    acc.ArousalSettings.Progress = data.Progress;
    acc.ArousalSettings.ProgressTimer = data.ProgressTimer;

    if (acc.ChatRoom) {
      socket.to("chatroom-" + acc.ChatRoom.ID).emit("ChatRoomSyncArousal", {
        MemberNumber: acc.MemberNumber,
        OrgasmTimer: data.OrgasmTimer,
        OrgasmCount: data.OrgasmCount,
        Progress: data.Progress,
        ProgressTimer: data.ProgressTimer,
      });
    }
  }
}

export function handleChatRoomCharacterItemUpdate(
  data: any,
  socket: ServerSocket,
  state: SessionState
): void {
  if (!data || typeof data !== "object" || typeof data.Target !== "number" || typeof data.Group !== "string") return;

  const acc = state.getAccount(socket.id);
  if (!acc?.ChatRoom || acc.ChatRoom.Ban.includes(acc.MemberNumber)) return;

  for (const rAcc of acc.ChatRoom.Account) {
    if (rAcc.MemberNumber === data.Target && !ChatRoomGetAllowItem(acc, rAcc)) {
      return;
    }
  }

  socket.to("chatroom-" + acc.ChatRoom.ID).emit("ChatRoomSyncItem", {
    Source: acc.MemberNumber,
    Item: data,
  });
}

export function handleChatRoomAdmin(
  data: any,
  socket: ServerSocket,
  state: SessionState,
  io: Server
): void {
  if (
    !data ||
    typeof data !== "object" ||
    typeof data.MemberNumber !== "number" ||
    typeof data.Action !== "string"
  ) {
    return;
  }

  const acc = state.getAccount(socket.id);
  if (!acc?.ChatRoom || !acc.ChatRoom.Admin.includes(acc.MemberNumber)) return;

  if (acc.MemberNumber === data.MemberNumber && !["Swap", "MoveLeft", "MoveRight"].includes(data.Action)) {
    return;
  }

  const room = acc.ChatRoom;

  if (data.Action === "Update") {
    if (
      !CommonIsObject(data.Room) ||
      typeof data.Room.Name !== "string" ||
      typeof data.Room.Description !== "string" ||
      typeof data.Room.Background !== "string" ||
      !Array.isArray(data.Room.Admin) ||
      data.Room.Admin.some((i: unknown) => !Number.isInteger(i)) ||
      !Array.isArray(data.Room.Ban) ||
      data.Room.Ban.some((i: unknown) => !Number.isInteger(i))
    ) {
      socket.emit("ChatRoomUpdateResponse", "InvalidRoomData");
      return;
    }

    data.Room.Name = data.Room.Name.trim();
    if (
      !data.Room.Name.match(ServerChatRoomNameRegex) ||
      data.Room.Description.length > ServerChatRoomDescriptionMaxLength ||
      data.Room.Background.length > 100
    ) {
      socket.emit("ChatRoomUpdateResponse", "InvalidRoomData");
      return;
    }

    for (const r of state.chatRooms) {
      if (r !== room && r.Name.toUpperCase().trim() === data.Room.Name.toUpperCase().trim()) {
        socket.emit("ChatRoomUpdateResponse", "RoomAlreadyExist");
        return;
      }
    }

    // Backward-compatibility sync for Private/Locked <-> Visibility/Access
    if (Array.isArray(data.Room.Visibility)) {
      data.Room.Private = !data.Room.Visibility.includes("All");
    } else if (typeof data.Room.Private === "boolean") {
      data.Room.Visibility = data.Room.Private ? ["Admin"] : ["All"];
    }

    if (Array.isArray(data.Room.Access)) {
      data.Room.Locked = !data.Room.Access.includes("All");
    } else if (typeof data.Room.Locked === "boolean") {
      data.Room.Access = data.Room.Locked ? ["Admin", "Whitelist"] : ["All"];
    }

    room.Name = data.Room.Name;
    room.Language = data.Room.Language;
    room.Background = data.Room.Background;
    room.Custom = data.Room.Custom;
    room.Description = data.Room.Description;
    room.BlockCategory = Array.isArray(data.Room.BlockCategory) ? data.Room.BlockCategory : [];
    room.Ban = data.Room.Ban;
    if (Array.isArray(data.Room.Whitelist) && !data.Room.Whitelist.some((i: unknown) => !Number.isInteger(i))) {
      room.Whitelist = data.Room.Whitelist;
    }
    room.Admin = data.Room.Admin;
    room.Game = typeof data.Room.Game === "string" && data.Room.Game.length <= 100 ? data.Room.Game : "";

    let limit = CommonParseInt(data.Room.Limit, ROOM_LIMIT_DEFAULT);
    if (limit < ROOM_LIMIT_MINIMUM || limit > ROOM_LIMIT_MAXIMUM) limit = ROOM_LIMIT_DEFAULT;
    room.Limit = limit;

    if (Array.isArray(data.Room.Visibility)) room.Visibility = data.Room.Visibility;
    if (Array.isArray(data.Room.Access)) room.Access = data.Room.Access;
    if (typeof data.Room.Private === "boolean") room.Private = data.Room.Private;
    if (typeof data.Room.Locked === "boolean") room.Locked = data.Room.Locked;
    room.MapData = data.Room.MapData;

    socket.emit("ChatRoomUpdateResponse", "Updated");

    const dict = [
      { Tag: "SourceCharacter", Text: acc.Name, MemberNumber: acc.MemberNumber },
      { Tag: "ChatRoomName", Text: room.Name },
      { Tag: "ChatRoomLimit", Text: room.Limit.toString() },
      { Tag: "ChatRoomPrivacy", TextToLookUp: ChatRoomRoleListIsRestrictive(room.Visibility) ? "Private" : "Public" },
      { Tag: "ChatRoomLocked", TextToLookUp: ChatRoomRoleListIsRestrictive(room.Access) ? "Locked" : "Unlocked" },
    ];
    chatRoomMessage(room, acc.MemberNumber, "ServerUpdateRoom", "Action", null, dict, io);
    chatRoomSyncRoomProperties(room, acc.MemberNumber, io);
    return;
  }

  if (
    data.Action === "Swap" &&
    typeof data.TargetMemberNumber === "number" &&
    typeof data.DestinationMemberNumber === "number" &&
    data.TargetMemberNumber !== data.DestinationMemberNumber
  ) {
    const tIdx = room.Account.findIndex((x) => x.MemberNumber === data.TargetMemberNumber);
    const dIdx = room.Account.findIndex((x) => x.MemberNumber === data.DestinationMemberNumber);
    if (tIdx < 0 || dIdx < 0) return;

    const tAcc = room.Account[tIdx];
    const dAcc = room.Account[dIdx];
    room.Account[tIdx] = dAcc;
    room.Account[dIdx] = tAcc;

    chatRoomSyncReorderPlayers(room, io);
    chatRoomMessage(room, acc.MemberNumber, "ServerSwap", "Action", null, [
      { SourceCharacter: acc.MemberNumber },
      { TargetCharacter: tAcc.MemberNumber },
      { TargetCharacter: dAcc.MemberNumber, Index: 1 },
    ], io);
    return;
  }

  // Act on member in room
  for (let a = 0; a < room.Account.length; a++) {
    const target = room.Account[a];
    if (target.MemberNumber === data.MemberNumber) {
      if (data.Action === "Ban") {
        room.Ban.push(data.MemberNumber);
        target.Socket.emit("ChatRoomSearchResponse", "RoomBanned");
        const dict = [
          { Tag: "SourceCharacter", Text: acc.Name, MemberNumber: acc.MemberNumber },
          { Tag: "TargetCharacterName", Text: target.Name, MemberNumber: target.MemberNumber },
        ];
        chatRoomRemove(target, "ServerBan", dict, state, io);
        chatRoomSyncRoomProperties(room, acc.MemberNumber, io);
      } else if (data.Action === "Kick") {
        target.Socket.emit("ChatRoomSearchResponse", "RoomKicked");
        const dict = [
          { Tag: "SourceCharacter", Text: acc.Name, MemberNumber: acc.MemberNumber },
          { Tag: "TargetCharacterName", Text: target.Name, MemberNumber: target.MemberNumber },
        ];
        chatRoomRemove(target, "ServerKick", dict, state, io);
      } else if (data.Action === "MoveLeft" && a > 0) {
        const moved = room.Account[a];
        room.Account[a] = room.Account[a - 1];
        room.Account[a - 1] = moved;
        if (typeof data.Publish === "boolean" && data.Publish) {
          chatRoomMessage(room, acc.MemberNumber, "ServerMoveLeft", "Action", null, [
            { Tag: "TargetCharacterName", Text: moved.Name, MemberNumber: moved.MemberNumber },
            { Tag: "SourceCharacter", Text: acc.Name, MemberNumber: acc.MemberNumber },
          ], io);
        }
        chatRoomSyncReorderPlayers(room, io);
      } else if (data.Action === "MoveRight" && a < room.Account.length - 1) {
        const moved = room.Account[a];
        room.Account[a] = room.Account[a + 1];
        room.Account[a + 1] = moved;
        if (typeof data.Publish === "boolean" && data.Publish) {
          chatRoomMessage(room, acc.MemberNumber, "ServerMoveRight", "Action", null, [
            { Tag: "TargetCharacterName", Text: moved.Name, MemberNumber: moved.MemberNumber },
            { Tag: "SourceCharacter", Text: acc.Name, MemberNumber: acc.MemberNumber },
          ], io);
        }
        chatRoomSyncReorderPlayers(room, io);
      } else if (data.Action === "Shuffle") {
        room.Account.sort(() => Math.random() - 0.5);
        chatRoomMessage(room, acc.MemberNumber, "ServerShuffle", "Action", null, [
          { Tag: "SourceCharacter", Text: acc.Name, MemberNumber: acc.MemberNumber },
        ], io);
        chatRoomSyncReorderPlayers(room, io);
      } else if (data.Action === "Promote" && !room.Admin.includes(target.MemberNumber)) {
        room.Admin.push(target.MemberNumber);
        chatRoomMessage(room, acc.MemberNumber, "ServerPromoteAdmin", "Action", null, [
          { Tag: "TargetCharacterName", Text: target.Name, MemberNumber: target.MemberNumber },
          { Tag: "SourceCharacter", Text: acc.Name, MemberNumber: acc.MemberNumber },
        ], io);
        chatRoomSyncRoomProperties(room, acc.MemberNumber, io);
      } else if (data.Action === "Demote" && room.Admin.includes(target.MemberNumber)) {
        room.Admin = room.Admin.filter((num) => num !== target.MemberNumber);
        chatRoomMessage(room, acc.MemberNumber, "ServerDemoteAdmin", "Action", null, [
          { Tag: "TargetCharacterName", Text: target.Name, MemberNumber: target.MemberNumber },
          { Tag: "SourceCharacter", Text: acc.Name, MemberNumber: acc.MemberNumber },
        ], io);
        chatRoomSyncRoomProperties(room, acc.MemberNumber, io);
      } else if (data.Action === "Whitelist" && !room.Whitelist.includes(target.MemberNumber)) {
        room.Whitelist.push(target.MemberNumber);
        chatRoomMessage(room, acc.MemberNumber, "ServerRoomWhitelist", "Action", null, [
          { Tag: "TargetCharacterName", Text: target.Name, MemberNumber: target.MemberNumber },
          { Tag: "SourceCharacter", Text: acc.Name, MemberNumber: acc.MemberNumber },
        ], io);
        chatRoomSyncRoomProperties(room, acc.MemberNumber, io);
      } else if (data.Action === "Unwhitelist" && room.Whitelist.includes(target.MemberNumber)) {
        room.Whitelist = room.Whitelist.filter((num) => num !== target.MemberNumber);
        chatRoomMessage(room, acc.MemberNumber, "ServerRoomUnwhitelist", "Action", null, [
          { Tag: "TargetCharacterName", Text: target.Name, MemberNumber: target.MemberNumber },
          { Tag: "SourceCharacter", Text: acc.Name, MemberNumber: acc.MemberNumber },
        ], io);
        chatRoomSyncRoomProperties(room, acc.MemberNumber, io);
      }
      return;
    }
  }

  // Ban/unban/whitelist without having player in room
  if (data.Action === "Ban" && !room.Ban.includes(data.MemberNumber)) {
    room.Ban.push(data.MemberNumber);
    chatRoomSyncRoomProperties(room, acc.MemberNumber, io);
  }
  if (data.Action === "Unban" && room.Ban.includes(data.MemberNumber)) {
    room.Ban = room.Ban.filter((num) => num !== data.MemberNumber);
    chatRoomSyncRoomProperties(room, acc.MemberNumber, io);
  }
  if (data.Action === "Whitelist" && !room.Whitelist.includes(data.MemberNumber)) {
    room.Whitelist.push(data.MemberNumber);
    chatRoomSyncRoomProperties(room, acc.MemberNumber, io);
  }
  if (data.Action === "Unwhitelist" && room.Whitelist.includes(data.MemberNumber)) {
    room.Whitelist = room.Whitelist.filter((num) => num !== data.MemberNumber);
    chatRoomSyncRoomProperties(room, acc.MemberNumber, io);
  }
}

export function handleChatRoomAllowItem(
  data: any,
  socket: ServerSocket,
  state: SessionState
): void {
  if (!data || typeof data !== "object" || typeof data.MemberNumber !== "number") return;

  const acc = state.getAccount(socket.id);
  if (acc?.ChatRoom) {
    for (const rAcc of acc.ChatRoom.Account) {
      if (rAcc.MemberNumber === data.MemberNumber) {
        socket.emit("ChatRoomAllowItem", {
          MemberNumber: data.MemberNumber,
          AllowItem: ChatRoomGetAllowItem(acc, rAcc),
        });
        break;
      }
    }
  }
}

