# Ganfan Games

A small collection of browser games from Ganfan: <https://games.ganfan.org>

## Games

| Game | Route |
| --- | --- |
| Minesweeper | `/mine-sweeper` |
| Not Tetris 2 | `/nottetris2` |

## Development

Requires Node.js and npm.

```bash
npm install
npm start
```

The dev server runs at <http://localhost:9093>.

## Checks

```bash
npm run typecheck
npm run lint
npm run prettier:check
```

## Build and deploy

```bash
npm run build:prod   # outputs to dist/
npm run deploy       # builds and publishes dist/ to the gh-pages branch
```

The site is served by GitHub Pages at `games.ganfan.org`.

## Structure

- `src/pages` — one directory per game, with its styles and Redux slice
- `src/components/AppShell` — shared header and layout
- `webpack/` — build configuration for development and production

## License

MIT. This project started from
[ts-redux-react-realworld-example-app](https://github.com/angelguzmaning/ts-redux-react-realworld-example-app);
the original copyright notice is kept in [LICENSE](./LICENSE).
