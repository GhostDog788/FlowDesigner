# Development

[Run Flow Designer](../README.md#run-locally) with Python 3.11 or later. Both entry points work from a checkout without a package install or frontend build. If the default port is busy, use `python3 designer.py --port 8766` and pass `--port 8766` to commands that access the running server.

## Where to make changes

| Area | Files |
| --- | --- |
| Start the editor or run a command | [designer.py](../designer.py) and [flow.py](../flow.py) call the Python package |
| Local HTTP server and SQLite workspace | [flow_designer/server.py](../flow_designer/server.py) |
| CLI, project validation and `.flow` archives | [cli.py](../flow_designer/cli.py) and [project.py](../flow_designer/project.py) |
| Edits, automatic layout and outlines | [edits.py](../flow_designer/edits.py), [layout.py](../flow_designer/layout.py) and [read.py](../flow_designer/read.py) |
| Page, application state and shared styles | [web/index.html](../web/index.html), [app.js](../web/app.js) and [style.css](../web/style.css) |
| Inline editing and panel resizing | [web/editor/](../web/editor/) |
| Graph model, block rendering and arrow routing | [web/graph/](../web/graph/) |
| Proposal picker, comparison views and preview navigation | [web/review/](../web/review/) |
| Fonts, icons and licenses | [web/assets/](../web/assets/) |
| Sample projects and proposals | [examples/](../examples/) |
| Automated checks | [tests/](../tests/) |

The server builds its list of browser files at startup. Reload the browser after editing existing JavaScript or CSS. Restart the server after changing Python code or adding, moving or renaming browser files.

The local workspace stays in `data/` and Git ignores it. See [moving the workspace](guide.md#move-the-whole-workspace) for backup instructions.

## Run the tests

Run commands from the repository root. Tests use temporary databases.

```sh
python3 -m unittest discover -s tests -v
```

This covers the server, saved projects, validation, editing, the CLI and revision conflicts. To check arrow routing and label placement separately, use Node.js 22 or later.

```sh
node tests/routing.mjs
```

### Browser tests

The browser suites use Playwright. With [uv](https://docs.astral.sh/uv/), install the test browsers once.

```sh
uv run --with playwright python -m playwright install chromium firefox
```

Run the suites that cover your change.

```sh
uv run --with playwright python -m tests.browser
uv run --with playwright python -m tests.reading
uv run --with playwright python -m tests.inline
uv run --with playwright python -m tests.review
uv run --with playwright python -m tests.comparison
```

The first suite covers the editor in Chromium. The other four also accept `firefox` as their final argument, for example `uv run --with playwright python -m tests.reading firefox`.

## References

- [Automation and HTTP API](automation.md)
- [Design brief and earlier studies](design/README.md)
- [Issue log and regression screenshots](issues/README.md)
- Bundled licenses for [Inter](../web/assets/Inter-LICENSE), [Roboto](../web/assets/Roboto-LICENSE) and [Lucide](../web/assets/Lucide-LICENSE)
