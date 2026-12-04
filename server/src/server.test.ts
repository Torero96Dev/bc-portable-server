import { assertEquals, assertNotEquals } from "jsr:@std/assert";
import * as path from "@std/path";
import bcrypt from "bcryptjs";
import { AccountRepository, applyDeltaMerge, toDatabaseJson } from "./db/database.ts";
import { createServer } from "node:http";
import { createHttpHandler, isPathInside } from "./http/static.ts";
import { loadConfig } from "./config.ts";
import { SessionState, LovershipDelay } from "./state/session.ts";
import {
  handleAccountUpdate,
  handleAccountOwnership,
  handleAccountLovership,
} from "./handlers/account.ts";
import {
  handleAccountCreate,
  handlePasswordReset,
  handlePasswordResetProcess,
} from "./handlers/auth.ts";
import {
  handleChatRoomSearch,
  handleChatRoomAdmin,
  chatRoomMessage,
  chatRoomSyncCharacter,
} from "./handlers/chatroom.ts";
import type { Account, Chatroom } from "./types.ts";

Deno.test("toDatabaseJson strips runtime fields", () => {
  const runtimeAcc = {
    ID: "socket-123",
    Socket: { dummy: true },
    ChatRoom: { ID: "room-1" },
    Environment: "PROD",
    DelayedAppearanceUpdate: [1, 2, 3],
    _id: "mongo-id",
    Password: "hash",
    Email: "a@b.com",
    MemberNumber: 1,
    AccountName: "ALICE",
    Money: 500,
    Appearance: ["Dress"],
    Wardrobe: [["CustomDress"]],
  };

  const stripped = toDatabaseJson(runtimeAcc);

  assertEquals(stripped.ID, undefined);
  assertEquals(stripped.Socket, undefined);
  assertEquals(stripped.ChatRoom, undefined);
  assertEquals(stripped.Environment, undefined);
  assertEquals(stripped.DelayedAppearanceUpdate, undefined);
  assertEquals(stripped._id, undefined);
  assertEquals(stripped.Password, undefined);
  assertEquals(stripped.Email, undefined);
  assertEquals(stripped.MemberNumber, undefined);
  assertEquals(stripped.AccountName, undefined);

  // Keeps wardrobe, money, appearance
  assertEquals(stripped.Money, 500);
  assertEquals(stripped.Appearance, ["Dress"]);
  assertEquals(stripped.Wardrobe, [["CustomDress"]]);
});

Deno.test("AccountRepository - insert and partial update ($set)", () => {
  const tempDb = path_tempDb();
  const repo = new AccountRepository(tempDb);

  try {
    const nextNum = repo.getNextMemberNumber();
    assertEquals(nextNum, 1);

    repo.insertAccount({
      MemberNumber: 1,
      AccountName: "ALICE",
      Email: "alice@test.com",
      Password: "hashed_password",
      Creation: 1000,
      LastLogin: 1000,
      Money: 100,
      Wardrobe: ["Outfit1"],
    });

    // Lookup case-insensitive
    const alice = repo.findByAccountName("alice");
    assertNotEquals(alice, null);
    assertEquals(alice.AccountName, "ALICE");
    assertEquals(alice.MemberNumber, 1);
    assertEquals(alice.Email, "alice@test.com");
    assertEquals(alice.Money, 100);
    assertEquals(alice.Wardrobe, ["Outfit1"]);

    // Partial update - simulate player changing appearance and money only
    repo.updateByAccountName("alice", {
      Money: 250,
      Appearance: ["Hat", "Shoes"],
    });

    const updated = repo.findByAccountName("ALICE");
    assertEquals(updated.Money, 250);
    assertEquals(updated.Appearance, ["Hat", "Shoes"]);
    // Crucial check: Wardrobe must NOT be wiped out!
    assertEquals(updated.Wardrobe, ["Outfit1"]);

    // Next member number should now be 2
    assertEquals(repo.getNextMemberNumber(), 2);
  } finally {
    repo.close();
    try {
      Deno.removeSync(tempDb);
      Deno.removeSync(tempDb + "-wal");
      Deno.removeSync(tempDb + "-shm");
    } catch {
      // Ignore
    }
  }
});

