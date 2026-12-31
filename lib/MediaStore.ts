import fs from 'fs';
import path from 'path';
import { randomUUID } from 'crypto';
import {
  SettingsKeys, APP_ID, USERDATA_PATH, MAX_FOLDER_DEPTH, IMAGE_EXTENSIONS,
  DEFAULT_RETENTION, FileInfo, FolderOverview, StorageStats, SaveResult,
  FolderRetention, FolderSettingsMap, WidgetImage,
} from './types';

interface SettingsLike {
  get(key: string): unknown;
  set(key: string, value: unknown): void;
}
interface HomeyLike {
  settings: SettingsLike;
}
interface ImageLike {
  getStream(): Promise<NodeJS.ReadableStream & { contentType?: string; filename?: string }>;
}

const MIME: Record<string, string> = {
  jpg: 'image/jpeg', jpeg: 'image/jpeg', png: 'image/png', gif: 'image/gif',
  webp: 'image/webp', bmp: 'image/bmp', txt: 'text/plain', log: 'text/plain',
  json: 'application/json', csv: 'text/csv',
};

export function sanitizeSegment(input: string): string {
  const cleaned = String(input).trim().replace(/[^a-zA-Z0-9-_]/g, '_');
  if (!cleaned || cleaned === '.' || cleaned === '..') {
    throw new Error('Invalid name');
  }
  return cleaned;
}

/** Sanitize a (possibly nested) folder path into a posix-style relative path. */
export function sanitizeFolderPath(input: string): string {
  const segments = String(input)
    .split(/[/\\]+/)
    .map((s) => s.trim())
    .filter((s) => s.length > 0)
    .map((s) => sanitizeSegment(s));
  if (segments.length === 0) throw new Error('Invalid folder path');
  if (segments.length > MAX_FOLDER_DEPTH) {
    throw new Error(`Folder nesting is limited to ${MAX_FOLDER_DEPTH} levels`);
  }
  return segments.join('/');
}

function sanitizeLabel(input: string | undefined | null): string {
  if (input === undefined || input === null) return '';
  const cleaned = String(input).trim().replace(/[^a-zA-Z0-9-_]/g, '_').replace(/^_+|_+$/g, '');
  return cleaned;
}

function sanitizeFilename(input: string): string {
  const base = path.basename(String(input));
  if (!/^[a-zA-Z0-9._-]+$/.test(base) || base.includes('..')) {
    throw new Error('Invalid filename');
  }
  return base;
}

function timestampPrefix(date = new Date()): string {
  const p = (n: number) => String(n).padStart(2, '0');
  return `${date.getFullYear()}-${p(date.getMonth() + 1)}-${p(date.getDate())}`
    + `_${p(date.getHours())}-${p(date.getMinutes())}-${p(date.getSeconds())}`;
}

export class MediaStore {
  private homey: HomeyLike;

  private userdataPath: string;

  constructor(homey: HomeyLike, userdataPath: string = USERDATA_PATH) {
    this.homey = homey;
    this.userdataPath = userdataPath;
  }

  /** Absolute on-disk path for a (nested) folder. */
  getFolderPath(folder: string): string {
    const rel = sanitizeFolderPath(folder);
    return path.join(this.userdataPath, ...rel.split('/'));
  }

  /** Posix relative path (folder/filename) used for public URLs. */
  relPathFor(folder: string, filename: string): string {
    return `${sanitizeFolderPath(folder)}/${filename}`;
  }

  static buildPublicUrl(cloudId: string, relPath: string): string {
    if (!cloudId) return '';
    return `https://${cloudId}.connect.athom.com/app/${APP_ID}/userdata/${relPath}`;
  }

  static isImage(filename: string): boolean {
    const ext = path.extname(filename).slice(1).toLowerCase();
    return IMAGE_EXTENSIONS.includes(ext);
  }

  static mimeFor(filename: string): string {
    const ext = path.extname(filename).slice(1).toLowerCase();
    return MIME[ext] ?? 'application/octet-stream';
  }

  /** Extracts the optional label from `YYYY-MM-DD_HH-mm-ss[_label]_<uuid>.<ext>`; '' when absent. */
  static parseLabel(filename: string): string {
    const match = /^\d{4}-\d{2}-\d{2}_\d{2}-\d{2}-\d{2}_(.+)_[0-9a-f]{8}\.[a-zA-Z0-9]+$/.exec(filename);
    return match ? match[1] : '';
  }

  // --- Folder registry (single source of truth for which folders exist) ---

  getRegistry(): FolderSettingsMap {
    const raw = this.homey.settings.get(SettingsKeys.Folders);
    return raw && typeof raw === 'object' ? (raw as FolderSettingsMap) : {};
  }

  private saveRegistry(registry: FolderSettingsMap): void {
    this.homey.settings.set(SettingsKeys.Folders, registry);
  }

  listRegisteredFolders(): string[] {
    return Object.keys(this.getRegistry()).sort((a, b) => a.localeCompare(b));
  }

