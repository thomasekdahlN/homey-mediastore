'use strict';

module.exports = {
  /** GET /latest?folder=<path>&label=<optional> -> { image, dataUrl } */
  async getLatest({ homey, query }) {
    if (!query || !query.folder) throw new Error('Missing folder');
    return homey.app.widgetGetLatestImage(query.folder, query.label || '');
  },
};
