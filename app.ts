import Homey from 'homey';
import fs from 'fs';
import path from 'path';
import { MediaStore } from './lib/MediaStore';
import { Retention } from './lib/Retention';
import {
  FolderRetention, FolderOverview, FileInfo, StorageStats, SaveResult,
  RetentionResult, IMAGE_EXTENSIONS, SettingsKeys, WidgetImage,
} from './lib/types';

const RETENTION_INTERVAL_MS = 60 * 60 * 1000;

/** Realtime event name that dashboard widgets listen to (payload: `{ folder }`). */
const MEDIA_CHANGED_EVENT = 'media-changed';

/** Starter folders created once on first run, so flows and the app UI have something to pick from immediately. */
const DEFAULT_FOLDERS = ['Alarm', 'Camera', 'Doorbell', 'Movement', 'Logs'];

interface ImageArg {
  getStream(): Promise<NodeJS.ReadableStream & { contentType?: string; filename?: string }>;
}

/** Value of a "folder" flow argument once selected from the autocomplete list. */
interface FolderArg {
  id: string;
  name: string;
}

export default class MediaStoreApp extends Homey.App {
  public store!: MediaStore;

  public retention!: Retention;

  private cloudId = '';

  private fileStoredTrigger?: Homey.FlowCardTrigger;

  private storageLowTrigger?: Homey.FlowCardTrigger;

  private retentionCleanedTrigger?: Homey.FlowCardTrigger;

  // Global flow tokens — visible in Simple Flow tag picker
  private tokenLastImage?: Homey.FlowToken;

  private tokenLastImageUrl?: Homey.FlowToken;

  private tokenLastImageFilename?: Homey.FlowToken;

  private tokenLastText?: Homey.FlowToken;

  private tokenLastTextUrl?: Homey.FlowToken;

  async onInit(): Promise<void> {
    try {
      this.store = new MediaStore(this.homey as never);
      this.retention = new Retention(this.homey as never, this.store, this.log.bind(this));

      await this.ensureDefaultFolders();
      await this.resolveCloudId();
      this.fileStoredTrigger = this.homey.flow.getTriggerCard('file_stored');
      this.storageLowTrigger = this.homey.flow.getTriggerCard('storage_low');
      this.retentionCleanedTrigger = this.homey.flow.getTriggerCard('retention_cleaned');

      await this.registerGlobalTokens();
      this.registerFlowCards();
      this.registerWidgets();

      this.homey.setInterval(() => {
        this.runRetention().catch((err) => this.error('Retention failed:', err));
      }, RETENTION_INTERVAL_MS);
      this.runRetention().catch((err) => this.error('Retention failed:', err));

      this.log('Media Store has been initialized');
      await this.notify('Media Store: onInit OK – flow cards registered');
    } catch (err) {
      this.error('onInit failed:', err);
      await this.notify(`Media Store: onInit FAILED – ${(err as Error).message}`);
      throw err;
    }
  }

  private async notify(excerpt: string): Promise<void> {
    try {
      await this.homey.notifications.createNotification({ excerpt });
    } catch (err) {
      this.error('Could not create notification:', err);
    }
  }

  /** Creates the starter folder set on first run only, so re-installing or restarting
   *  the app never resurrects a folder the user deliberately deleted. */
  private async ensureDefaultFolders(): Promise<void> {
    if (this.homey.settings.get(SettingsKeys.DefaultFoldersSeeded)) return;
    for (const folder of DEFAULT_FOLDERS) {
      await this.store.createFolder(folder);
    }
    this.homey.settings.set(SettingsKeys.DefaultFoldersSeeded, true);
  }

  private async resolveCloudId(): Promise<void> {
    try {
      this.cloudId = await this.homey.cloud.getHomeyId();
    } catch (err) {
      this.error('Could not resolve Homey cloud id; URL tokens will be empty.', err);
      this.cloudId = '';
    }
  }

  private buildUrl(relPath: string): string {
    return MediaStore.buildPublicUrl(this.cloudId, relPath);
  }

  /** Tells open dashboard widgets that a folder's contents changed so they can refetch. */
  private emitMediaChanged(folder: string): void {
    Promise.resolve(this.homey.api.realtime(MEDIA_CHANGED_EVENT, { folder }))
      .catch((err: unknown) => this.error('Realtime emit failed:', err));
  }

