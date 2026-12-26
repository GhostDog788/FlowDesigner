# Flow Designer

Flow Designer is a local flowchart editor for mapping how a program works. Connect steps with labeled arrows, open a block to see the steps inside it, and reuse the same flow in several branches.

## Run locally

You need **Python 3.11 or later** and a browser. There are no packages to install or frontend build steps.

Run this command from the repository root.

```sh
python3 designer.py
```

On Windows, use `py designer.py`. If you use [uv](https://docs.astral.sh/uv/), run `uv run designer.py`.

Open **[127.0.0.1:8765](http://127.0.0.1:8765)**. Keep the terminal open while you work. Press **Ctrl+C** to stop the server.

## Try the sample

A new workspace opens **CSV Processor**. Both branches use the same **Read CSV** flow. One displays a preview and the other saves the records.

![CSV Processor in dark mode. The Import branch is selected, and Details shows both uses of Read CSV.](docs/images/editor.png)

1. Select the lower **Read CSV** block. **Details** shows where the Import branch goes next.
2. Click **↗** to explore the shared flow. Right-click the canvas and choose **Go back** to return.
3. Double-click empty space to add a block. Drag from a connection point to another block to draw an arrow.

Changes save automatically to `data/designer.sqlite3`. To share one project, choose **Export .flow** from the project menu. Use **Import project…** to open [Flight 417](examples/flight-417.flow) or [FileGuard](examples/fileguard.flow) as a separate project.

## Learn more

- [Editor guide](docs/guide.md) · Shortcuts, reusable flows, reviewing changes and backups
- [Automation](docs/automation.md) · Command-line tools and the local HTTP API
- [AI editing guide](docs/ai/README.md) · Prepare and verify proposed graph changes
- [Development](docs/development.md) · Repository layout, tests and design notes