Deno.test("HTTP Router - Redirects, In-Flight Injection & ETag", async () => {
  const { config } = loadConfig();
  const tempClient = Deno.makeTempDirSync({ prefix: "bc_client_" });
  const tempMods = Deno.makeTempDirSync({ prefix: "bc_mods_" });

  Deno.mkdirSync(path.join(tempClient, "Scripts"), { recursive: true });
  Deno.mkdirSync(path.join(tempClient, "Icons"), { recursive: true });
  Deno.writeTextFileSync(
    path.join(tempClient, "index.html"),
    '<!DOCTYPE html><html><head></head><body><canvas id="MainCanvas"></canvas></body></html>'
  );
  Deno.writeTextFileSync(path.join(tempClient, "Scripts", "Game.js"), "console.log('game');");
  Deno.writeTextFileSync(path.join(tempClient, "Icons", "info_circle.svg"), "<svg></svg>");
  Deno.writeTextFileSync(path.join(tempMods, "test-mod.js"), "console.log('mod');");

  const handler = createHttpHandler({
    ...config,
    clientPath: tempClient,
    customScriptsPath: tempMods,
  });
  const server = createServer(handler);

  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", () => resolve()));
  const address = server.address() as any;
  const baseUrl = `http://127.0.0.1:${address.port}`;

  try {
    // 1. Root redirect: / -> /BondageClub/
    const rootRes = await fetch(`${baseUrl}/`, { redirect: "manual" });
    await rootRes.body?.cancel();
    assertEquals(rootRes.status, 302);
    assertEquals(rootRes.headers.get("Location"), "/BondageClub/");

    // 2. Trailing slash redirect: /BondageClub -> /BondageClub/
    const slashRes = await fetch(`${baseUrl}/BondageClub`, { redirect: "manual" });
    await slashRes.body?.cancel();
    assertEquals(slashRes.status, 301);
    assertEquals(slashRes.headers.get("Location"), "/BondageClub/");

    // 3. /BondageClub/ returns index.html with in-flight injection & custom mod
    const indexRes = await fetch(`${baseUrl}/BondageClub/`);
    assertEquals(indexRes.status, 200);
    const html = await indexRes.text();
    assertEquals(html.includes("window.CommonGetServer = getLocalServer;"), true);
    assertEquals(html.includes("window.bcModSdk.registerMod"), true);
    assertEquals(html.includes('<script src="/custom-scripts/test-mod.js"></script>'), true);

    // 4. ETag on static asset & 304 Not Modified
    const assetRes = await fetch(`${baseUrl}/BondageClub/Scripts/Game.js`);
    await assetRes.body?.cancel();
    assertEquals(assetRes.status, 200);
    const etag = assetRes.headers.get("ETag");
    assertNotEquals(etag, null);

    const cachedRes = await fetch(`${baseUrl}/BondageClub/Scripts/Game.js`, {
      headers: { "If-None-Match": etag! },
    });
    await cachedRes.body?.cancel();
    assertEquals(cachedRes.status, 304);

    // 5. Toast Icon alias: /Icons/info_circle.svg
    const iconRes = await fetch(`${baseUrl}/Icons/info_circle.svg`);
    await iconRes.body?.cancel();
    assertEquals(iconRes.status, 200);
    assertEquals(iconRes.headers.get("Content-Type")?.includes("svg"), true);

    // 6. Custom script served from /custom-scripts/*
    const modRes = await fetch(`${baseUrl}/custom-scripts/test-mod.js`);
    assertEquals(modRes.status, 200);
    assertEquals(await modRes.text(), "console.log('mod');");
  } finally {
    server.close();
    try {
      Deno.removeSync(tempClient, { recursive: true });
      Deno.removeSync(tempMods, { recursive: true });
    } catch {
      // Ignore
    }
  }
});

