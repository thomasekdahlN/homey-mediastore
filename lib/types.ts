export enum SettingsKeys {
  /** Registry: maps a (possibly nested) folder path to its retention config. */
  Folders = 'folders',
  /** Set once the default starter folders have been created, so they are never re-created after a user deletes them. */
  DefaultFoldersSeeded = 'defaultFoldersSeeded',
}

export const APP_ID = 'com.ekdahl.mediastore';

export const USERDATA_PATH = '/userdata';

/** Maximum nesting depth for a folder path (e.g. a/b/c/d). */
export const MAX_FOLDER_DEPTH = 4;

export const IMAGE_EXTENSIONS = ['jpg', 'jpeg', 'png', 'gif', 'webp', 'bmp'];

export const TEXT_FORMATS = ['txt', 'log', 'json', 'csv'];

export interface FolderRetention {
  /** Delete files older than this many days. 0 = keep forever. */
  maxAgeDays: number;
  /** Keep only the newest N files. 0 = unlimited. */
  maxCount: number;
  /** Delete oldest files until the folder is under this size (MB). 0 = unlimited. */
  maxTotalMB: number;
  /** Delete oldest files when device storage used reaches this percentage. 0 = disabled. */
  lowStoragePercent: number;
}

export const DEFAULT_RETENTION: FolderRetention = {
  maxAgeDays: 0,
  maxCount: 0,
  maxTotalMB: 0,
  lowStoragePercent: 0,
};

/** The folder registry: folder path -> retention config. */
export type FolderSettingsMap = Record<string, FolderRetention>;

export interface FileInfo {
  filename: string;
  path: string;
  relPath: string;
  size: number;
  created: string;
  isImage: boolean;
}

/** Lightweight image metadata sent to dashboard widgets (no pixel data). */
export interface WidgetImage {
  filename: string;
  /** Optional caption parsed from the filename (e.g. "motion"); empty when none. */
  label: string;
  /** File modification time, ISO 8601. */
  created: string;
}

export interface FolderOverview {
  folder: string;
  count: number;
  newest: string | null;
  totalSize: number;
}

export interface StorageStats {
  totalBytes: number;
  freeBytes: number;
  usedBytes: number;
  usedPercent: number;
}

export interface SaveResult {
  filename: string;
  path: string;
  relPath: string;
  label: string;
}

export interface FolderRetentionResult {
  folder: string;
  deleted: number;
  reasons: string[];
}

export interface RetentionResult {
  folders: FolderRetentionResult[];
  totalDeleted: number;
  storageLow: boolean;
  usedPercent: number | null;
}