  private async fireFileStored(result: SaveResult, isImage: boolean): Promise<void> {
    const folder = result.relPath.slice(0, result.relPath.lastIndexOf('/'));
    this.emitMediaChanged(folder);
    if (!this.fileStoredTrigger) return;
    await this.fileStoredTrigger.trigger({
      folder,
      filename: result.filename,
      url: this.buildUrl(result.relPath),
      isImage,
    }).catch((err) => this.error('file_stored trigger failed:', err));
  }

  async runRetention(): Promise<RetentionResult> {
    const result = await this.retention.runRetention();
    for (const folder of result.folders) {
      this.emitMediaChanged(folder.folder);
      this.retentionCleanedTrigger?.trigger({
        folder: folder.folder,
        count: folder.deleted,
        reason: folder.reasons.join(', '),
      }).catch((err) => this.error('retention_cleaned trigger failed:', err));
    }
    if (result.storageLow && result.usedPercent !== null) {
      this.storageLowTrigger?.trigger({ usedPercent: Math.round(result.usedPercent) })
        .catch((err) => this.error('storage_low trigger failed:', err));
    }
    return result;
  }

  private async registerGlobalTokens(): Promise<void> {
    this.tokenLastImage = await this.homey.flow.createToken('last_image', {
      type: 'image',
      title: this.homey.__('tokens.lastImage'),
      value: null,
    });
    this.tokenLastImageUrl = await this.homey.flow.createToken('last_image_url', {
      type: 'string',
      title: this.homey.__('tokens.lastImageUrl'),
      value: '',
    });
    this.tokenLastImageFilename = await this.homey.flow.createToken('last_image_filename', {
      type: 'string',
      title: this.homey.__('tokens.lastImageFilename'),
      value: '',
    });
    this.tokenLastText = await this.homey.flow.createToken('last_text', {
      type: 'string',
      title: this.homey.__('tokens.lastText'),
      value: '',
    });
    this.tokenLastTextUrl = await this.homey.flow.createToken('last_text_url', {
      type: 'string',
      title: this.homey.__('tokens.lastTextUrl'),
      value: '',
    });
  }

  private async updateImageTokens(filePath: string, url: string, filename: string): Promise<void> {
    const image = await this.createImageToken(filePath);
    await Promise.all([
      this.tokenLastImage?.setValue(image),
      this.tokenLastImageUrl?.setValue(url),
      this.tokenLastImageFilename?.setValue(filename),
    ]);
  }

  /** Suggests existing folders for a "folder" autocomplete flow argument. */
  private async folderAutocomplete(query: string): Promise<FolderArg[]> {
    const q = query.trim().toLowerCase();
    return this.store.listRegisteredFolders()
      .filter((folder) => !q || folder.toLowerCase().includes(q))
      .map((folder) => ({ id: folder, name: folder }));
  }