Deno.test("Logger - standard vs verbose levels", async () => {
  const { Logger } = await import("./utils/logger.ts");
  const testLogger = new Logger();

  assertEquals(testLogger.getLevel(), "standard");
  assertEquals(testLogger.isVerbose(), false);

  testLogger.setLevel("verbose");
  assertEquals(testLogger.getLevel(), "verbose");
  assertEquals(testLogger.isVerbose(), true);

  testLogger.setLevel("full");
  assertEquals(testLogger.getLevel(), "verbose");
  assertEquals(testLogger.isVerbose(), true);

  testLogger.setLevel("standard");
  assertEquals(testLogger.getLevel(), "standard");
  assertEquals(testLogger.isVerbose(), false);
});

function path_tempDb(): string {
  return Deno.makeTempFileSync({ prefix: "bc_test_", suffix: ".sqlite" });
}

function cleanupTempDb(dbPath: string): void {
  for (const suffix of ["", "-wal", "-shm"]) {
    try {
      Deno.removeSync(dbPath + suffix);
    } catch {
      // Ignore
    }
  }
}

interface EmittedEvent {
  target: string;
  event: string;
  payload: any;
}

function createMockSocket(id: string, ip = "127.0.0.1") {
  const events: EmittedEvent[] = [];
  const socket: any = {
    id,
    connected: true,
    handshake: { address: ip, headers: {} as Record<string, string> },
    conn: { remoteAddress: ip },
    joinedRooms: new Set<string>(),
    events,
    emit(event: string, payload: any) {
      events.push({ target: id, event, payload });
    },
    to(room: string) {
      return {
        emit(event: string, payload: any) {
          events.push({ target: room, event, payload });
        },
      };
    },
    join(room: string) {
      socket.joinedRooms.add(room);
    },
    leave(room: string) {
      socket.joinedRooms.delete(room);
    },
  };
  return socket;
}

function createMockIo() {
  const events: EmittedEvent[] = [];
  const io: any = {
    events,
    to(room: string) {
      return {
        emit(event: string, payload: any) {
          events.push({ target: room, event, payload });
        },
      };
    },
  };
  return io;
}

function makeAccount(
  memberNumber: number,
  accountName: string,
  name: string,
  socket: any
): Account {
  return {
    ID: socket.id,
    AccountName: accountName,
    MemberNumber: memberNumber,
    Name: name,
    Email: `${accountName.toLowerCase()}@test.com`,
    Password: "hash",
    Creation: 1000,
    LastLogin: 1000,
    Environment: "PROD",
    Socket: socket,
    Lovership: [],
    Ownership: null,
    Owner: "",
    ItemPermission: 2,
    FriendList: [],
    WhiteList: [],
    BlackList: [],
  };
}

function makeRoom(name: string, adminAccounts: Account[], overrides: Partial<Chatroom> = {}): Chatroom {
  const room: Chatroom = {
    ID: `room-${name}`,
    Name: name,
    Language: "EN",
    Description: "Test room",
    Background: "MainHall",
    Limit: 10,
    Visibility: ["All"],
    Access: ["All"],
    Private: false,
    Locked: false,
    Environment: "PROD",
    Space: "",
    Game: "",
    Creator: adminAccounts[0].Name,
    CreatorMemberNumber: adminAccounts[0].MemberNumber,
    Creation: 1000,
    Account: [...adminAccounts],
    Ban: [],
    BlockCategory: [],
    Whitelist: [],
    Admin: [adminAccounts[0].MemberNumber],
    ...overrides,
  };
  for (const a of room.Account) {
    a.ChatRoom = room;
  }
  return room;
}

Deno.test("AccountRepository.updateByMemberNumber succeeds without nested transaction error", () => {
  const tempDb = path_tempDb();
  const repo = new AccountRepository(tempDb);

  try {
    repo.insertAccount({
      MemberNumber: 42,
      AccountName: "BOB",
      Email: "bob@test.com",
      Password: "hash",
      Creation: 1000,
      LastLogin: 1000,
      Owner: "Alice",
      Ownership: { MemberNumber: 1, Name: "Alice", Stage: 1, Start: 1000 },
      Money: 200,
    });

    repo.updateByMemberNumber(42, { Owner: "", Ownership: null });

    const bob = repo.findByMemberNumber(42);
    assertNotEquals(bob, null);
    assertEquals(bob.Owner, "");
    assertEquals(bob.Ownership, null);
    assertEquals(bob.Money, 200);
  } finally {
    repo.close();
    cleanupTempDb(tempDb);
  }
});

