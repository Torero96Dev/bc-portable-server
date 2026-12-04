// Server type definitions for Bondage Club Portable Server
import type { Socket } from "socket.io";

export type ServerSocket = Socket;

export interface Lovership {
  MemberNumber?: number;
  Name?: string;
  Start?: number;
  Stage?: number; // 0: Dating, 1: Engaged, 2: Married
  BeginDatingOfferedByMemberNumber?: number;
  BeginEngagementOfferedByMemberNumber?: number;
  BeginWeddingOfferedByMemberNumber?: number;
}

export interface Ownership {
  MemberNumber?: number;
  Name?: string;
  Start?: number;
  Stage?: number; // 0: Trial, 1: Collared
  Notes?: string;
  StartTrialOfferedByMemberNumber?: number;
  EndTrialOfferedByMemberNumber?: number;
}

export interface Difficulty {
  Level: 0 | 1 | 2 | 3;
  LastChange: number;
}

export interface Account {
  ID: string;
  AccountName: string;
  MemberNumber: number;
  Name: string;
  Email?: string;
  Password?: string;
  Money?: number;
  Creation: number;
  LastLogin: number;
  Environment: string;
  Socket: ServerSocket;
  ChatRoom?: Chatroom;
  Ownership?: Ownership | null;
  Lovership: Lovership[];
  Difficulty?: Difficulty;
  ItemPermission?: number;
  FriendList?: number[];
  WhiteList?: number[];
  BlackList?: number[];
  GhostList?: number[];
  ArousalSettings?: any;
  OnlineSharedSettings?: any;
  Game?: any;
  MapData?: any;
  LabelColor?: string;
  Nickname?: string | null;
  Title?: string;
  Description?: string;
  Appearance?: any[];
  ActivePose?: string[];
  Reputation?: any[];
  BlockItems?: any[];
  LimitedItems?: any[];
  FavoriteItems?: any[];
  InventoryData?: any;
  Crafting?: any;
  DelayedAppearanceUpdate?: any;
  DelayedSkillUpdate?: any;
  DelayedGameUpdate?: any;
  Owner?: string;
  AssetFamily?: string;
  Log?: any;
  Skill?: any;
  Wardrobe?: any;
  WardrobeCharacterNames?: any;
  ChatSettings?: any;
  VisualSettings?: any;
  AudioSettings?: any;
  GameplaySettings?: any;
  HiddenItems?: any;
}

export interface Chatroom {
  ID: string;
  Name: string;
  Language?: string;
  Description?: string;
  Background?: string;
  Custom?: any;
  Limit: number;
  Visibility?: string[];
  Access?: string[];
  Private: boolean;
  Locked: boolean;
  MapData?: any;
  Environment: string;
  Space: string;
  Game: string;
  Creator: string;
  CreatorMemberNumber: number;
  Creation: number;
  Account: Account[];
  Ban: number[];
  BlockCategory: string[];
  Whitelist: number[];
  Admin: number[];
}

export interface DbAccountRow {
  MemberNumber: number;
  AccountName: string;
  Email: string | null;
  Password: string;
  Creation: number;
  LastLogin: number;
  Data: string; // JSON payload
}

