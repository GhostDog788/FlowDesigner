"""Browser integration tests for proposal, manual batch, layout and outline."""

import json
import re
import sys
from pathlib import Path
from tempfile import TemporaryDirectory
from threading import Thread

from playwright.sync_api import expect, sync_playwright

from flow_designer.edits import apply_edits
from flow_designer.project import export_project, import_project
from flow_designer.server import create_server

ROOT = Path(__file__).resolve().parents[1]


def exercise(browser, url):
    page = browser.new_page(
        viewport={"width": 1366, "height": 820}, reduced_motion="reduce"
    )
    errors = []
    page.on("pageerror", lambda e: errors.append(e.stack))
    page.set_default_timeout(4000)

    def post(route, data):
        response = page.request.post(url + "api/" + route, data=data)
        assert response.ok, response.text()
        return response.json()

    def get():
        return page.request.get(url + "api/workspace").json()

    def action(key):
        page.locator(f'[data-action="{key}"]:visible').first.click()

    def project_menu(key):
        action("projects")
        action(key)
        expect(q("#review")).to_be_visible()

    def saved():
        page.wait_for_function(
            "async () => !(await import('/app.js')).hasUnsavedChanges()"
        )
        expect(q("#workspace-error")).to_be_empty()
        return get()

    def close():
        page.keyboard.press("Escape")
        expect(q("dialog")).to_be_hidden()

    def check_width():
        assert q("dialog").evaluate("d => d.scrollWidth <= d.clientWidth+1")

    def run_preview():
        q("#review .primary").click()
        expect(q("#review-viewport")).to_be_visible()
        expect(q("#review-drawer")).to_be_hidden()

    def check_block_colors():
        # The selected step keeps its native type color. Split diagrams
        # preserve that palette for every step, including shared references.
        def matches_canvas(key):
            card = q(f'#review-viewport .review-card[data-key="block:{key}"]')
            original = q(f'#nodes [data-block="{key}"]')
            for prop in ("background-color", "color"):
                color = original.evaluate(
                    "(el, p) => getComputedStyle(el).getPropertyValue(p)", prop
                )
                expect(card).to_have_css(prop, color)

        matches_canvas("events")
        expect(q('.review-card.modified[data-key="block:events"] b')).to_be_visible()
        q('#review-layout [data-layout="split"]').click()
        matches_canvas("events")
        matches_canvas("open")
        q('#review-layout [data-layout="selected"]').click()

    def drop(*names):
        q("#choose-edits").evaluate(
            """(button, names) => {
                const dataTransfer = new DataTransfer()
                for (const name of names)
                    dataTransfer.items.add(new File(['[{"op":"layout"}]'], name))
                for (const type of ['dragover', 'drop'])
                    button.dispatchEvent(new DragEvent(type, {dataTransfer, cancelable:true}))
            }""",
            names,
        )

    q = page.locator
    raw = (ROOT / "examples/fileguard.flow").read_bytes()
    res = page.request.post(
        url + "api/import", data=raw, headers={"Content-Type": "application/zip"}
    )
    assert res.ok and res.json()["project"] == import_project(raw)
    page.goto(url, wait_until="networkidle")
    before = saved()
    key = {"id": before["id"], "revision": before["revision"]}
    project_menu("outline")
    expect(q("#review textarea")).to_have_value(re.compile("Inspect open"))
    q("#review select").select_option("all")
    q("#review input").check()
    page.wait_for_function(
        "() => document.querySelector('#review textarea').value.includes('STATUS_TIMEOUT')"
    )
    assert q("#review textarea").input_value().count("FLOW ") == 13
    close()
    assert saved() == before

    def version(name):
        button = q(f'#compare button[data-version="{name}"]')
        button.click()
        expect(button).to_have_attribute("aria-pressed", "true")
        if name != "changes":
            expect(q("#review-legend")).to_be_hidden()
            expect(q("#show-changes")).to_be_hidden()
            expect(q("#review-drawer")).to_be_hidden()
            expect(
                q("#review-viewport :is(.added,.modified,.removed,.nested,.focused)")
            ).to_have_count(0)
        check_width()

    diffs = q("#compare button[data-version=changes]")
    recents = q("#recent-list button span")
    project_menu("review")
    expect(q("#recent-proposals")).to_be_hidden()
    expect(q("#load-staged")).to_have_count(0)
    expect(q("#choose-edits")).to_be_focused()
    expect(q("#review .primary")).to_be_hidden()
    expect(q("#review textarea")).to_be_hidden()
    drop("one.json", "two.json")
    expect(q(".batch-error")).to_contain_text("Choose one JSON")
    drop("wrong.flow")
    expect(q(".batch-error")).to_contain_text("Choose one JSON")
    drop("my proposal.json")
    expect(q("#proposal-source")).to_have_text("my proposal.json")
    expect(q("#proposal-size")).to_have_text("1 operation")
    expect(q("#review .primary")).to_be_focused()
    q("#clear-edits").click()
    expect(q("#choose-edits")).to_be_focused()
    q("#review input[type=file]").set_input_files(
        {"name": "invalid.json", "mimeType": "application/json", "buffer": b"{"}
    )
    expect(q(".batch-error")).to_contain_text("Invalid JSON")
    expect(q("#review .primary")).to_be_disabled()
    q("#proposal-switch").click()
    q("#review textarea").fill('[{"op":"layout"}]')
    q("#proposal-switch").click()
    expect(q("#proposal-size")).to_have_text("1 operation")
    expect(q("#review .primary")).to_be_enabled()
    q("#clear-edits").click()
    expect(recents).to_have_text(["my proposal.json"])
    with page.expect_file_chooser() as chooser:
        q("#choose-edits").click()
    chooser.value.set_files(ROOT / "examples/fileguard-review.json")
    expect(q("#proposal-source")).to_have_text("fileguard-review.json")
    expect(q(".batch-error")).to_be_hidden()
    expect(q("#review textarea")).to_be_hidden()
    q("#proposal-switch").click()
    expect(q("#review textarea")).to_be_focused()
    expect(q("#review textarea")).to_have_value(re.compile("publish-failed"))
    q("#proposal-switch").click()
    expect(q("#review textarea")).to_be_hidden()
    run_preview()
    expect(q("#review-uses")).to_contain_text("2 placements")
    expect(q("#compare button")).to_have_text(["Before", "Changes", "After"])
    expect(diffs).to_have_attribute("aria-pressed", "true")
    expect(q(".review-label.added")).to_have_count(2)
    expect(q(".review-map g.removed")).to_have_count(1)
    expect(q("#review-drawer")).to_be_hidden()
    version("before")
    expect(q(".review-nodes")).to_contain_text("Count loss")
    expect(q(".review-map g")).to_have_count(6)
    expect(q('.review-map [data-edge="published"]')).to_have_count(0)
    version("after")
    expect(q(".review-nodes")).to_contain_text("Count drops")
    expect(q(".review-map g")).to_have_count(7)
    expect(q('.review-map [data-edge="e4"]')).to_have_count(0)
    version("changes")
    expect(q(".review-map g")).to_have_count(8)
    expect(q(".review-map g.removed .review-line")).not_to_have_attribute(
        "d", q('.review-map [data-edge="published"] .review-line').get_attribute("d")
    )
    q("#full-preview").click()
    expect(q("#review-actions")).to_be_hidden()
    expect(q("#review.full-preview")).to_be_visible()
    assert q("dialog").bounding_box()["width"] == 1366
    assert q("dialog").bounding_box()["height"] == 820
    expect(q(".review-label.added").first).to_be_visible()
    q(".review-card.modified .node-title strong").first.click()
    expect(q("#review-drawer")).to_be_hidden()
    expect(q("#selected-change")).to_be_visible()
    expect(q("#change-columns:visible")).to_contain_text("Count loss")
    expect(q("#change-columns:visible")).to_contain_text("Count drops")
    expect(q(".review-card.focused")).to_have_count(1)
    q("#show-changes").click()
    q(".change-list .removed button").click()
    expect(diffs).to_have_attribute("aria-pressed", "true")
    expect(q(".review-map .removed.focused")).to_have_count(1)
    q(".change-list .added button").last.click()
    expect(diffs).to_have_attribute("aria-pressed", "true")
    expect(q(".review-map .added.focused")).to_have_count(1)
    q("#drawer-close").click()
    q("#review-legend .removed").click()
    expect(q(".review-map .removed.focused")).to_have_count(1)
    q("#review-legend .added").click()
    expect(q('.review-label.focused[data-key="arrow:published"]').first).to_be_visible()
    q("#review-legend .added").click()
    expect(
        q('.review-label.focused[data-key="arrow:publish-failed"]').first
    ).to_be_visible()
    expect(q("#review-drawer")).to_be_hidden()

    def transform():
        # Hide/show the comparison panel while retaining the graph's
        # center and zoom relative to the resized viewport.
        return q(".review-world").evaluate("""el => {
            const m = new DOMMatrix(getComputedStyle(el).transform)
            const p = el.parentElement
            return [m.a, m.e - p.clientWidth / 2, m.f - p.clientHeight / 2]
        }""")

    q("#review-fit").click()
    fitted = transform()
    page.mouse.move(300, 240)
    page.mouse.wheel(0, -250)
    page.wait_for_function(
        """prior => new DOMMatrix(getComputedStyle(
            document.querySelector('.review-world')).transform).a !== prior""",
        arg=fitted[0],
    )
    zoomed = transform()
    page.mouse.down()
    page.mouse.move(415, 290, steps=6)
    page.mouse.up()
    assert zoomed != transform()
    moved = transform()
    for name in ("before", "after", "changes"):
        version(name)
        assert transform() == moved
    q("#review-viewport").focus()
    page.keyboard.press("f")
    assert transform() != moved
    page.keyboard.press("Escape")
    expect(q("#review.full-preview")).to_have_count(0)
    expect(q("#review-actions")).to_be_visible()
    q("#show-changes").click()
    expect(q("#review-list")).to_be_visible()
    expect(q(".change-list li.added")).to_have_count(2)
    expect(q(".change-list li.modified")).to_have_count(1)
    expect(q(".change-list li.removed")).to_have_count(1)
    close()
    assert saved() == before

    # Metadata-only changes and one-sided definitions need a readable fallback.
    for updates in [
        [{"op": "rename_project", "name": "Different project name"}],
        [{"op": "add_flow", "flow": "empty", "name": "New definition"}],
        [
            {"op": "remove_flow", "flow": "change"},
            {"op": "remove_block", "flow": "main", "id": "update"},
        ],
    ]:
        project_menu("review")
        q("#paste-edits").click()
        q("#review textarea").fill(json.dumps(updates))
        q("#review .primary").click()
        if updates[0]["op"] == "rename_project":
            expect(q("#change-columns")).to_contain_text("Different project name")
        elif updates[0]["op"] == "add_flow":
            expect(q(".review-card.added")).to_have_count(2)
            expect(q("#compare button").first).to_be_disabled()
            version("after")
            expect(q(".review-card.plain")).to_have_count(2)
        else:
            q("#review select").select_option(index=1)
            expect(q("#compare button").last).to_be_disabled()
            expect(q(".review-card.removed").first).to_be_visible()
            version("before")
            expect(q(".review-card.plain").first).to_be_visible()
        close()
        assert saved() == before

    operations = [
        {
            "op": "update_block",
            "flow": "main",
            "id": "events",
            "name": 'Event <script> & "test"',
        },
        {"op": "remove_block", "flow": "main", "id": "update"},
        {
            "op": "add_block",
            "flow": "main",
            "id": "extra",
            "name": "New step",
            "description": "Explains new step",
            "x": 350,
            "y": -180,
        },
        {
            "op": "add_arrow",
            "flow": "main",
            "id": "connect",
            "source": "events",
            "target": "extra",
            "label": "Extra",
        },
        {"op": "update_arrow", "flow": "service", "id": "e6", "label": "Timeout"},
    ]
    batch = {**key, "operations": operations}
    expected = post("preview", batch)
    post("propose", batch)
    requests = []
    page.on("request", lambda req: requests.append(req.url.split("/")[-1]))
    project_menu("review")
    expect(q("#review textarea")).to_have_value("")
    expect(q("#review .primary")).to_be_hidden()
    expect(recents).to_have_text(["fileguard-review.json", "my proposal.json"])
    q("#review input[type=file]").set_input_files(
        ROOT / "examples/fileguard-policy-13.json"
    )
    expect(q("#proposal-source")).to_have_text("fileguard-policy-13.json")
    expect(q("#proposal-size")).to_have_text("102 operations")
    assert "proposal" not in requests and "preview" not in requests
    run_preview()
    expect(q(".review-note")).to_contain_text("12 flows affected")
    check_block_colors()
    # Both reference buttons keep the same background at rest.
    nested = q('.review-card[data-key="block:open"]')
    plain = q('.review-card[data-key="block:update"]')
    expect(nested.locator("b")).to_be_visible()
    expect(plain.locator("b")).to_have_count(0)
    expect(nested.locator("[data-enter]")).to_have_accessible_name(
        "Open Inspect open · Changes inside"
    )
    for card in (nested, plain):
        expect(card.locator("[data-enter]")).to_have_css(
            "background-color", "rgba(0, 0, 0, 0)"
        )
    nested.locator("[data-enter]").click()
    expect(q("#review-flow option:checked")).to_have_text("Inspect open")
    q("#review-back").click()
    version("after")
    expect(nested.locator("b")).to_have_count(0)
    version("changes")
    q("#edit-batch").click()
    expect(q("#proposal-source")).to_have_text("fileguard-policy-13.json")
    expect(q("#review textarea")).to_be_visible()
    assert q("#review textarea").evaluate("el=>el.scrollTop") == 0
    close()
    assert saved() == before
    assert post("proposal", key)["operations"] == operations

    page.reload(wait_until="networkidle")
    project_menu("review")
    expect(q("#review textarea")).to_have_value("")
    expect(recents).to_have_text(
        ["fileguard-policy-13.json", "fileguard-review.json", "my proposal.json"]
    )
    recents.last.click()
    expect(q("#proposal-size")).to_contain_text("Saved copy")
    expect(q("#review textarea")).to_have_value('[{"op":"layout"}]')
    q("#clear-edits").click()
    expect(recents).to_have_text(
        ["my proposal.json", "fileguard-policy-13.json", "fileguard-review.json"]
    )
    drop("batch.json")
    expect(q("#proposal-source")).to_have_text("batch.json")
    q("#clear-edits").click()
    expect(recents).to_have_text(
        ["batch.json", "my proposal.json", "fileguard-policy-13.json"]
    )
    q("#review input[type=file]").set_input_files(
        {
            "name": "batch.json",
            "mimeType": "application/json",
            "buffer": json.dumps(operations).encode(),
        }
    )
    expect(q("#proposal-size")).to_have_text("5 operations")
    run_preview()
    expect(q(".review-map")).to_be_visible()
    check_width()
    expect(q(".change-list")).to_contain_text("Event <script>")
    expect(q("#review script")).to_have_count(0)
    expect(q(".review-map g.added")).to_have_count(2)
    expect(q(".review-card.added")).to_have_count(1)
    q("#full-preview").click()
    q("#review-plus").click()
    parent_view = transform()
    q('[data-key="block:open"] [data-enter]').click()
    expect(q("#review-back")).to_be_visible()
    expect(q("#review-flow option:checked")).to_have_text("Inspect open")
    q("#review-back").click()
    expect(q("#review-flow option:checked")).to_have_text("Windows minifilter")
    expect(q("#review-back")).to_be_hidden()
    assert transform() == parent_view
    q("#full-preview").click()
    expect(q(".review-map g.removed")).to_have_count(2)
    expect(q(".review-card.removed")).to_have_count(1)
    q("#review-fit").click()
    added = q(".review-card.added").bounding_box()
    removed = q(".review-card.removed").bounding_box()
    assert abs(added["y"] - removed["y"]) > added["height"]
    q(".review-card.removed [data-enter]").click()
    expect(q("#review-flow option:checked")).to_have_text("Track change")
    q("#review-back").click()
    version("before")
    expect(q(".review-nodes")).to_contain_text("Track change")
    expect(q(".review-nodes")).not_to_contain_text("New step")
    q("#review select").select_option(index=1)
    expect(q('#compare [data-version="before"]')).to_have_attribute(
        "aria-pressed", "true"
    )
    expect(q('.review-label[data-key="arrow:e6"]')).to_have_text("No reply")
    q('.review-label[data-key="arrow:e6"]').click()
    expect(q("#review-info")).to_be_visible()
    expect(q("#review-list")).to_be_hidden()
    version("changes")
    expect(q(".review-label.modified")).to_have_text("Timeout")
    q(".review-label.modified").click()
    expect(q("#change-columns:visible")).to_contain_text("No reply")
    expect(q("#change-columns:visible")).to_contain_text("Timeout")
    version("after")
    expect(q('.review-label[data-key="arrow:e6"]')).to_have_text("Timeout")
    close()
    assert saved() == before

    project_menu("review")
    expect(q("#review textarea")).to_have_value("")
    expect(recents).to_have_text(
        ["batch.json", "my proposal.json", "fileguard-policy-13.json"]
    )
    recents.first.click()
    expect(q("#proposal-size")).to_have_text("5 operations · Saved copy")
    run_preview()
    q("#review .primary").click()
    expect(q("dialog")).to_be_hidden()
    assert saved()["project"] == expected["project"]
    assert get()["revision"] == before["revision"] + 1
    action("undo")
    assert saved()["project"] == before["project"]
    action("redo")
    assert saved()["project"] == expected["project"]
    action("undo")
    assert saved()["project"] == before["project"]

    action("viewMenu")
    action("layout")
    expect(q(".review-map")).to_be_visible()
    version("before")
    version("after")
    version("changes")
    expect(q(".review-card.modified").first).to_be_visible()
    q("#review .primary").click()
    expect(q("dialog")).to_be_hidden()
    laid = saved()
    assert laid["project"]["flows"][0] != before["project"]["flows"][0]
    assert laid["project"]["flows"][1:] == before["project"]["flows"][1:]
    action("undo")
    assert saved()["project"] == before["project"]

    action("theme")
    page.set_viewport_size({"width": 390, "height": 844})
    project_menu("review")
    expect(q("#choose-edits")).to_be_visible()
    expect(recents).to_have_count(3)
    check_width()
    q("#paste-edits").click()
    expect(q(".proposal-actions button:visible")).to_have_text(
        ["Back", "Preview changes"]
    )
    expect(q("#review .primary")).to_be_disabled()
    q("#review textarea").fill("broken")
    q("#review .primary").click()
    expect(q(".batch-error")).to_contain_text("Invalid JSON")
    q("#review textarea").fill("[{}]")
    q("#review .primary").click()
    expect(q(".batch-error")).to_contain_text("Operation 1")
    q("#proposal-switch").click()
    expect(q("#choose-edits")).to_be_visible()
    q("#review input[type=file]").set_input_files(
        {
            "name": "batch.json",
            "mimeType": "application/json",
            "buffer": json.dumps(operations).encode(),
        }
    )
    page.wait_for_function(
        "() => document.querySelector('#review textarea').value.includes('update_block')"
    )
    expect(q('.proposal-actions [data-action="close"]')).to_be_visible()
    run_preview()
    check_block_colors()
    check_width()
    q("#full-preview").click()
    check_width()
    for name in ("after", "before", "changes"):
        version(name)
    q("#show-changes").click()
    q(".change-list .removed button").first.click()
    expect(diffs).to_have_attribute("aria-pressed", "true")
    expect(q("#change-columns:visible")).to_contain_text("Before")
    check_width()
    q("#full-preview").click()
    q("#edit-batch").click()
    run_preview()
    newer = get()
    edit = {
        "id": newer["id"],
        "revision": newer["revision"],
        "operations": [{"op": "rename_project", "name": "Newer version"}],
    }
    post("patch", edit)
    q("#review .primary").click()
    expect(q(".batch-error")).to_contain_text("changed")
    assert get()["project"] == {**before["project"], "name": "Newer version"}
    close()

    # History follows project and definition IDs across revisions and reloads.
    page.set_viewport_size({"width": 1366, "height": 820})
    page.reload(wait_until="networkidle")
    q('[data-block="open"] [data-action="inside"]').click()
    expect(q("#trail")).to_contain_text("Inspect open")
    project_menu("review")
    drop("child.json")
    expect(q("#proposal-source")).to_have_text("child.json")
    q("#clear-edits").click()
    expect(recents).to_have_text(["child.json"])
    close()
    action("back")
    project_menu("review")
    expect(recents).to_have_text(
        ["batch.json", "my proposal.json", "fileguard-policy-13.json"]
    )
    q("#clear-recent").click()
    expect(q("#recent-proposals")).to_be_hidden()
    close()
    q('[data-block="open"] [data-action="inside"]').click()
    project_menu("review")
    expect(recents).to_have_text(["child.json"])
    close()
    action("back")
    project_menu("review")
    drop("parent.json")
    expect(q("#proposal-source")).to_have_text("parent.json")
    q("#clear-edits").click()
    expect(recents).to_have_text(["parent.json"])
    close()
    assert page.request.post(
        url + "api/import", data=raw, headers={"Content-Type": "application/zip"}
    ).ok
    page.reload(wait_until="networkidle")
    project_menu("review")
    drop("second-project.json")
    expect(q("#proposal-source")).to_have_text("second-project.json")
    q("#clear-edits").click()
    expect(recents).to_have_text(["second-project.json"])
    assert "proposal" not in requests
    close()
    assert not errors, errors
    print(
        "Outline, preview, cancellation, undo/redo, layout, mobile, file upload and stale edit passed"
    )
    page.close()