Deno.test("applyDeltaMerge & AccountRepository support dot-notation $set safely", () => {
  const pollutedCheck = applyDeltaMerge(
    { ExtensionSettings: { Existing: 1 } },
    {
      "ExtensionSettings.BCX": { enabled: true },
      "__proto__.polluted": true,
      "ExtensionSettings.__proto__.polluted": true,
      "constructor.prototype.polluted": true,
      "Password.nested": "bad",
      "MemberNumber.nested": 999,
    }
  );

  assertEquals((pollutedCheck as any).polluted, undefined);
  assertEquals(({} as any).polluted, undefined);
  assertEquals(pollutedCheck.Password, undefined);
  assertEquals(pollutedCheck.MemberNumber, undefined);
  assertEquals(pollutedCheck.ExtensionSettings, {
    Existing: 1,
    BCX: { enabled: true },
  });

  const tempDb = path_tempDb();
  const repo = new AccountRepository(tempDb);
  try {
    repo.insertAccount({
      MemberNumber: 1,
      AccountName: "ALICE",
      Email: "",
      Password: "hash",
      Creation: 1000,
      LastLogin: 1000,
    });

    repo.updateByAccountName("ALICE", { "ExtensionSettings.BCX": { v: 1 } });
    repo.updateByAccountName("ALICE", { "ExtensionSettings.FBC": { v: 2 } });

    const alice = repo.findByAccountName("ALICE");
    assertEquals(alice.ExtensionSettings, {
      BCX: { v: 1 },
      FBC: { v: 2 },
    });
  } finally {
    repo.close();
    cleanupTempDb(tempDb);
  }
});

Deno.test("handleAccountUpdate strips dotted protected keys while persisting ExtensionSettings", () => {
  const tempDb = path_tempDb();
  const repo = new AccountRepository(tempDb);
  const state = new SessionState();

  try {
    const socket = createMockSocket("sock-1");
    const acc = makeAccount(1, "ALICE", "Alice", socket);
    acc.Ownership = { MemberNumber: 2, Name: "Owner", Stage: 0, Start: 1000 };
    acc.Difficulty = { Level: 1, LastChange: 1000 };
    repo.insertAccount(acc);
    state.accounts.push(acc);

    handleAccountUpdate(
      {
        "Ownership.Stage": 1,
        "Difficulty.Level": 3,
        "ExtensionSettings.__proto__.x": 1,
        "ExtensionSettings.MyMod": { active: true },
      },
      socket,
      state,
      repo,
      () => {}
    );

    const dbAcc = repo.findByAccountName("ALICE");
    assertEquals(dbAcc.Ownership.Stage, 0);
    assertEquals(dbAcc.Difficulty.Level, 1);
    assertEquals(dbAcc.ExtensionSettings, { MyMod: { active: true } });
  } finally {
    repo.close();
    cleanupTempDb(tempDb);
  }
});

