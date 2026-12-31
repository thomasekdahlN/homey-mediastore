'use strict';

const MAX_IMAGES = 12;

module.exports = {
  /** GET /images?folder=<path>&limit=<n>&label=<optional> -> { images: [{ filename, label, created }] } */
  async getImages({ homey, query }) {
    if (!query || !query.folder) throw new Error('Missing folder');
    const requested = Math.floor(Number(query.limit)) || 6;
    const limit = Math.min(MAX_IMAGES, Math.max(1, requested));
    return homey.app.widgetListImages(query.folder, limit, query.label || '');
  },

  /** GET /image?folder=<path>&filename=<name> -> { dataUrl } */
  async getImage({ homey, query }) {
    if (!query || !query.folder || !query.filename) throw new Error('Missing folder or filename');
    return homey.app.widgetGetImage(query.folder, query.filename);
  },
};
