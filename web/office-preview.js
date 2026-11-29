/**
 * office-preview — temporary dashboard bridge for the sprite preview.
 *
 * Sidebar-only (no floating button): adds an "Office" nav item in the left
 * sidebar, like the Kanban/plugin nav entries, that opens the static
 * composed-sprite mock at /office-mockup.html — a preview of what the flat
 * top-down tile set + seated agent sprites build together.
 *
 * Vanilla; injected into the dashboard via index.html. No credentials, no
 * engine. Swapped out for the live sidebar engine route once it renders (M0/M1).
 */
(function () {
  'use strict'
  var PREVIEW = '/office-mockup.html'

  function openPreview() { window.open(PREVIEW, '_blank') || (window.location.href = PREVIEW) }

  function ensure() {
    if (document.getElementById('office-nav-item')) return
    var host = null
    try { host = document.querySelector('[aria-label="Navigation"]') } catch (e) {}
    if (!host) {
      var all = document.querySelectorAll('*')
      for (var i = 0; i < all.length; i++) {
        var e = all[i]
        if (!e.children.length && (e.textContent || '').trim() === 'SESSIONS') {
          host = e.closest('nav') || e.parentElement; break
        }
      }
    }
    if (!host) return
    var list = host.closest('[role=navigation], nav, [class*="nav"]') || host.parentElement
    var it = document.createElement('button')
    it.id = 'office-nav-item'
    it.style.cssText =
      'cursor:pointer;display:flex;align-items:center;gap:8px;width:100%;background:transparent;border:0;' +
      'color:#cbd5e1;font:600 12px ui-sans-serif;letter-spacing:.08em;text-align:left;padding:8px 12px;' +
      'margin:2px 0;border-radius:6px;text-transform:uppercase;'
    it.innerHTML = '<span>🏢</span><span>Office</span>'
    it.onclick = openPreview
    list.appendChild(it)
  }
  if (typeof MutationObserver !== 'undefined') {
    new MutationObserver(function () { try { ensure() } catch (e) {} })
      .observe(document.body || document, { subtree: true, childList: true })
  }
  setTimeout(ensure, 1200)
})()
