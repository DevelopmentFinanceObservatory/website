/**
 * The script copied embed code loads from `/embed.js`, which resizes each embed frame on the host
 * page to the height the embed posts. A host page that drops the script keeps the frame's fixed
 * `height` attribute.
 *
 * Pasted code lives for years, so the script's address is unversioned and its behaviour, and the
 * messages it reads and posts, change only by addition.
 *
 * The origin comes from the tag's `data-origin`, then from `document.currentScript.src`, so a host
 * that rewrites the script's address still resizes. A message counts only when it comes from that
 * origin and from the window of an iframe whose `src` is on it under `/embed/`.
 *
 * The frame's `height` attribute, read when the script first sees the frame, is a floor. The script
 * asks each frame for its height once and again on `load`, which covers an embed that posted before
 * the script ran.
 *
 * No React or `@/` imports, so `node --test` loads it.
 */

import { EMBED_HEIGHT_MESSAGE, EMBED_HEIGHT_RANGE, EMBED_HEIGHT_REQUEST } from './embedHeight.ts';

/** The `window` property with the registered frames and their floors by origin. An entry also marks
 *  that origin's listener as installed. */
export const EMBED_SCRIPT_FLAG = '__dfoEmbedHeight';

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