  /** Ensure a folder exists in the registry (does not touch disk). */
  registerFolder(folder: string): string {
    const rel = sanitizeFolderPath(folder);
    const registry = this.getRegistry();
    if (!registry[rel]) {
      registry[rel] = { ...DEFAULT_RETENTION };
      this.saveRegistry(registry);
    }
    return rel;
  }

  getFolderRetention(folder: string): FolderRetention {
    const rel = sanitizeFolderPath(folder);
    return { ...DEFAULT_RETENTION, ...(this.getRegistry()[rel] ?? {}) };
  }

  setFolderRetention(folder: string, retention: FolderRetention): void {
    const rel = sanitizeFolderPath(folder);
    const registry = this.getRegistry();
    registry[rel] = {
      maxAgeDays: Math.max(0, Math.floor(Number(retention.maxAgeDays) || 0)),
      maxCount: Math.max(0, Math.floor(Number(retention.maxCount) || 0)),
      maxTotalMB: Math.max(0, Math.floor(Number(retention.maxTotalMB) || 0)),
      lowStoragePercent: Math.min(100, Math.max(0, Math.floor(Number(retention.lowStoragePercent) || 0))),
    };
    this.saveRegistry(registry);
  }

  async createFolder(folder: string): Promise<string> {
    const rel = sanitizeFolderPath(folder);
    await fs.promises.mkdir(this.getFolderPath(rel), { recursive: true });
    return this.registerFolder(rel);
  }

  async renameFolder(oldFolder: string, newFolder: string): Promise<string> {
    const oldRel = sanitizeFolderPath(oldFolder);
    const newRel = sanitizeFolderPath(newFolder);
    if (oldRel === newRel) return newRel;
    const oldPath = this.getFolderPath(oldRel);
    const newPath = this.getFolderPath(newRel);
    await fs.promises.mkdir(path.dirname(newPath), { recursive: true });
    try {
      await fs.promises.rename(oldPath, newPath);
    } catch {
      // Source may not exist on disk yet; only the registry needs updating.
    }
    const registry = this.getRegistry();
    const next: FolderSettingsMap = {};
    for (const [key, value] of Object.entries(registry)) {
      if (key === oldRel) {
        next[newRel] = value;
      } else if (key.startsWith(`${oldRel}/`)) {
        next[`${newRel}${key.slice(oldRel.length)}`] = value;
      } else {
        next[key] = value;
      }
    }
    this.saveRegistry(next);
    return newRel;
  }

  private buildFilename(ext: string, label = ''): string {
    const safeExt = ext.replace(/[^a-zA-Z0-9]/g, '').toLowerCase() || 'bin';
    const labelPart = label ? `_${label}` : '';
    return `${timestampPrefix()}${labelPart}_${randomUUID().slice(0, 8)}.${safeExt}`;
  }

  async saveImage(folder: string, image: ImageLike, label?: string): Promise<SaveResult> {
    const rel = this.registerFolder(folder);
    const dir = this.getFolderPath(rel);
    await fs.promises.mkdir(dir, { recursive: true });
    const stream = await image.getStream();
    let ext = 'jpg';
    if (stream.filename && path.extname(stream.filename)) {
      ext = path.extname(stream.filename).slice(1);
    } else if (stream.contentType?.includes('/')) {
      ext = stream.contentType.split('/')[1];
    }
    const safeLabel = sanitizeLabel(label);
    const filename = this.buildFilename(ext, safeLabel);
    const filePath = path.join(dir, filename);
    await new Promise<void>((resolve, reject) => {
      const out = fs.createWriteStream(filePath);
      stream.pipe(out);
      out.on('finish', () => resolve());
      out.on('error', reject);
      stream.on('error', reject);
    });
    return {
      filename, path: filePath, relPath: this.relPathFor(rel, filename), label: safeLabel,
    };
  }

  async saveImageBuffer(folder: string, buffer: Buffer, ext: string, label?: string): Promise<SaveResult> {
    const rel = this.registerFolder(folder);
    const dir = this.getFolderPath(rel);
    await fs.promises.mkdir(dir, { recursive: true });
    const safeLabel = sanitizeLabel(label);
    const filename = this.buildFilename(ext, safeLabel);
    const filePath = path.join(dir, filename);
    await fs.promises.writeFile(filePath, buffer);
    return {
      filename, path: filePath, relPath: this.relPathFor(rel, filename), label: safeLabel,
    };
  }

  async saveText(folder: string, text: string, format: string, label?: string): Promise<SaveResult> {
    const rel = this.registerFolder(folder);
    const dir = this.getFolderPath(rel);
    await fs.promises.mkdir(dir, { recursive: true });
    const safeLabel = sanitizeLabel(label);
    const filename = this.buildFilename(format || 'txt', safeLabel);
    const filePath = path.join(dir, filename);
    await fs.promises.writeFile(filePath, String(text ?? ''), 'utf8');
    return {
      filename, path: filePath, relPath: this.relPathFor(rel, filename), label: safeLabel,
    };
  }

