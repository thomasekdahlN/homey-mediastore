import { MediaStore } from './MediaStore';
import {
  FolderRetention, FolderRetentionResult, RetentionResult,
} from './types';

interface SettingsLike {
  get(key: string): unknown;
  set(key: string, value: unknown): void;
}
interface HomeyLike {
  settings: SettingsLike;
}

const DAY_MS = 24 * 60 * 60 * 1000;
const MB = 1024 * 1024;

export class Retention {
  private homey: HomeyLike;

  private store: MediaStore;

  private log: (...args: unknown[]) => void;

  constructor(homey: HomeyLike, store: MediaStore, log: (...args: unknown[]) => void = () => { }) {
    this.homey = homey;
    this.store = store;
    this.log = log;
  }

  getFolderSettings(folder: string): FolderRetention {
    return this.store.getFolderRetention(folder);
  }

  setFolderSettings(folder: string, retention: FolderRetention): void {
    this.store.setFolderRetention(folder, retention);
  }

  async runRetention(): Promise<RetentionResult> {
    const folders = this.store.listRegisteredFolders();
    const results: FolderRetentionResult[] = [];
    let storageLow = false;

    for (const folder of folders) {
      const settings = this.getFolderSettings(folder);
      const reasons: string[] = [];
      let deleted = 0;

      const byAge = await this.applyMaxAge(folder, settings.maxAgeDays);
      if (byAge > 0) { deleted += byAge; reasons.push('age'); }

      const byCount = await this.applyMaxCount(folder, settings.maxCount);
      if (byCount > 0) { deleted += byCount; reasons.push('count'); }

      const bySize = await this.applyMaxTotalSize(folder, settings.maxTotalMB);
      if (bySize > 0) { deleted += bySize; reasons.push('size'); }

      const low = await this.applyLowStorage(folder, settings.lowStoragePercent);
      if (low.triggered) storageLow = true;
      if (low.deleted > 0) { deleted += low.deleted; reasons.push('low storage'); }

      if (deleted > 0) results.push({ folder, deleted, reasons });
    }

    const stats = await this.store.getStorageStats();
    const totalDeleted = results.reduce((sum, r) => sum + r.deleted, 0);
    if (totalDeleted > 0 || storageLow) {
      this.log('Retention run:', { totalDeleted, storageLow });
    }
    return {
      folders: results,
      totalDeleted,
      storageLow,
      usedPercent: stats ? stats.usedPercent : null,
    };
  }

  private async applyMaxAge(folder: string, maxAgeDays: number): Promise<number> {
    if (!maxAgeDays || maxAgeDays <= 0) return 0;
    const cutoff = Date.now() - maxAgeDays * DAY_MS;
    const files = await this.store.listFiles(folder);
    let deleted = 0;
    for (const file of files) {
      if (new Date(file.created).getTime() < cutoff) {
        if (await this.store.deleteFile(folder, file.filename)) deleted += 1;
      }
    }
    return deleted;
  }

  private async applyMaxCount(folder: string, maxCount: number): Promise<number> {
    if (!maxCount || maxCount <= 0) return 0;
    // listFiles is newest-first; keep the first maxCount, delete the rest.
    const files = await this.store.listFiles(folder);
    if (files.length <= maxCount) return 0;
    let deleted = 0;
    for (const file of files.slice(maxCount)) {
      if (await this.store.deleteFile(folder, file.filename)) deleted += 1;
    }
    return deleted;
  }

  private async applyMaxTotalSize(folder: string, maxTotalMB: number): Promise<number> {
    if (!maxTotalMB || maxTotalMB <= 0) return 0;
    const cap = maxTotalMB * MB;
    // Oldest first (ascending) so the newest files are kept.
    const files = (await this.store.listFiles(folder)).reverse();
    let total = files.reduce((sum, f) => sum + f.size, 0);
    let deleted = 0;
    for (const file of files) {
      if (total <= cap) break;
      if (await this.store.deleteFile(folder, file.filename)) {
        total -= file.size;
        deleted += 1;
      }
    }
    return deleted;
  }

  private async applyLowStorage(folder: string, percent: number): Promise<{ deleted: number; triggered: boolean }> {
    if (!percent || percent <= 0) return { deleted: 0, triggered: false };
    let stats = await this.store.getStorageStats();
    if (!stats) return { deleted: 0, triggered: false };
    if (stats.usedPercent < percent) return { deleted: 0, triggered: false };
    let deleted = 0;
    // Oldest first (filenames are timestamp-prefixed, so ascending = oldest first).
    const files = (await this.store.listFiles(folder)).reverse();
    while (stats && stats.usedPercent >= percent && files.length > 0) {
      const file = files.shift();
      if (!file) break;
      if (await this.store.deleteFile(folder, file.filename)) deleted += 1;
      stats = await this.store.getStorageStats();
    }
    return { deleted, triggered: true };
  }
}
