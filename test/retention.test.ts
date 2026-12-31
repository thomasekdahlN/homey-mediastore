import {
  describe, it, expect, beforeEach, afterEach, vi,
} from 'vitest';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { createMockHomey } from './helpers/mockHomey';
import { MediaStore } from '../lib/MediaStore';
import { Retention } from '../lib/Retention';

const MB = 1024 * 1024;

describe('Retention', () => {
  let tmp: string;
  let store: MediaStore;
  let retention: Retention;

  beforeEach(() => {
    tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'retention-'));
    const homey = createMockHomey();
    store = new MediaStore(homey as never, tmp);
    retention = new Retention(homey as never, store);
  });

  afterEach(() => {
    fs.rmSync(tmp, { recursive: true, force: true });
  });

  it('persists and reads per-folder settings with clamping', () => {
    retention.setFolderSettings('logs', {
      maxAgeDays: -5, maxCount: -2, maxTotalMB: -1, lowStoragePercent: 150,
    });
    const s = retention.getFolderSettings('logs');
    expect(s.maxAgeDays).toBe(0);
    expect(s.maxCount).toBe(0);
    expect(s.maxTotalMB).toBe(0);
    expect(s.lowStoragePercent).toBe(100);
  });

  it('deletes files older than maxAgeDays', async () => {
    const old = await store.saveText('logs', 'old', 'txt');
    const fresh = await store.saveText('logs', 'fresh', 'txt');
    const threeDaysAgo = new Date(Date.now() - 3 * 24 * 60 * 60 * 1000);
    fs.utimesSync(old.path, threeDaysAgo, threeDaysAgo);

    retention.setFolderSettings('logs', {
      maxAgeDays: 1, maxCount: 0, maxTotalMB: 0, lowStoragePercent: 0,
    });
    const result = await retention.runRetention();

    expect(result.totalDeleted).toBe(1);
    expect(result.folders[0]).toMatchObject({ folder: 'logs', deleted: 1, reasons: ['age'] });
    const remaining = await store.listFiles('logs');
    expect(remaining.map((f) => f.filename)).toEqual([fresh.filename]);
  });

  it('keeps only the newest maxCount files', async () => {
    for (let i = 0; i < 4; i += 1) {
      const r = await store.saveText('cam', String(i), 'txt');
      const when = new Date(Date.now() - (4 - i) * 60 * 1000);
      fs.utimesSync(r.path, when, when);
    }
    retention.setFolderSettings('cam', {
      maxAgeDays: 0, maxCount: 2, maxTotalMB: 0, lowStoragePercent: 0,
    });
    const result = await retention.runRetention();

    expect(result.totalDeleted).toBe(2);
    expect(await store.listFiles('cam')).toHaveLength(2);
  });

  it('deletes oldest files until under maxTotalMB', async () => {
    const a = await store.saveText('cam', 'a'.repeat(MB), 'txt');
    await new Promise((r) => { setTimeout(r, 1100); });
    await store.saveText('cam', 'b', 'txt');

    retention.setFolderSettings('cam', {
      maxAgeDays: 0, maxCount: 0, maxTotalMB: 1, lowStoragePercent: 0,
    });
    const result = await retention.runRetention();

    expect(result.totalDeleted).toBe(1);
    const remaining = await store.listFiles('cam');
    expect(remaining).toHaveLength(1);
    expect(remaining[0].filename).not.toBe(a.filename);
  });

  it('deletes oldest files when storage usage is above the threshold', async () => {
    await store.saveText('cam', 'a', 'txt');
    await store.saveText('cam', 'b', 'txt');
    await store.saveText('cam', 'c', 'txt');
    vi.spyOn(store, 'getStorageStats').mockResolvedValue({
      totalBytes: 100, freeBytes: 20, usedBytes: 80, usedPercent: 80,
    });

    retention.setFolderSettings('cam', {
      maxAgeDays: 0, maxCount: 0, maxTotalMB: 0, lowStoragePercent: 50,
    });
    const result = await retention.runRetention();

    expect(result.totalDeleted).toBe(3);
    expect(result.storageLow).toBe(true);
    expect(await store.listFiles('cam')).toHaveLength(0);
  });

  it('skips low-storage cleanup when stats are unavailable', async () => {
    await store.saveText('cam', 'a', 'txt');
    vi.spyOn(store, 'getStorageStats').mockResolvedValue(null);

    retention.setFolderSettings('cam', {
      maxAgeDays: 0, maxCount: 0, maxTotalMB: 0, lowStoragePercent: 10,
    });
    const result = await retention.runRetention();

    expect(result.totalDeleted).toBe(0);
    expect(result.storageLow).toBe(false);
    expect(await store.listFiles('cam')).toHaveLength(1);
  });

  it('returns empty results when all retention rules are disabled (zero)', async () => {
    await store.saveText('docs', 'hello', 'txt');
    await store.saveText('docs', 'world', 'txt');
    retention.setFolderSettings('docs', {
      maxAgeDays: 0, maxCount: 0, maxTotalMB: 0, lowStoragePercent: 0,
    });
    const result = await retention.runRetention();

    expect(result.totalDeleted).toBe(0);
    expect(result.storageLow).toBe(false);
    expect(result.folders).toHaveLength(0);
    expect(await store.listFiles('docs')).toHaveLength(2);
  });

  it('maxCount does not delete when files are already at or below the limit', async () => {
    await store.saveText('pics', 'a', 'txt');
    await store.saveText('pics', 'b', 'txt');
    retention.setFolderSettings('pics', {
      maxAgeDays: 0, maxCount: 5, maxTotalMB: 0, lowStoragePercent: 0,
    });
    const result = await retention.runRetention();

    expect(result.totalDeleted).toBe(0);
    expect(await store.listFiles('pics')).toHaveLength(2);
  });

  it('tracks multiple folders independently in a single run', async () => {
    // folder1: rules disabled — nothing deleted
    await store.saveText('folder1', 'x', 'txt');
    retention.setFolderSettings('folder1', {
      maxAgeDays: 0, maxCount: 0, maxTotalMB: 0, lowStoragePercent: 0,
    });

    // folder2: maxCount=1, two files → one deleted
    await store.saveText('folder2', 'a', 'txt');
    await store.saveText('folder2', 'b', 'txt');
    retention.setFolderSettings('folder2', {
      maxAgeDays: 0, maxCount: 1, maxTotalMB: 0, lowStoragePercent: 0,
    });

    const result = await retention.runRetention();

    expect(result.totalDeleted).toBe(1);
    const r2 = result.folders.find((r) => r.folder === 'folder2');
    expect(r2?.deleted).toBe(1);
    expect(r2?.reasons).toEqual(['count']);
    expect(result.folders.find((r) => r.folder === 'folder1')).toBeUndefined();
    expect(await store.listFiles('folder1')).toHaveLength(1);
    expect(await store.listFiles('folder2')).toHaveLength(1);
  });

  it('applies age and count rules together, accumulates reasons', async () => {
    const tenDaysAgo = new Date(Date.now() - 10 * 24 * 60 * 60 * 1000);

    // 2 old files
    const old1 = await store.saveText('cam', 'old1', 'txt');
    const old2 = await store.saveText('cam', 'old2', 'txt');
    fs.utimesSync(old1.path, tenDaysAgo, tenDaysAgo);
    fs.utimesSync(old2.path, tenDaysAgo, tenDaysAgo);

    // 2 fresh files
    await store.saveText('cam', 'fresh1', 'txt');
    await store.saveText('cam', 'fresh2', 'txt');

    // age deletes 2 old files; count=1 then deletes 1 of the remaining 2 fresh
    retention.setFolderSettings('cam', {
      maxAgeDays: 7, maxCount: 1, maxTotalMB: 0, lowStoragePercent: 0,
    });
    const result = await retention.runRetention();

    expect(result.totalDeleted).toBe(3);
    const reasons = result.folders[0].reasons;
    expect(reasons).toContain('age');
    expect(reasons).toContain('count');
    expect(await store.listFiles('cam')).toHaveLength(1);
  });
});