Deno.test("handleAccountOwnership offline Release updates DB, notifies online target, and handles ReleaseFail", () => {
  const tempDb = path_tempDb();
  const repo = new AccountRepository(tempDb);
  const state = new SessionState();
  const io = createMockIo();

  try {
    const domSock = createMockSocket("dom-sock");
    const subSock = createMockSocket("sub-sock");
    const dom = makeAccount(1, "DOM", "Dom", domSock);
    const sub = makeAccount(2, "SUB", "Sub", subSock);
    sub.Owner = "Dom";
    sub.Ownership = { MemberNumber: 1, Name: "Dom", Stage: 1, Start: 1000 };

    const otherSock = createMockSocket("other-sock");
    const other = makeAccount(3, "OTHER", "Other", otherSock);

    repo.insertAccount(dom);
    repo.insertAccount(sub);
    repo.insertAccount(other);
    state.accounts.push(dom, sub, other);

    const domRoom = makeRoom("DomRoom", [dom]);
    const subRoom = makeRoom("SubRoom", [sub]);
    state.chatRooms.push(domRoom, subRoom);

    handleAccountOwnership(
      { MemberNumber: 2, Action: "Release" },
      domSock,
      state,
      repo,
      (r, s, c, t, tg, d) => chatRoomMessage(r, s, c, t, tg, d, io),
      (r, s, t) => chatRoomSyncCharacter(r, s, t)
    );

    const dbSub = repo.findByMemberNumber(2);
    assertEquals(dbSub.Owner, "");
    assertEquals(dbSub.Ownership, null);
    assertEquals(sub.Owner, "");
    assertEquals(sub.Ownership, null);
    assertEquals(
      domSock.events.some((e: EmittedEvent) => e.event === "ChatRoomMessage" && e.payload.Content === "ReleaseSuccess"),
      true
    );
    assertEquals(
      subSock.events.some((e: EmittedEvent) => e.event === "AccountOwnership" && e.payload.ClearOwnership === true),
      true
    );
    assertEquals(
      subSock.events.some((e: EmittedEvent) => e.event === "ChatRoomMessage" && e.payload.Content === "ReleaseByOwner"),
      true
    );
    assertEquals(
      subSock.events.some((e: EmittedEvent) => e.event === "ChatRoomSyncCharacter"),
      true
    );

    // Releasing someone not owned should emit ReleaseFail
    handleAccountOwnership(
      { MemberNumber: 3, Action: "Release" },
      domSock,
      state,
      repo,
      (r, s, c, t, tg, d) => chatRoomMessage(r, s, c, t, tg, d, io),
      (r, s, t) => chatRoomSyncCharacter(r, s, t)
    );
    assertEquals(
      domSock.events.some((e: EmittedEvent) => e.event === "ChatRoomMessage" && e.payload.Content === "ReleaseFail"),
      true
    );
  } finally {
    repo.close();
    cleanupTempDb(tempDb);
  }
});

Deno.test("handleAccountLovership completes full 6-step lifecycle and breakup", () => {
  const tempDb = path_tempDb();
  const repo = new AccountRepository(tempDb);
  const state = new SessionState();
  const io = createMockIo();

  try {
    const sockA = createMockSocket("sock-a");
    const sockB = createMockSocket("sock-b");
    const accA = makeAccount(1, "ALICE", "Alice", sockA);
    const accB = makeAccount(2, "BOB", "Bob", sockB);

    repo.insertAccount(accA);
    repo.insertAccount(accB);
    state.accounts.push(accA, accB);
    const room = makeRoom("LoveRoom", [accA, accB]);
    state.chatRooms.push(room);

    const callLovership = (sock: any, payload: any) =>
      handleAccountLovership(
        payload,
        sock,
        state,
        repo,
        (r, s, c, t, tg, d) => chatRoomMessage(r, s, c, t, tg, d, io),
        (r, s, t) => chatRoomSyncCharacter(r, s, t)
      );

    // Step 1: A proposes dating to B
    callLovership(sockA, { MemberNumber: 2, Action: "Propose" });
    assertEquals(accB.Lovership[0]?.BeginDatingOfferedByMemberNumber, 1);

    // Step 2: B accepts dating
    callLovership(sockB, { MemberNumber: 1, Action: "Accept" });
    assertEquals(accA.Lovership[0]?.Stage, 0);
    assertEquals(accB.Lovership[0]?.Stage, 0);
    assertEquals(repo.findByMemberNumber(1).Lovership[0].Stage, 0);
    assertEquals(repo.findByMemberNumber(2).Lovership[0].Stage, 0);

    // Advance past LovershipDelay (7 days)
    const pastStart = Date.now() - LovershipDelay - 1000;
    accA.Lovership[0].Start = pastStart;
    accB.Lovership[0].Start = pastStart;

    // Step 3: Check CanOfferBeginEngagement then propose engagement
    callLovership(sockA, { MemberNumber: 2 });
    assertEquals(
      sockA.events.some((e: EmittedEvent) => e.event === "AccountLovership" && e.payload.Result === "CanOfferBeginEngagement"),
      true
    );
    callLovership(sockA, { MemberNumber: 2, Action: "Propose" });
    assertEquals(accB.Lovership[0]?.BeginEngagementOfferedByMemberNumber, 1);

    // Step 4: B accepts engagement
    callLovership(sockB, { MemberNumber: 1, Action: "Accept" });
    assertEquals(accA.Lovership[0]?.Stage, 1);
    assertEquals(accB.Lovership[0]?.Stage, 1);
    assertEquals(repo.findByMemberNumber(1).Lovership[0].Stage, 1);

    // Advance past LovershipDelay again
    accA.Lovership[0].Start = Date.now() - LovershipDelay - 1000;
    accB.Lovership[0].Start = Date.now() - LovershipDelay - 1000;

    // Step 5: Check CanOfferBeginWedding then propose wedding
    callLovership(sockA, { MemberNumber: 2 });
    assertEquals(
      sockA.events.some((e: EmittedEvent) => e.event === "AccountLovership" && e.payload.Result === "CanOfferBeginWedding"),
      true
    );
    callLovership(sockA, { MemberNumber: 2, Action: "Propose" });
    assertEquals(accB.Lovership[0]?.BeginWeddingOfferedByMemberNumber, 1);

    // Step 6: B accepts wedding
    callLovership(sockB, { MemberNumber: 1, Action: "Accept" });
    assertEquals(accA.Lovership[0]?.Stage, 2);
    assertEquals(accB.Lovership[0]?.Stage, 2);
    assertEquals(repo.findByMemberNumber(1).Lovership[0].Stage, 2);
    assertEquals(repo.findByMemberNumber(2).Lovership[0].Stage, 2);

    // Breakup after delay
    accA.Lovership[0].Start = Date.now() - LovershipDelay - 1000;
    callLovership(sockA, { MemberNumber: 2, Action: "Break" });
    assertEquals(accA.Lovership.length, 0);
    assertEquals(accB.Lovership.length, 0);
    assertEquals(repo.findByMemberNumber(1).Lovership.length, 0);
    assertEquals(repo.findByMemberNumber(2).Lovership.length, 0);
  } finally {
    repo.close();
    cleanupTempDb(tempDb);
  }
});

