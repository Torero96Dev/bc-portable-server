export type LogLevel = "standard" | "verbose";

export class Logger {
  private level: LogLevel = "standard";

  public setLevel(level: string | undefined): void {
    const norm = (level || "").toLowerCase().trim();
    if (norm === "verbose" || norm === "full" || norm === "all" || norm === "debug" || norm === "true" || norm === "1") {
      this.level = "verbose";
    } else {
      this.level = "standard";
    }
  }

  public getLevel(): LogLevel {
    return this.level;
  }

  public isVerbose(): boolean {
    return this.level === "verbose";
  }

  /**
   * Default / standard logging: Matches the original BC-Server's active console.log calls.
   * Includes: account creation, email changes, password reset generation & updates,
   * rate-limiting/abuse blocks, fatal errors, and graceful shutdown.
   */
  public info(category: string, message: string): void {
    console.log(`[${category}] ${message}`);
  }

  public warn(category: string, message: string): void {
    console.warn(`[${category}] ${message}`);
  }

  public error(category: string, message: string): void {
    console.error(`[${category}] ${message}`);
  }

  /**
   * Verbose / full logging: Enables events that the original BC-Server had commented out
   * (logins, disconnects, chatroom create/destroy/join/leave, in-memory appearance/skill/game caching,
   * and background delayed update sweeps).
   */
  public verbose(category: string, message: string): void {
    if (this.level === "verbose") {
      console.log(`[${category}] ${message}`);
    }
  }
}

export const logger = new Logger();

