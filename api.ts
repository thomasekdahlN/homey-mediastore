import Homey from 'homey';
import type MediaStoreApp from './app';
import type { FolderRetention } from './lib/types';

interface ApiArgs {
  homey: Homey.App['homey'];
  params: Record<string, string>;
  query: Record<string, string>;
  body: unknown;
}

function app(homey: ApiArgs['homey']): MediaStoreApp {
  return homey.app as MediaStoreApp;
}

/** Folder paths are sent URL-encoded by the GUI so nested paths fit one segment. */
function decode(value: string): string {
  try {
    return decodeURIComponent(value);
  } catch {
    return value;
  }
}

module.exports = {
  async getOverview({ homey }: ApiArgs) {
    return app(homey).apiGetOverview();
  },

  async getFiles({ homey, params }: ApiArgs) {
    return app(homey).apiGetFiles(decode(params.folder));
  },

  async getFileData({ homey, params }: ApiArgs) {
    return app(homey).apiGetFileData(decode(params.folder), params.filename);
  },

  async deleteFile({ homey, params }: ApiArgs) {
    return app(homey).apiDeleteFile(decode(params.folder), params.filename);
  },

  async createFolder({ homey, body }: ApiArgs) {
    return app(homey).apiCreateFolder((body as { folder: string }).folder);
  },

  async renameFolder({ homey, params, body }: ApiArgs) {
    return app(homey).apiRenameFolder(decode(params.folder), (body as { name: string }).name);
  },

  async deleteFolder({ homey, params }: ApiArgs) {
    return app(homey).apiDeleteFolder(decode(params.folder));
  },

  async uploadImage({ homey, params, body }: ApiArgs) {
    return app(homey).apiUploadImage(decode(params.folder), body as { filename?: string; base64?: string });
  },

  async getFolderSettings({ homey, params }: ApiArgs) {
    return app(homey).apiGetFolderSettings(decode(params.folder));
  },

  async putFolderSettings({ homey, params, body }: ApiArgs) {
    return app(homey).apiSetFolderSettings(decode(params.folder), body as FolderRetention);
  },
};