Deno.test("handleChatRoomSearch enforces strict Space and Language matching", () => {
  const state = new SessionState();
  const sock = createMockSocket("sock-1");
  const acc = makeAccount(1, "ALICE", "Alice", sock);
  state.accounts.push(acc);

  const publicEn = makeRoom("PublicEN", [makeAccount(2, "U2", "U2", createMockSocket("s2"))], {
    Space: "",
    Language: "EN",
  });
  const noLang = makeRoom("NoLang", [makeAccount(3, "U3", "U3", createMockSocket("s3"))], {
    Space: "",
    Language: undefined,
  });
  const asylumRoom = makeRoom("AsylumRoom", [makeAccount(4, "U4", "U4", createMockSocket("s4"))], {
    Space: "Asylum",
    Language: "EN",
  });
  state.chatRooms.push(publicEn, noLang, asylumRoom);

  // Empty Space array -> 0 rooms
  sock.events.length = 0;
  handleChatRoomSearch({ Query: "", Space: [] }, sock, state);
  assertEquals(sock.events[0].event, "ChatRoomSearchResult");
  assertEquals(sock.events[0].payload.length, 0);

  // Missing Space -> 0 rooms
  sock.events.length = 0;
  handleChatRoomSearch({ Query: "" }, sock, state);
  assertEquals(sock.events[0].payload.length, 0);

  // Space: "" -> matches only public Space: "" rooms (excludes Asylum)
  sock.events.length = 0;
  handleChatRoomSearch({ Query: "", Space: "" }, sock, state);
  assertEquals(sock.events[0].payload.map((r: any) => r.Name).sort(), ["NoLang", "PublicEN"]);

  // Language filter -> excludes rooms with undefined/empty Language
  sock.events.length = 0;
  handleChatRoomSearch({ Query: "", Space: "", Language: "EN" }, sock, state);
  assertEquals(sock.events[0].payload.map((r: any) => r.Name), ["PublicEN"]);
});

