"""office-lobby — agent-side module (intentionally no tools or hooks).

The plugin is UI-first: ONE three.js app lives in ``dashboard/web/`` and is
embedded by both hosts —

  * ``dashboard/entry.js``  → the dashboard "Office" tab
  * ``desktop/plugin.js``   → the Hermes Desktop "Office" page

A top-level ``plugin.yaml`` makes Hermes treat the package as a unified Python
plugin and import it, so this module must exist. It registers nothing: the
plugin exposes no tools and makes no host-owned LLM calls.
"""
from __future__ import annotations


def register(ctx):  # noqa: ARG001 - signature required by the plugin loader
    """No agent-side surface; the UI talks to Hermes over its own HTTP/WS APIs."""
    return None