  private registerFlowCards(): void {
    const folderCardIds = [
      'store_image', 'store_image_simple', 'store_text', 'store_text_simple',
      'get_latest_image', 'get_nth_latest_image', 'get_image_by_name', 'get_latest_text',
      'get_latest_image_simple', 'get_nth_latest_image_simple', 'get_image_by_name_simple',
      'get_latest_text_simple',
    ];
    for (const id of folderCardIds) {
      this.homey.flow.getActionCard(id)
        .registerArgumentAutocompleteListener('folder', (query: string) => this.folderAutocomplete(query));
    }

    this.homey.flow.getActionCard('store_image')
      .registerRunListener(async (args: { folder: FolderArg; droptoken: ImageArg | null; label?: string }) => {
        if (!args.droptoken) throw new Error('No image token provided');
        const result = await this.store.saveImage(args.folder.id, args.droptoken, args.label);
        await this.fireFileStored(result, true);
        return { path: result.path, filename: result.filename, url: this.buildUrl(result.relPath) };
      });

    this.homey.flow.getActionCard('store_image_simple')
      .registerRunListener(async (args: { folder: FolderArg; droptoken: ImageArg | null; label?: string }) => {
        if (!args.droptoken) throw new Error('No image token provided');
        const result = await this.store.saveImage(args.folder.id, args.droptoken, args.label);
        await this.fireFileStored(result, true);
      });

    this.homey.flow.getActionCard('store_text')
      .registerRunListener(async (args: { folder: FolderArg; text: string; format: string; label?: string }) => {
        const result = await this.store.saveText(args.folder.id, args.text, args.format, args.label);
        await this.fireFileStored(result, false);
        return { path: result.path, filename: result.filename, url: this.buildUrl(result.relPath) };
      });

    this.homey.flow.getActionCard('store_text_simple')
      .registerRunListener(async (args: { folder: FolderArg; text: string; format: string; label?: string }) => {
        const result = await this.store.saveText(args.folder.id, args.text, args.format, args.label);
        await this.fireFileStored(result, false);
      });

    this.homey.flow.getActionCard('get_latest_image')
      .registerRunListener(async (args: { folder: FolderArg }) => {
        const file = await this.store.getLatestFile(args.folder.id, true);
        if (!file) throw new Error(`No image found in folder "${args.folder.id}"`);
        return {
          image: await this.createImageToken(file.path),
          filename: file.filename,
          path: file.path,
          url: this.buildUrl(file.relPath),
          created: file.created,
        };
      });

    this.homey.flow.getActionCard('get_nth_latest_image')
      .registerRunListener(async (args: { folder: FolderArg; index: number }) => {
        const file = await this.store.getLatestFile(args.folder.id, true, args.index);
        if (!file) throw new Error(`No image at position ${args.index} in folder "${args.folder.id}"`);
        return {
          image: await this.createImageToken(file.path),
          filename: file.filename,
          path: file.path,
          url: this.buildUrl(file.relPath),
          created: file.created,
        };
      });

    this.homey.flow.getActionCard('get_image_by_name')
      .registerRunListener(async (args: { folder: FolderArg; filename: string }) => {
        const file = await this.store.getFile(args.folder.id, args.filename);
        if (!file || !file.isImage) throw new Error(`Image "${args.filename}" not found`);
        return {
          image: await this.createImageToken(file.path),
          path: file.path,
          url: this.buildUrl(file.relPath),
        };
      });

    this.homey.flow.getActionCard('get_latest_text')
      .registerRunListener(async (args: { folder: FolderArg }) => {
        const files = (await this.store.listFiles(args.folder.id)).filter((f) => !f.isImage);
        if (files.length === 0) throw new Error(`No text file found in folder "${args.folder.id}"`);
        const file = files[0];
        return {
          content: await fs.promises.readFile(file.path, 'utf8'),
          filename: file.filename,
          path: file.path,
          url: this.buildUrl(file.relPath),
          created: file.created,
        };
      });

    // ── Simple Flow variants — update global tokens, no output tokens ──────────

    this.homey.flow.getActionCard('get_latest_image_simple')
      .registerRunListener(async (args: { folder: FolderArg }) => {
        const file = await this.store.getLatestFile(args.folder.id, true);
        if (!file) throw new Error(`No image found in folder "${args.folder.id}"`);
        await this.updateImageTokens(file.path, this.buildUrl(file.relPath), file.filename);
      });

    this.homey.flow.getActionCard('get_nth_latest_image_simple')
      .registerRunListener(async (args: { folder: FolderArg; index: number }) => {
        const file = await this.store.getLatestFile(args.folder.id, true, args.index);
        if (!file) throw new Error(`No image at position ${args.index} in folder "${args.folder.id}"`);
        await this.updateImageTokens(file.path, this.buildUrl(file.relPath), file.filename);
      });

    this.homey.flow.getActionCard('get_image_by_name_simple')
      .registerRunListener(async (args: { folder: FolderArg; filename: string }) => {
        const file = await this.store.getFile(args.folder.id, args.filename);
        if (!file || !file.isImage) throw new Error(`Image "${args.filename}" not found`);
        await this.updateImageTokens(file.path, this.buildUrl(file.relPath), file.filename);
      });

    this.homey.flow.getActionCard('get_latest_text_simple')
      .registerRunListener(async (args: { folder: FolderArg }) => {
        const files = (await this.store.listFiles(args.folder.id)).filter((f) => !f.isImage);
        if (files.length === 0) throw new Error(`No text file found in folder "${args.folder.id}"`);
        const file = files[0];
        const content = await fs.promises.readFile(file.path, 'utf8');
        const url = this.buildUrl(file.relPath);
        await Promise.all([
          this.tokenLastText?.setValue(content),
          this.tokenLastTextUrl?.setValue(url),
        ]);
      });
  }