Deno.test("handleChatRoomAdmin syncs Visibility/Access, validates Room, and broadcasts Move/Whitelist messages", () => {
  const state = new SessionState();
  const io = createMockIo();
  const sockA = createMockSocket("sock-a");
  const sockB = createMockSocket("sock-b");
  const accA = makeAccount(1, "ALICE", "Alice", sockA);
  const accB = makeAccount(2, "BOB", "Bob", sockB);
  state.accounts.push(accA, accB);

  const room = makeRoom("AdminRoom", [accA, accB]);
  state.chatRooms.push(room);

  // Invalid Room payload emits InvalidRoomData
  handleChatRoomAdmin({ MemberNumber: 0, Action: "Update", Room: null }, sockA, state, io);
  assertEquals(sockA.events.pop()?.payload, "InvalidRoomData");

  // Update with Visibility/Access syncs Private/Locked
  handleChatRoomAdmin(
    {
      MemberNumber: 0,
      Action: "Update",
      Room: {
        Name: "AdminRoom",
        Description: "Updated",
        Background: "MainHall",
        Admin: [1],
        Ban: [],
        Whitelist: [],
        Visibility: ["Admin"],
        Access: ["Admin", "Whitelist"],
        Limit: 10,
      },
    },
    sockA,
    state,
    io
  );
  assertEquals(sockA.events.pop()?.payload, "Updated");
  assertEquals(room.Private, true);
  assertEquals(room.Locked, true);

  // Update with old Private: false / Locked: false syncs Visibility/Access to ["All"]
  handleChatRoomAdmin(
    {
      MemberNumber: 0,
      Action: "Update",
      Room: {
        Name: "AdminRoom",
        Description: "PublicAgain",
        Background: "MainHall",
        Admin: [1],
        Ban: [],
        Private: false,
        Locked: false,
        Limit: 10,
      },
    },
    sockA,
    state,
    io
  );
  assertEquals(room.Visibility, ["All"]);
  assertEquals(room.Access, ["All"]);

  // MoveLeft without Publish does not emit ServerMoveLeft
  io.events.length = 0;
  handleChatRoomAdmin({ MemberNumber: 2, Action: "MoveLeft", Publish: false }, sockA, state, io);
  assertEquals(
    io.events.some((e: EmittedEvent) => e.event === "ChatRoomMessage" && e.payload.Content === "ServerMoveLeft"),
    false
  );
  assertEquals(room.Account.map((a) => a.MemberNumber), [2, 1]);

  // MoveRight with Publish: true emits ServerMoveRight
  io.events.length = 0;
  handleChatRoomAdmin({ MemberNumber: 2, Action: "MoveRight", Publish: true }, sockA, state, io);
  assertEquals(
    io.events.some((e: EmittedEvent) => e.event === "ChatRoomMessage" && e.payload.Content === "ServerMoveRight"),
    true
  );
  assertEquals(room.Account.map((a) => a.MemberNumber), [1, 2]);

  // MoveLeft with Publish: true emits ServerMoveLeft
  io.events.length = 0;
  handleChatRoomAdmin({ MemberNumber: 2, Action: "MoveLeft", Publish: true }, sockA, state, io);
  assertEquals(
    io.events.some((e: EmittedEvent) => e.event === "ChatRoomMessage" && e.payload.Content === "ServerMoveLeft"),
    true
  );

  // In-room Whitelist & Unwhitelist emit ServerRoomWhitelist / ServerRoomUnwhitelist
  io.events.length = 0;
  handleChatRoomAdmin({ MemberNumber: 2, Action: "Whitelist" }, sockA, state, io);
  assertEquals(
    io.events.some((e: EmittedEvent) => e.event === "ChatRoomMessage" && e.payload.Content === "ServerRoomWhitelist"),
    true
  );

  io.events.length = 0;
  handleChatRoomAdmin({ MemberNumber: 2, Action: "Unwhitelist" }, sockA, state, io);
  assertEquals(
    io.events.some((e: EmittedEvent) => e.event === "ChatRoomMessage" && e.payload.Content === "ServerRoomUnwhitelist"),
    true
  );
});