def check_examples(browser, url):
    """Check actual label placement and rendered cards on every laid-out flow."""
    page = browser.new_page(
        viewport={"width": 1366, "height": 820}, reduced_motion="reduce"
    )
    page.set_default_timeout(4000)
    errors = []
    page.on("pageerror", lambda e: errors.append(e.stack))
    count = 0
    for name in ("fileguard", "flight-417"):
        project = import_project((ROOT / "examples" / (name + ".flow")).read_bytes())
        project = apply_edits(project, [{"op": "layout"}])
        for flow in project["flows"]:
            project["trail"] = [{"flow": flow["id"], "via": None, "view": None}]
            response = page.request.post(
                url + "api/import",
                data=export_project(project),
                headers={"Content-Type": "application/zip"},
            )
            assert response.ok, response.text()
            page.goto(url)
            page.locator("#nodes .node").first.wait_for()
            page.evaluate("() => document.fonts.ready")
            expect(page.locator(".wire")).to_have_count(len(flow["arrows"]))
            expect(page.locator(".label")).to_have_count(
                sum(bool(a["label"]) for a in flow["arrows"])
            )
            for expanded in (False, True):
                toggle = "expandAll" if expanded else "collapseAll"
                control = page.locator(f"[data-action={toggle}]")
                if control.is_enabled():
                    control.click()
                    page.wait_for_function(
                        "async () => !(await import('/app.js')).hasUnsavedChanges()"
                    )
                faults = page.evaluate("""() => {
                    const nodes = [...document.querySelectorAll('.node')].map(n=>n.getBoundingClientRect())
                    const overlaps=nodes.filter((a,i)=>nodes.slice(i+1).some(
                        b => a.left<b.right && b.left<a.right && a.top<b.bottom && b.top<a.bottom))
                    const hidden=[...document.querySelectorAll('.label')]
                        .filter(el=>el.hidden || el.textContent==='…' || el.scrollHeight>el.clientHeight+1)
                    return [...overlaps,...hidden.map(el=>el.title)]
                }""")
                assert not faults, (name, flow["id"], expanded, faults)
            count += 1
    assert not errors, errors
    print(
        f"{count} automatic layouts passed collapsed and expanded card and label checks"
    )
    page.close()


if __name__ == "__main__":
    with TemporaryDirectory() as tmp, sync_playwright() as pw:
        server = create_server(0, Path(tmp) / "review.sqlite3")
        Thread(target=server.serve_forever, daemon=True).start()
        browser = getattr(pw, sys.argv[1] if len(sys.argv) > 1 else "chromium").launch()
        try:
            url = f"http://127.0.0.1:{server.server_port}/"
            exercise(browser, url)
            check_examples(browser, url)
        finally:
            browser.close()
            server.shutdown()
            server.server_close()
