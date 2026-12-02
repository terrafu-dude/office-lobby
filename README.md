# Hermes Office Lobby

A three.js office for your Hermes fleet — one app, embedded by both the web
dashboard and the Desktop app. Profiles walk the office, sit at desks when busy,
carry task papers, and show live thought/reply bubbles, with an event-driven
kanban and message log.

**Everything is in [PROJECT.md](PROJECT.md)** — architecture, run/install, data
contract, game design, and milestone status.

```bash
node tests/check.mjs                         # static checks
cd plugins/office-lobby/dashboard/web && python3 -m http.server 8080   # standalone demo
```