Deno.test("Auth: AccountCreate purges sensitive fields, enforces IP limits, and PasswordResetProcess validates & updates async", async () => {
  const tempDb = path_tempDb();
  const repo = new AccountRepository(tempDb);
  const state = new SessionState();
  const { config } = loadConfig();
  const testConfig = { ...config, maxIpAccountPerHour: 2, maxIpAccountPerDay: 2 };

  try {
    const sock1 = createMockSocket("s1", "10.0.0.5");
    await handleAccountCreate(
      { Name: "Alice", AccountName: "AliceAcc", Password: "Password1", Email: "alice@test.com" },
      sock1,
      state,
      repo,
      testConfig,
      () => {},
      () => {}
    );

    assertEquals(sock1.events[0].event, "CreationResponse");
    assertEquals(sock1.events[0].payload.ServerAnswer, "AccountCreated");
    assertEquals(state.accounts.length, 1);
    assertEquals(state.accounts[0].Password, undefined);
    assertEquals(state.accounts[0].Email, undefined);

    const sock2 = createMockSocket("s2", "10.0.0.5");
    await handleAccountCreate(
      { Name: "Bob", AccountName: "BobAcc", Password: "Password1", Email: "" },
      sock2,
      state,
      repo,
      testConfig,
      () => {},
      () => {}
    );
    assertEquals(sock2.events[0].payload.ServerAnswer, "AccountCreated");

    // 3rd creation from same IP exceeds hourly/daily limit
    const sock3 = createMockSocket("s3", "10.0.0.5");
    await handleAccountCreate(
      { Name: "Carol", AccountName: "CarolAcc", Password: "Password1", Email: "" },
      sock3,
      state,
      repo,
      testConfig,
      () => {},
      () => {}
    );
    assertEquals(sock3.events[0].payload, "New accounts per day exceeded");

    // Password reset request + invalid password validation + valid single-use reset
    handlePasswordReset("alice@test.com", sock1, state, repo);
    assertEquals(sock1.events.some((e: EmittedEvent) => e.event === "PasswordResetResponse" && e.payload === "EmailSent"), true);
    assertEquals(state.passwordResetProgress.length, 1);
    const resetCode = state.passwordResetProgress[0].ResetNumber;

    // Reject invalid new password (contains '!' which fails ServerAccountPasswordRegex)
    await handlePasswordResetProcess(
      { AccountName: "AliceAcc", ResetNumber: resetCode, NewPassword: "bad!" },
      sock1,
      state,
      repo
    );
    assertEquals(sock1.events[sock1.events.length - 1].payload, "InvalidPasswordResetInfo");
    assertEquals(state.passwordResetProgress.length, 1);

    // Valid reset succeeds and consumes token
    await handlePasswordResetProcess(
      { AccountName: "AliceAcc", ResetNumber: resetCode, NewPassword: "NewPass2" },
      sock1,
      state,
      repo
    );
    assertEquals(sock1.events[sock1.events.length - 1].payload, "PasswordResetSuccessful");
    assertEquals(state.passwordResetProgress.length, 0);

    const updatedDb = repo.findByAccountName("ALICEACC");
    assertEquals(await bcrypt.compare("NEWPASS2", updatedDb.Password), true);

    // Reusing consumed token fails
    await handlePasswordResetProcess(
      { AccountName: "AliceAcc", ResetNumber: resetCode, NewPassword: "NewPass3" },
      sock1,
      state,
      repo
    );
    assertEquals(sock1.events[sock1.events.length - 1].payload, "InvalidPasswordResetInfo");
  } finally {
    repo.close();
    cleanupTempDb(tempDb);
  }
});

Deno.test("isPathInside rejects sibling prefix paths and allows nested files", () => {
  const root = path.resolve("./custom-scripts");
  const sibling = path.resolve("./custom-scripts-evil/a.js");
  const parent = path.resolve("./other.js");
  const valid = path.resolve("./custom-scripts/my-mod.js");
  const dotfile = path.resolve("./custom-scripts/..dotfile.js");

  assertEquals(isPathInside(sibling, root), false);
  assertEquals(isPathInside(parent, root), false);
  assertEquals(isPathInside(valid, root), true);
  assertEquals(isPathInside(dotfile, root), true);
  assertEquals(isPathInside(root, root), true);
});