  private async createImageToken(filePath: string): Promise<Homey.Image> {
    const image = await this.homey.images.createImage();
    image.setStream(async (stream: NodeJS.WritableStream) => {
      await new Promise<void>((resolve, reject) => {
        const read = fs.createReadStream(filePath);
        read.pipe(stream);
        read.on('end', () => resolve());
        read.on('error', reject);
      });
    });
    return image;
  }

  // --- Web API methods (called from api.ts) ---

  async apiGetOverview(): Promise<{
    folders: FolderOverview[]; storage: StorageStats | null;
  }> {
    return {
      folders: await this.store.listFolders(),
      storage: await this.store.getStorageStats(),
    };
  }

  async apiGetFiles(folder: string): Promise<(FileInfo & { url: string })[]> {
    return (await this.store.listFiles(folder)).map((f) => ({ ...f, url: this.buildUrl(f.relPath) }));
  }

  async apiGetFileData(folder: string, filename: string): Promise<{
    mime: string; isImage: boolean; base64?: string; text?: string;
  }> {
    const data = await this.store.readFile(folder, filename);
    if (!data) throw new Error('File not found');
    const isImage = MediaStore.isImage(filename);
    if (isImage) {
      return { mime: data.mime, isImage, base64: data.buffer.toString('base64') };
    }
    return { mime: data.mime, isImage, text: data.buffer.toString('utf8') };
  }

  async apiDeleteFile(folder: string, filename: string): Promise<{ deleted: boolean }> {
    const deleted = await this.store.deleteFile(folder, filename);
    this.emitMediaChanged(folder);
    return { deleted };
  }

  async apiCreateFolder(folder: string): Promise<{ folder: string }> {
    return { folder: await this.store.createFolder(folder) };
  }

  async apiRenameFolder(folder: string, name: string): Promise<{ folder: string }> {
    const renamed = await this.store.renameFolder(folder, name);
    this.emitMediaChanged(folder);
    this.emitMediaChanged(renamed);
    return { folder: renamed };
  }

  async apiDeleteFolder(folder: string): Promise<{ deleted: boolean }> {
    await this.store.deleteFolder(folder);
    this.emitMediaChanged(folder);
    return { deleted: true };
  }

  async apiUploadImage(folder: string, body: { filename?: string; base64?: string }): Promise<{
    filename: string; url: string;
  }> {
    if (!body || typeof body.base64 !== 'string') throw new Error('Missing image data');
    const ext = path.extname(String(body.filename ?? '')).slice(1).toLowerCase();
    if (!IMAGE_EXTENSIONS.includes(ext)) {
      throw new Error('Only image files can be uploaded');
    }
    const buffer = Buffer.from(body.base64, 'base64');
    const result = await this.store.saveImageBuffer(folder, buffer, ext);
    await this.fireFileStored(result, true);
    return { filename: result.filename, url: this.buildUrl(result.relPath) };
  }

  // --- Dashboard widget methods (called from widgets/<id>/api.js) ---

  /** Autocomplete + realtime plumbing shared by the image widgets. */
  private registerWidgets(): void {
    for (const id of ['latest-image', 'gallery']) {
      this.homey.dashboards.getWidget(id)
        .registerSettingAutocompleteListener('folder', (query: string) => this.folderAutocomplete(query));
    }
  }

  async widgetGetLatestImage(folder: string, label = ''): Promise<{
    image: WidgetImage | null; dataUrl: string | null;
  }> {
    const [image] = await this.store.listImages(folder, 1, label);
    if (!image) return { image: null, dataUrl: null };
    return { image, dataUrl: await this.store.readImageDataUrl(folder, image.filename) };
  }

  async widgetListImages(folder: string, limit: number, label = ''): Promise<{ images: WidgetImage[] }> {
    return { images: await this.store.listImages(folder, limit, label) };
  }

  async widgetGetImage(folder: string, filename: string): Promise<{ dataUrl: string | null }> {
    return { dataUrl: await this.store.readImageDataUrl(folder, filename) };
  }

  apiGetFolderSettings(folder: string): FolderRetention {
    return this.retention.getFolderSettings(folder);
  }

  apiSetFolderSettings(folder: string, data: FolderRetention): FolderRetention {
    this.retention.setFolderSettings(folder, data);
    return this.retention.getFolderSettings(folder);
  }
}

module.exports = MediaStoreApp;
