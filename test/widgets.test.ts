import {
  describe, it, expect, beforeEach, afterEach,
} from 'vitest';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { createMockHomey } from './helpers/mockHomey';
import { MediaStore } from '../lib/MediaStore';

describe('MediaStore widget helpers', () => {
  let tmp: string;
  let store: MediaStore;

  /** Writes a file with a hand-picked name so ordering never depends on the clock. */
  async function put(folder: string, filename: string, data = 'x'): Promise<void> {
    await store.createFolder(folder);
    fs.writeFileSync(path.join(store.getFolderPath(folder), filename), data);
  }

  beforeEach(() => {
    tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'mediastore-widgets-'));
    store = new MediaStore(createMockHomey() as never, tmp);
  });

  afterEach(() => {
    fs.rmSync(tmp, { recursive: true, force: true });
  });

  describe('parseLabel', () => {
    it('extracts a label from a labelled filename', () => {
      expect(MediaStore.parseLabel('2026-06-28_12-30-00_motion_a1b2c3d4.jpg')).toBe('motion');
    });

    it('keeps underscores inside the label', () => {
      expect(MediaStore.parseLabel('2026-06-28_12-30-00_front_door_a1b2c3d4.png')).toBe('front_door');
    });

    it('returns an empty string when there is no label', () => {
      expect(MediaStore.parseLabel('2026-06-28_12-30-00_a1b2c3d4.jpg')).toBe('');
    });

    it('returns an empty string for names that do not follow the pattern', () => {
      expect(MediaStore.parseLabel('holiday.jpg')).toBe('');
    });
  });

  describe('listImages', () => {
    beforeEach(async () => {
      await put('cam', '2026-06-28_10-00-00_motion_aaaaaaaa.jpg');
      await put('cam', '2026-06-28_11-00-00_doorbell_bbbbbbbb.jpg');
      await put('cam', '2026-06-28_12-00-00_cccccccc.png');
      await put('cam', '2026-06-28_13-00-00_motion_dddddddd.jpg');
      await put('cam', '2026-06-28_14-00-00_eeeeeeee.log', 'not an image');
    });

    it('returns images newest first and skips non-image files', async () => {
      const images = await store.listImages('cam', 10);
      expect(images.map((i) => i.filename)).toEqual([
        '2026-06-28_13-00-00_motion_dddddddd.jpg',
        '2026-06-28_12-00-00_cccccccc.png',
        '2026-06-28_11-00-00_doorbell_bbbbbbbb.jpg',
        '2026-06-28_10-00-00_motion_aaaaaaaa.jpg',
      ]);
      expect(images[0].label).toBe('motion');
      expect(images[1].label).toBe('');
      expect(typeof images[0].created).toBe('string');
    });

    it('respects the limit', async () => {
      expect(await store.listImages('cam', 2)).toHaveLength(2);
    });

    it('clamps the limit to between 1 and 50', async () => {
      expect(await store.listImages('cam', 0)).toHaveLength(1);
      expect(await store.listImages('cam', -5)).toHaveLength(1);
      expect(await store.listImages('cam', Number.NaN)).toHaveLength(1);
      expect(await store.listImages('cam', 1000)).toHaveLength(4);
    });

    it('filters by label, case-insensitively, before applying the limit', async () => {
      const motion = await store.listImages('cam', 1, 'MOTION');
      expect(motion.map((i) => i.filename)).toEqual(['2026-06-28_13-00-00_motion_dddddddd.jpg']);
      const all = await store.listImages('cam', 10, 'motion');
      expect(all).toHaveLength(2);
    });

    it('returns an empty list when no image matches the label or the folder is empty', async () => {
      expect(await store.listImages('cam', 10, 'alarm')).toEqual([]);
      await store.createFolder('empty');
      expect(await store.listImages('empty', 10)).toEqual([]);
    });
  });

  describe('readImageDataUrl', () => {
    it('returns a base64 data URL with the right MIME type', async () => {
      await put('cam', '2026-06-28_10-00-00_aaaaaaaa.png', 'pixels');
      const url = await store.readImageDataUrl('cam', '2026-06-28_10-00-00_aaaaaaaa.png');
      expect(url).toBe(`data:image/png;base64,${Buffer.from('pixels').toString('base64')}`);
    });

    it('returns null for a missing file', async () => {
      await store.createFolder('cam');
      expect(await store.readImageDataUrl('cam', 'nope.jpg')).toBeNull();
    });

    it('refuses to serve non-image files', async () => {
      await put('logs', '2026-06-28_10-00-00_aaaaaaaa.log', 'secret');
      expect(await store.readImageDataUrl('logs', '2026-06-28_10-00-00_aaaaaaaa.log')).toBeNull();
    });

    it('never serves a file outside the requested folder via path traversal', async () => {
      await put('secret', '2026-06-28_10-00-00_aaaaaaaa.jpg', 'private');
      await store.createFolder('cam');
      expect(await store.readImageDataUrl('cam', '../secret/2026-06-28_10-00-00_aaaaaaaa.jpg')).toBeNull();
    });
  });
});
