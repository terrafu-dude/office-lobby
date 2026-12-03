# Crew assets — generated, not committed

This directory holds the **Voxel Office Crew** character models used by the
office scene. Its contents are **not part of this repository**: the pack's
licence ([`LICENSE.txt`](LICENSE.txt) after import) allows use in personal and
commercial projects but forbids redistributing the assets, so they never ship
with the repo or the git-installable plugin.

Build them locally from your own copy of the original pack:

```bash
python3 tools/import-crew.py --zip ~/Downloads/Voxel_Office_Crew.zip
python3 tools/import-crew.py --check      # verify
```

The importer writes, git-ignored:

| File | Contents |
|---|---|
| `<Name>.json` | the pack's `.glb` bytes, unchanged (the dashboard only serves allowlisted suffixes) |
| `LICENSE.txt` | the pack licence, verbatim |
| `README.txt` | the pack readme, verbatim |
| `IMPORT.json` | sizes and sha256 per character |

Without this step the app still runs — agents fall back to the built-in
procedural figures — but you won't see the crew characters.

Characters: Atlas, Nova, Forge, Quill, Dock, Echo, Byte, Sentry, Pulse, Tally.
Pack by **Wild Ember Goods** — <https://wild-ember-goods.itch.io>. See
[`CREDITS.md`](../../../../CREDITS.md) for the full attribution.