  async listFolders(): Promise<FolderOverview[]> {
    const folders = this.listRegisteredFolders();
    const result: FolderOverview[] = [];
    for (const folder of folders) {
      const files = await this.listFiles(folder);
      result.push({
        folder,
        count: files.length,
        newest: files.length > 0 ? files[0].created : null,
        totalSize: files.reduce((sum, f) => sum + f.size, 0),
      });
    }
    return result;
  }

  async listFiles(folder: string): Promise<FileInfo[]> {
    const rel = sanitizeFolderPath(folder);
    const dir = this.getFolderPath(rel);
    let names: string[];
    try {
      names = await fs.promises.readdir(dir);
    } catch {
      return [];
    }
    const files: FileInfo[] = [];
    for (const name of names) {
      const filePath = path.join(dir, name);
      const stat = await fs.promises.stat(filePath);
      if (!stat.isFile()) continue;
      files.push({
        filename: name,
        path: filePath,
        relPath: this.relPathFor(rel, name),
        size: stat.size,
        created: stat.mtime.toISOString(),
        isImage: MediaStore.isImage(name),
      });
    }
    return files.sort((a, b) => b.filename.localeCompare(a.filename));
  }

  async getLatestFile(folder: string, onlyImages: boolean, index = 1): Promise<FileInfo | null> {
    const files = await this.listFiles(folder);
    const match = onlyImages ? files.filter((f) => f.isImage) : files;
    const pos = Math.max(1, Math.floor(index)) - 1;
    return pos < match.length ? match[pos] : null;
  }

  /**
   * Newest-first image metadata for dashboard widgets.
   * `label` (case-insensitive, exact) narrows to images saved with that caption; `limit` is clamped to 1..50.
   */
  async listImages(folder: string, limit = 6, label = ''): Promise<WidgetImage[]> {
    const wanted = String(label ?? '').trim().toLowerCase();
    const max = Math.min(50, Math.max(1, Math.floor(Number(limit)) || 1));
    const images: WidgetImage[] = [];
    for (const file of await this.listFiles(folder)) {
      if (!file.isImage) continue;
      const fileLabel = MediaStore.parseLabel(file.filename);
      if (wanted && fileLabel.toLowerCase() !== wanted) continue;
      images.push({ filename: file.filename, label: fileLabel, created: file.created });
      if (images.length >= max) break;
    }
    return images;
  }

  /** An image as a `data:` URL, or null when missing / not an image. */
  async readImageDataUrl(folder: string, filename: string): Promise<string | null> {
    if (!MediaStore.isImage(filename)) return null;
    const data = await this.readFile(folder, filename);
    if (!data) return null;
    return `data:${data.mime};base64,${data.buffer.toString('base64')}`;
  }

  async getFile(folder: string, filename: string): Promise<FileInfo | null> {
    const rel = sanitizeFolderPath(folder);
    const safe = sanitizeFilename(filename);
    const filePath = path.join(this.getFolderPath(rel), safe);
    try {
      const stat = await fs.promises.stat(filePath);
      if (!stat.isFile()) return null;
      return {
        filename: safe,
        path: filePath,
        relPath: this.relPathFor(rel, safe),
        size: stat.size,
        created: stat.mtime.toISOString(),
        isImage: MediaStore.isImage(safe),
      };
    } catch {
      return null;
    }
  }

  async readFile(folder: string, filename: string): Promise<{ mime: string; buffer: Buffer } | null> {
    const file = await this.getFile(folder, filename);
    if (!file) return null;
    return { mime: MediaStore.mimeFor(file.filename), buffer: await fs.promises.readFile(file.path) };
  }

  async deleteFile(folder: string, filename: string): Promise<boolean> {
    const file = await this.getFile(folder, filename);
    if (!file) return false;
    await fs.promises.unlink(file.path);
    return true;
  }

  async deleteFolder(folder: string): Promise<void> {
    const rel = sanitizeFolderPath(folder);
    await fs.promises.rm(this.getFolderPath(rel), { recursive: true, force: true });
    const registry = this.getRegistry();
    let changed = false;
    for (const key of Object.keys(registry)) {
      if (key === rel || key.startsWith(`${rel}/`)) {
        delete registry[key];
        changed = true;
      }
    }
    if (changed) this.saveRegistry(registry);
  }

  async getStorageStats(): Promise<StorageStats | null> {
    const fsp = fs.promises as typeof fs.promises & {
      statfs?: (p: string) => Promise<{ bsize: number; blocks: number; bfree: number; bavail: number }>;
    };
    if (typeof fsp.statfs !== 'function') return null;
    try {
      const s = await fsp.statfs(this.userdataPath);
      const totalBytes = s.blocks * s.bsize;
      const freeBytes = s.bavail * s.bsize;
      const usedBytes = totalBytes - s.bfree * s.bsize;
      const usedPercent = totalBytes > 0 ? (usedBytes / totalBytes) * 100 : 0;
      return { totalBytes, freeBytes, usedBytes, usedPercent };
    } catch {
      return null;
    }
  }
}
