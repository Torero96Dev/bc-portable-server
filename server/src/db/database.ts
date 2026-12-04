import { DatabaseSync } from "node:sqlite";
import type { DbAccountRow } from "../types.ts";
import { CommonIsObject, DANGEROUS_KEYS } from "../utils/validation.ts";

const NON_JSON_KEYS = new Set([
  "ID",
  "Socket",
  "ChatRoom",
  "Environment",
  "DelayedAppearanceUpdate",
  "DelayedSkillUpdate",
  "DelayedGameUpdate",
  "_id",
  "Password",
  "Email",
  "MemberNumber",
  "AccountName",
  "Creation",
  "LastLogin",
]);

/**
 * Applies MongoDB `$set` delta semantics (including dot-notation nested updates)
 * onto an account JSON object while blocking dangerous keys and non-JSON fields.
 */
export function applyDeltaMerge(
  currentData: Record<string, any>,
  delta: Record<string, any>
): Record<string, any> {
  const merged: Record<string, any> = { ...currentData };

  for (const [key, value] of Object.entries(delta)) {
    if (!key.includes(".")) {
      if (DANGEROUS_KEYS.has(key) || NON_JSON_KEYS.has(key)) continue;
      merged[key] = value;
      continue;
    }

    const parts = key.split(".");
    if (parts.some((p) => !p || DANGEROUS_KEYS.has(p)) || NON_JSON_KEYS.has(parts[0])) {
      continue;
    }

    let cursor: Record<string, any> = merged;
    for (let i = 0; i < parts.length - 1; i++) {
      const part = parts[i];
      const existing = Object.prototype.hasOwnProperty.call(cursor, part) ? cursor[part] : undefined;
      cursor[part] = CommonIsObject(existing) ? { ...existing } : {};
      cursor = cursor[part];
    }
    cursor[parts[parts.length - 1]] = value;
  }

  return merged;
}

/**
 * Strips non-persisted runtime properties from an object
 * before saving it to the database JSON column.
 */
export function toDatabaseJson(obj: any): Record<string, any> {
  if (!obj || typeof obj !== "object" || Array.isArray(obj)) return {};

  const copy = { ...obj };

  // Runtime socket & room references
  delete copy.ID;
  delete copy.Socket;
  delete copy.ChatRoom;
  delete copy.Environment;

  // Delayed update buffers
  delete copy.DelayedAppearanceUpdate;
  delete copy.DelayedSkillUpdate;
  delete copy.DelayedGameUpdate;

  // MongoDB legacy artifacts
  delete copy._id;

  // Columns stored separately in SQLite
  delete copy.Password;
  delete copy.Email;
  delete copy.MemberNumber;
  delete copy.AccountName;
  delete copy.Creation;
  delete copy.LastLogin;

  return copy;
}

export class AccountRepository {
  private db: DatabaseSync;

  constructor(dbPath: string) {
    this.db = new DatabaseSync(dbPath);
    this.initSchema();
  }

  private initSchema() {
    this.db.exec("PRAGMA journal_mode = WAL;");
    this.db.exec("PRAGMA synchronous = NORMAL;");
    this.db.exec("PRAGMA busy_timeout = 5000;");

    this.db.exec(`
      CREATE TABLE IF NOT EXISTS Accounts (
        MemberNumber INTEGER PRIMARY KEY,
        AccountName TEXT UNIQUE NOT NULL COLLATE NOCASE,
        Email TEXT COLLATE NOCASE,
        Password TEXT NOT NULL,
        Creation INTEGER NOT NULL,
        LastLogin INTEGER NOT NULL,
        Data TEXT NOT NULL
      );

      CREATE INDEX IF NOT EXISTS idx_accounts_email ON Accounts(Email);
    `);
  }

  /**
   * Transaction wrapper around synchronous operations.
   */
  public withTransaction<T>(fn: () => T): T {
    this.db.exec("BEGIN IMMEDIATE;");
    try {
      const result = fn();
      this.db.exec("COMMIT;");
      return result;
    } catch (err) {
      this.db.exec("ROLLBACK;");
      throw err;
    }
  }

  public getNextMemberNumber(): number {
    const stmt = this.db.prepare(
      "SELECT COALESCE(MAX(MemberNumber), 0) + 1 AS nextNum FROM Accounts;"
    );
    const row = stmt.get() as { nextNum: number } | undefined;
    return row ? Number(row.nextNum) : 1;
  }

  public findByAccountName(name: string): any | null {
    if (!name) return null;
    const stmt = this.db.prepare(
      "SELECT * FROM Accounts WHERE AccountName = ? COLLATE NOCASE LIMIT 1;"
    );
    const row = stmt.get(name.trim().toUpperCase()) as unknown as DbAccountRow | undefined;
    if (!row) return null;
    return this.hydrateAccount(row);
  }

