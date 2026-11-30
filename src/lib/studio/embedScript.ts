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
 * The script reads the site's origin from its tag's `data-origin`
 * attribute, then from `document.currentScript.src`, so one file serves every
 * environment and a host that rewrites the script's address still resizes.
 * Either value counts only when it is an http or https URL. The script acts
 * on a message only when the message comes from that origin, its
 * `event.source` is the window of an iframe on the page whose `src` is on
 * that origin under `/embed/`, and its height is a finite, positive number.
 * It then sets that iframe's height, held to EMBED_HEIGHT_RANGE and to the
 * frame's starting height as a floor. The floor is the frame's `height`
 * attribute in pixels, read once when the script first sees the frame, so a
 * frame never drops below the height its pasted code gives it.
 *
 * One listener serves every frame from one origin however often the code is
 * pasted. A flag on `window` keyed by origin marks it installed, and the flag
 * is set only once the listener is added. The listener finds the frame at
 * message time, so a frame added later is covered. Each run scans the page
 * for matching frames and registers each frame it has not seen, in a WeakSet
 * on the same per-origin entry, asking it for its height once; a later run
 * skips a registered frame. The script asks again on each registered frame's
 * `load`. The request covers an embed that posted before the script ran.
 *
 * Pure, with no React or `@/` imports, so `node --test` loads it.
 */

import { EMBED_HEIGHT_MESSAGE, EMBED_HEIGHT_RANGE, EMBED_HEIGHT_REQUEST } from './embedHeight.ts';

/** The `window` property holding, for each origin, the frames the script
 *  has registered and the starting height of each. An origin's entry also
 *  marks its listener installed. */
export const EMBED_SCRIPT_FLAG = '__dfoEmbedHeight';

/** The text of the host script. */
export const embedHostScript = (): string => `(function () {
  var script = document.currentScript;
  if (!script) return;

  function siteOrigin(value) {
    if (!value) return null;
    try {
      var url = new URL(value);
      return url.protocol === 'https:' || url.protocol === 'http:' ? url.origin : null;
    } catch (error) {
      return null;
    }
  }

  var origin = siteOrigin(script.getAttribute('data-origin')) || siteOrigin(script.src);
  if (!origin) return;
  var HEIGHT = ${JSON.stringify(EMBED_HEIGHT_MESSAGE)};
  var REQUEST = ${JSON.stringify(EMBED_HEIGHT_REQUEST)};
  var MIN = ${JSON.stringify(EMBED_HEIGHT_RANGE.min)};
  var MAX = ${JSON.stringify(EMBED_HEIGHT_RANGE.max)};
  var installed = window[${JSON.stringify(EMBED_SCRIPT_FLAG)}] || (window[${JSON.stringify(EMBED_SCRIPT_FLAG)}] = {});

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

  // The frame's starting height in pixels, or 0 when its height attribute
  // is missing or not a number of pixels (a percentage).
  function startingHeight(frame) {
    var height = Number(frame.getAttribute('height'));
    return isFinite(height) && height > 0 ? height : 0;
  }

  // The frame's floor, read the first time the script sees the frame.
  function floorOf(state, frame) {
    if (!state.floors.has(frame)) state.floors.set(frame, startingHeight(frame));
    return state.floors.get(frame);
  }

  // A frame that throws when asked leaves the rest of the scan to run.
  function ask(frame) {
    try {
      if (frame.contentWindow) frame.contentWindow.postMessage({ type: REQUEST }, origin);
    } catch (error) {}
  }

  var state = installed[origin];
  if (!state) {
    var own = { floors: new WeakMap(), watched: new WeakSet() };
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
      var held = Math.min(MAX, Math.max(MIN, height));
      frame.style.height = Math.round(Math.max(floorOf(own, frame), held)) + 'px';
    });
    state = installed[origin] = own;
  }

  // Each run scans the page, and a frame is asked once, when a run first
  // finds it, so twenty pasted copies of the code send one request a frame.
  embeds().forEach(function (frame) {
    if (state.watched.has(frame)) return;
    state.watched.add(frame);
    floorOf(state, frame);
    frame.addEventListener('load', function () {
      ask(frame);
    });
    ask(frame);
  });
})();
`;
