/* Hermes web-dashboard plugin — "Office" tab.
   Registers an Office component that hosts the standalone three.js office
   scene in an iframe. The scene files (web/index.html, app.js, source.js,
   vendor/three.min.js, fixtures/) are served from this plugin's dashboard/
   directory by the dashboard at /dashboard-plugins/office-lobby/... — the same
   files that also run standalone at the repo root, so both stay in sync.

   Plain IIFE, no build step. Loads via dashboard/manifest.json. */
(function (global) {
  "use strict";
  var SDK = global.__HERMES_PLUGIN_SDK__;
  if (!SDK || !global.__HERMES_PLUGINS__) return;

  var React = SDK.React;
  var h = React.createElement;

  // Full URL of the office scene document. Derived from this bundle's own
  // <script src> (its parent directory + "/web/index.html") so it stays
  // correct under a HERMES_BASE_PATH subpath or a @profile-scoped asset URL.
  function sceneUrl() {
    var scripts = global.document.querySelectorAll(
      'script[data-hermes-plugin="office-lobby"]',
    );
    var src = scripts.length ? scripts[scripts.length - 1].src : "";
    if (!src) return "/dashboard-plugins/office-lobby/web/index.html";
    return src.replace(/\/(entry\.js)(\?.*)?$/, "/web/index.html");
  }

  function Office() {
    return h(
      "div",
      { style: { position: "relative", width: "100%", height: "100%", minHeight: "70vh" } },
      h("iframe", {
        src: sceneUrl(),
        title: "Hermes Office Lobby",
        allowFullScreen: true,
        style: {
          position: "absolute",
          inset: 0,
          width: "100%",
          height: "100%",
          border: "0",
          display: "block",
        },
      }),
    );
  }

  global.__HERMES_PLUGINS__.register("office-lobby", Office);
})(window);