  public findByMemberNumber(memberNumber: number): any | null {
    if (!memberNumber) return null;
    const stmt = this.db.prepare(
      "SELECT * FROM Accounts WHERE MemberNumber = ? LIMIT 1;"
    );
    const row = stmt.get(memberNumber) as unknown as DbAccountRow | undefined;
    if (!row) return null;
    return this.hydrateAccount(row);
  }

  public findByEmail(email: string): any[] {
    if (!email) return [];
    const stmt = this.db.prepare(
      "SELECT * FROM Accounts WHERE Email = ? COLLATE NOCASE AND Email != '';"
    );
    const rows = stmt.all(email.trim()) as unknown as DbAccountRow[];
    return rows.map((r) => this.hydrateAccount(r));
  }

  public insertAccount(account: any): void {
    const dataJson = JSON.stringify(toDatabaseJson(account));
    const stmt = this.db.prepare(`
      INSERT INTO Accounts (MemberNumber, AccountName, Email, Password, Creation, LastLogin, Data)
      VALUES (?, ?, ?, ?, ?, ?, ?);
    `);

    stmt.run(
      account.MemberNumber,
      account.AccountName.toUpperCase(),
      account.Email || "",
      account.Password,
      account.Creation || Date.now(),
      account.LastLogin || Date.now(),
      dataJson
    );
  }

  /**
   * Implements MongoDB's { $set: delta } merge semantics synchronously in SQLite.
   */
  public updateByAccountName(accountName: string, delta: Record<string, any>): void {
    if (!accountName || !delta || typeof delta !== "object") return;

    this.withTransaction(() => {
      this.updateByAccountNameInternal(accountName, delta);
    });
  }

  /**
   * Implements MongoDB's { $set: delta } keyed by MemberNumber.
   */
  public updateByMemberNumber(memberNumber: number, delta: Record<string, any>): void {
    if (!memberNumber || !delta || typeof delta !== "object") return;

    this.withTransaction(() => {
      const selectStmt = this.db.prepare(
        "SELECT * FROM Accounts WHERE MemberNumber = ? LIMIT 1;"
      );
      const row = selectStmt.get(memberNumber) as unknown as DbAccountRow | undefined;
      if (!row) return;

      this.updateByAccountNameInternal(row.AccountName, delta);
    });
  }

  private updateByAccountNameInternal(accountName: string, delta: Record<string, any>): void {
    const normalizedName = accountName.trim().toUpperCase();
    const selectStmt = this.db.prepare(
      "SELECT * FROM Accounts WHERE AccountName = ? COLLATE NOCASE LIMIT 1;"
    );
    const row = selectStmt.get(normalizedName) as unknown as DbAccountRow | undefined;
    if (!row) return;

    let currentData: Record<string, any> = {};
    try {
      currentData = JSON.parse(row.Data || "{}");
    } catch {
      currentData = {};
    }

    // Check for updates to dedicated columns
    let newPassword = row.Password;
    let newEmail = row.Email;
    let newLastLogin = row.LastLogin;
    let newMemberNumber = row.MemberNumber;

    if (delta.Password != null) newPassword = String(delta.Password);
    if (delta.Email != null) newEmail = String(delta.Email);
    if (delta.LastLogin != null) newLastLogin = Number(delta.LastLogin);
    if (delta.MemberNumber != null) newMemberNumber = Number(delta.MemberNumber);

    // Merge remaining non-runtime fields (including dot-notation keys) into Data
    const mergedData = applyDeltaMerge(currentData, delta);

    const updateStmt = this.db.prepare(`
      UPDATE Accounts
      SET Password = ?, Email = ?, LastLogin = ?, MemberNumber = ?, Data = ?
      WHERE AccountName = ? COLLATE NOCASE;
    `);

    updateStmt.run(
      newPassword,
      newEmail,
      newLastLogin,
      newMemberNumber,
      JSON.stringify(mergedData),
      normalizedName
    );
  }

  public close(): void {
    try {
      this.db.close();
    } catch {
      // Ignore
    }
  }

  private hydrateAccount(row: DbAccountRow): any {
    let data: Record<string, any> = {};
    try {
      data = JSON.parse(row.Data || "{}");
    } catch {
      data = {};
    }

    return {
      ...data,
      MemberNumber: Number(row.MemberNumber),
      AccountName: row.AccountName,
      Email: row.Email || "",
      Password: row.Password,
      Creation: Number(row.Creation),
      LastLogin: Number(row.LastLogin),
    };
  }
}
