import {
  describe, it, expect, beforeEach, afterEach,
} from 'vitest';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { Readable } from 'stream';
import { createMockHomey } from './helpers/mockHomey';
import { MediaStore, sanitizeSegment, sanitizeFolderPath } from '../lib/MediaStore';

function fakeImage(data: string, filename: string) {
  return {
    getStream: async () => {
      const stream = Readable.from([Buffer.from(data)]) as Readable & { filename?: string };
      stream.filename = filename;
      return stream as never;
    },
  };
}

describe('MediaStore', () => {
  let tmp: string;
  let store: MediaStore;

  beforeEach(() => {
    tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'mediastore-'));
    const homey = createMockHomey();
    store = new MediaStore(homey as never, tmp);
  });

  afterEach(() => {
    fs.rmSync(tmp, { recursive: true, force: true });
  });

  it('saves text with a timestamp-prefixed filename', async () => {
    const res = await store.saveText('logs', 'hello', 'log');
    expect(res.filename).toMatch(/^\d{4}-\d{2}-\d{2}_\d{2}-\d{2}-\d{2}_[a-f0-9]{8}\.log$/);
    expect(fs.readFileSync(res.path, 'utf8')).toBe('hello');
    expect(res.relPath).toBe(`logs/${res.filename}`);
  });

  it('saves into nested folders and inserts an optional label', async () => {
    const res = await store.saveImage('cameras/front_door', fakeImage('x', 'a.jpg'), 'motion');
    expect(res.filename).toMatch(/^\d{4}-\d{2}-\d{2}_\d{2}-\d{2}-\d{2}_motion_[a-f0-9]{8}\.jpg$/);
    expect(res.label).toBe('motion');
    expect(res.relPath).toBe(`cameras/front_door/${res.filename}`);
    expect(store.listRegisteredFolders()).toContain('cameras/front_door');
  });

  it('builds an unguessable public URL from a cloud id and relative path', () => {
    const url = MediaStore.buildPublicUrl('abc123', 'logs/file.log');
    expect(url).toBe('https://abc123.connect.athom.com/app/com.ekdahl.mediastore/userdata/logs/file.log');
    expect(MediaStore.buildPublicUrl('', 'logs/file.log')).toBe('');
  });

  it('returns the Nth latest image', async () => {
    const first = await store.saveImage('cam', fakeImage('1', 'a.jpg'));
    await new Promise((r) => { setTimeout(r, 1100); });
    const second = await store.saveImage('cam', fakeImage('2', 'b.jpg'));
    expect((await store.getLatestFile('cam', true, 1))?.filename).toBe(second.filename);
    expect((await store.getLatestFile('cam', true, 2))?.filename).toBe(first.filename);
    expect(await store.getLatestFile('cam', true, 3)).toBeNull();
  });

  it('saves an image from a stream and detects it as image', async () => {
    const res = await store.saveImage('cam', fakeImage('binarydata', 'snap.png'));
    expect(res.filename).toMatch(/\.png$/);
    expect(MediaStore.isImage(res.filename)).toBe(true);
    expect(fs.existsSync(res.path)).toBe(true);
  });

  it('lists folders with counts and newest date', async () => {
    await store.saveText('logs', 'a', 'txt');
    await store.saveText('logs', 'b', 'txt');
    await store.saveImage('cam', fakeImage('x', 'a.jpg'));
    const folders = await store.listFolders();
    const logs = folders.find((f) => f.folder === 'logs');
    expect(logs?.count).toBe(2);
    expect(logs?.newest).not.toBeNull();
    expect(folders.map((f) => f.folder)).toContain('cam');
  });

  it('returns the latest image only', async () => {
    await store.saveText('mixed', 'note', 'txt');
    const img = await store.saveImage('mixed', fakeImage('x', 'pic.jpg'));
    const latest = await store.getLatestFile('mixed', true);
    expect(latest?.filename).toBe(img.filename);
  });

  it('deletes a single file and a whole folder (incl. registry)', async () => {
    const res = await store.saveText('logs', 'a', 'txt');
    expect(await store.deleteFile('logs', res.filename)).toBe(true);
    expect(await store.listFiles('logs')).toHaveLength(0);
    await store.saveText('logs', 'b', 'txt');
    await store.deleteFolder('logs');
    expect(await store.listFiles('logs')).toHaveLength(0);
    expect(store.listRegisteredFolders()).not.toContain('logs');
  });

  it('renames a folder and migrates nested registry entries', async () => {
    await store.saveText('cam/a', 'x', 'txt');
    await store.createFolder('cam/a/sub');
    await store.renameFolder('cam', 'camera');
    const folders = store.listRegisteredFolders();
    expect(folders).toContain('camera/a');
    expect(folders).toContain('camera/a/sub');
    expect(folders).not.toContain('cam/a');
    expect(await store.listFiles('camera/a')).toHaveLength(1);
  });

  it('neutralizes path traversal and keeps folders inside the userdata path', () => {
    expect(() => sanitizeSegment('   ')).toThrow();
    expect(sanitizeSegment('..')).toBe('__');
    expect(sanitizeFolderPath('../../etc')).toBe('__/__/etc');
    const escaped = store.getFolderPath('../../etc');
    expect(escaped.startsWith(tmp)).toBe(true);
  });

  it('caps folder nesting depth', () => {
    expect(() => sanitizeFolderPath('a/b/c/d/e')).toThrow();
  });

  it('reads file contents with a mime type', async () => {
    const res = await store.saveText('logs', 'data', 'json');
    const read = await store.readFile('logs', res.filename);
    expect(read?.mime).toBe('application/json');
    expect(read?.buffer.toString('utf8')).toBe('data');
  });

  it('saveImageBuffer writes a buffer to disk and registers the folder', async () => {
    const buf = Buffer.from([0xff, 0xd8, 0xff, 0xe0]); // JPEG magic bytes
    const res = await store.saveImageBuffer('uploads/cam', buf, 'jpg', 'thumb');
    expect(res.filename).toMatch(/^\d{4}-\d{2}-\d{2}_\d{2}-\d{2}-\d{2}_thumb_[a-f0-9]{8}\.jpg$/);
    expect(res.relPath).toBe(`uploads/cam/${res.filename}`);
    expect(fs.readFileSync(res.path)).toEqual(buf);
    expect(store.listRegisteredFolders()).toContain('uploads/cam');
  });

  it('createFolder creates directory on disk and registers it in the registry', async () => {
    const rel = await store.createFolder('events/doorbell');
    expect(rel).toBe('events/doorbell');
    expect(store.listRegisteredFolders()).toContain('events/doorbell');
    expect(fs.existsSync(store.getFolderPath('events/doorbell'))).toBe(true);
  });

  it('getFile returns info for an existing file and null for a missing file', async () => {
    const res = await store.saveText('logs', 'hello', 'txt');
    const found = await store.getFile('logs', res.filename);
    expect(found?.filename).toBe(res.filename);
    expect(found?.isImage).toBe(false);
    expect(found?.size).toBeGreaterThan(0);
    const missing = await store.getFile('logs', '2000-01-01_00-00-00_deadbeef.txt');
    expect(missing).toBeNull();
  });

  it('deleteFile returns false when the file does not exist', async () => {
    const deleted = await store.deleteFile('logs', '2000-01-01_00-00-00_deadbeef.txt');
    expect(deleted).toBe(false);
  });

  it('registerFolder preserves existing retention settings on re-registration', () => {
    store.registerFolder('cam');
    store.setFolderRetention('cam', {
      maxAgeDays: 7, maxCount: 50, maxTotalMB: 200, lowStoragePercent: 80,
    });
    // Re-registering must not overwrite the stored retention config
    store.registerFolder('cam');
    const ret = store.getFolderRetention('cam');
    expect(ret.maxAgeDays).toBe(7);
    expect(ret.maxCount).toBe(50);
    expect(ret.maxTotalMB).toBe(200);
    expect(ret.lowStoragePercent).toBe(80);
  });

  it('mimeFor returns the correct MIME type for each supported extension', () => {
    expect(MediaStore.mimeFor('photo.jpg')).toBe('image/jpeg');
    expect(MediaStore.mimeFor('photo.jpeg')).toBe('image/jpeg');
    expect(MediaStore.mimeFor('image.PNG')).toBe('image/png');
    expect(MediaStore.mimeFor('clip.gif')).toBe('image/gif');
    expect(MediaStore.mimeFor('data.json')).toBe('application/json');
    expect(MediaStore.mimeFor('log.csv')).toBe('text/csv');
    expect(MediaStore.mimeFor('notes.txt')).toBe('text/plain');
    expect(MediaStore.mimeFor('blob.bin')).toBe('application/octet-stream');
  });

  it('sanitizeSegment replaces special chars while preserving alphanumeric, dash and underscore', () => {
    expect(sanitizeSegment('my-folder_01')).toBe('my-folder_01');
    expect(sanitizeSegment('hello world')).toBe('hello_world');
    expect(sanitizeSegment('path/with/slashes')).toBe('path_with_slashes');
  });

  it('saveText with a label embeds it in the filename', async () => {
    const res = await store.saveText('logs', 'payload', 'json', 'alarm');
    expect(res.filename).toMatch(/_alarm_[a-f0-9]{8}\.json$/);
    expect(res.label).toBe('alarm');
  });
});
