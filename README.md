# Bomb Tactics
Turn-based Strategy Game

## Current Status

Phase 4 (Pixel Art) — In progress. See [docs/roadmap.md](/docs/roadmap.md) for the full phase breakdown.

## Prerequisites

To build and run this project, you need to install **Go** and **Node.js** (with npm) on your system.

Install frontend dependencies once:

```bash
cd web && npm install
```

---

## Usage

### For Development

Build the project and run the Web Server (must be running first — the frontend proxies API calls to it):

```bash
make run-server
```

Start the frontend dev server:

```bash
make web-dev
```

Then go to http://localhost:5173.

### Local Production-Mode Run

Execute the following:

```bash
make web-build
make run-server
```

Then go to http://localhost:8080.

### Player Cookies and REST Clients

Creating or rematching a match sets one cookie per team, `team1-token` and `team2-token`. Every request that changes a match needs them, so a REST client keeps a cookie jar (`curl -c jar.txt -b jar.txt`).

The cookies are `Secure`, so a browser sends them only over HTTPS. Set `INSECURE_COOKIES=1` (`true` also works) to drop `Secure` when you serve the game over plain HTTP, for example on `http://localhost` in Safari, which does not keep a `Secure` cookie there. `make run-server` sets it.

---

[Visit oscarhkli.com for more](https://oscarhkli.com/)