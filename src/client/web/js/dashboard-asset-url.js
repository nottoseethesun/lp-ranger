/**
 * @file dashboard-asset-url.js
 * @description The url a script gives the browser for one of the app's own
 *   files: an icon, a sound, the chain's logo. The server lets a browser
 *   keep any file but a page for a year, so the build writes each one
 *   under a name that carries its stamp (src/lib/build-stamp.js), and that
 *   name is the one to ask for. The build puts the stamped names in the
 *   pages and stylesheets itself (scripts/cache-bust.js); a name a script
 *   holds is stamped here, as the script asks for the file.
 */

import { STAMP_PLACE, addStamp } from "../../../lib/build-stamp.js";

/**
 * The url of one of the app's own files, the build's stamp in its name.
 * @param {string} path  The file's plain path under `src/client/web/`,
 *   such as `icons/act-gear.svg`.
 * @returns {string}
 */
export function assetUrl(path) {
  return addStamp(path, STAMP_PLACE);
}
