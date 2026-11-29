/**
 * The script copied embed code loads from `/embed.js` (src/app/embed.js),
 * which resizes each embed frame on the host page to the height the embed
 * posts (lib/studio/embedHeight). A host page that drops the script keeps the
 * frame's fixed `height` attribute.
 *
 * Pasted code lives for years, so the script's address is unversioned and
 * its behaviour, and the messages it reads and posts, change only by
 * addition.
 *
 * The script reads its own origin from `document.currentScript.src`, so one
 * file serves every environment. It acts on a message only when the message
 * comes from that origin, its `event.source` is the window of an iframe on
 * the page whose `src` is on that origin under `/embed/`, and its height is
 * a finite, positive number; it then sets that iframe's height, held to
 * EMBED_HEIGHT_RANGE. One listener serves every frame from one origin
 * however often the code is pasted (a flag on `window` keyed by origin), and
 * it finds the frame at message time, so a frame added later is covered. On
 * each run, and on each matching frame's `load`, it asks every matching
 * frame for its height, which covers an embed that posted before the script
 * ran.
 *
 * Pure, with no React or `@/` imports, so `node --test` loads it.
 */

import { EMBED_HEIGHT_MESSAGE, EMBED_HEIGHT_RANGE, EMBED_HEIGHT_REQUEST } from './embedHeight.ts';

/** The `window` property holding, for each origin, the frames the script
 *  watches; an origin's entry also marks its listener installed. */
export const EMBED_SCRIPT_FLAG = '__dfoEmbedHeight';

/** The text of the host script. */
export const embedHostScript = (): string => `(function () {
  var script = document.currentScript;
  if (!script || !script.src) return;
  var origin;
  try {
    origin = new URL(script.src).origin;
  } catch (error) {
    return;
  }
  var HEIGHT = ${JSON.stringify(EMBED_HEIGHT_MESSAGE)};
  var REQUEST = ${JSON.stringify(EMBED_HEIGHT_REQUEST)};
  var MIN = ${JSON.stringify(EMBED_HEIGHT_RANGE.min)};
  var MAX = ${JSON.stringify(EMBED_HEIGHT_RANGE.max)};
  var installed = window[${JSON.stringify(EMBED_SCRIPT_FLAG)}] || (window[${JSON.stringify(EMBED_SCRIPT_FLAG)}] = {});
  var state = installed[origin];
  var first = !state;
  if (first) state = installed[origin] = { frames: new WeakSet() };

  function isEmbed(frame) {
    try {
      var url = new URL(frame.src);
      return url.origin === origin && url.pathname.indexOf('/embed/') === 0;
    } catch (error) {
      return false;
    }
  }

  function embeds() {
    return Array.prototype.filter.call(document.querySelectorAll('iframe'), isEmbed);
  }

  function ask(frame) {
    if (frame.contentWindow) frame.contentWindow.postMessage({ type: REQUEST }, origin);
  }

  embeds().forEach(function (frame) {
    ask(frame);
    if (state.frames.has(frame)) return;
    state.frames.add(frame);
    frame.addEventListener('load', function () {
      ask(frame);
    });
  });

  if (!first) return;

  window.addEventListener('message', function (event) {
    if (event.origin !== origin || !event.source) return;
    var data = event.data;
    if (typeof data !== 'object' || data === null || data.type !== HEIGHT) return;
    var height = data.height;
    if (typeof height !== 'number' || !isFinite(height) || height <= 0) return;
    var frame = embeds().filter(function (each) {
      return each.contentWindow === event.source;
    })[0];
    if (!frame) return;
    frame.style.height = Math.round(Math.min(MAX, Math.max(MIN, height))) + 'px';
  });
})();
`;
