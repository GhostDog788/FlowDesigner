"""Run with python -m tests.reading [chromium|firefox] and Playwright installed."""

import sys
from itertools import pairwise
from pathlib import Path
from tempfile import TemporaryDirectory
from threading import Thread

from playwright.sync_api import expect, sync_playwright

from flow_designer.project import example, export_project, import_project
from flow_designer.server import create_server


def stress_project():
    project = example()
    main = project["flows"][0]
    main["view"] = {"x": 760, "y": 475, "zoom": 0.5}
    main["entry"] = "s0"
    main["blocks"] = []
    main["arrows"] = []
    for i in range(30):
        row, col = divmod(i, 5)
        main["blocks"].append(
            {
                "id": f"s{i}",
                "name": f"Step {i}",
                "icon": "box",
                "description": f"Description of {i}",
                "x": (col if row % 2 == 0 else 4 - col) * 380,
                "y": row * 190,
            }
        )
        if i:
            main["arrows"].append(
                {
                    "id": f"e{i}",
                    "source": f"s{i - 1}",
                    "target": f"s{i}",
                    "label": f"After {i}",
                }
            )
    for name, start, end in [
        ("Retry", 8, 8),
        ("Again", 4, 0),
        ("Skip", 0, 3),
        ("Other", 1, 6),
    ]:
        main["arrows"].append(
            {"id": name, "source": f"s{start}", "target": f"s{end}", "label": name}
        )
    for i in range(200):
        flow = example()["flows"][1]
        flow.update(id=f"f{i}", name=f"Level {i}")
        if i:
            flow["blocks"][1] = {"id": "parse", "x": 0, "y": 0, "ref": f"f{i - 1}"}
        project["flows"].append(flow)
    return project


def check_group_drag(page, saved):
    q = page.locator
    mouse = page.mouse
    press = page.keyboard.press
    frame = q("#group-frame")
    grip = q('#selection [data-action="move"]')
    first = q('[data-block="previewCsv"]')
    second = q('[data-block="preview"]')

    def positions():
        return {
            b["id"]: (b["x"], b["y"])
            for b in saved()["flows"][0]["blocks"]
            if not b.get("kind")
        }

    def begin(target, dx, dy):
        rect = target.bounding_box()
        x, y = rect["x"] + rect["width"] / 2, rect["y"] + rect["height"] / 2
        mouse.move(x, y)
        mouse.down()
        mouse.move(x + dx, y + dy, steps=4)
        expect(q("#canvas.moving")).to_have_count(1)

    def check_delta(before, after, dx, dy):
        scale = q("#canvas").evaluate("el => +el.style.getPropertyValue('--z')")
        for name, (x, y) in before.items():
            if name in ("previewCsv", "preview"):
                assert abs((after[name][0] - x) * scale - dx) < 1
                assert abs((after[name][1] - y) * scale - dy) < 1
            else:
                assert after[name] == (x, y)

    # Start in empty space and enclose the upper row.
    a, b = first.bounding_box(), second.bounding_box()
    mouse.move(a["x"] - 14, a["y"] - 16)
    mouse.down()
    mouse.move(b["x"] + b["width"] + 14, b["y"] + b["height"] + 16, steps=5)
    mouse.up()
    expect(frame).to_be_visible()
    expect(q(".node.selected")).to_have_count(2)
    original = positions()
    # The middle of the selection is over the internal connection.
    begin(frame, -40, 66)
    assert positions() == original
    mouse.up()
    moved = positions()
    check_delta(original, moved, -40, 66)
    expect(frame).to_be_visible()
    press("Control+z")
    assert positions() == original
    press("Control+Shift+z")
    assert positions() == moved
    press("Control+z")
    first.locator("strong").click()
    second.locator("strong").click(modifiers=["Shift"])
    begin(grip, 50, 60)
    press("Escape")
    mouse.up()
    expect(frame).to_be_visible()
    assert positions() == original
    begin(grip, 10, 35)
    mouse.up()
    check_delta(original, positions(), 10, 35)
    page.keyboard.down("Shift")
    begin(second.locator("strong"), -10, -35)
    mouse.up()
    page.keyboard.up("Shift")
    assert positions() == original
    first.locator(".disclosure").click()
    begin(first.locator(".inline-description"), -30, 23)
    mouse.up()
    check_delta(original, positions(), -30, 23)
    first.locator(".disclosure").click()
    grip.click()
    mouse.click(740, 330)
    box = frame.bounding_box()
    assert abs(box["x"] + box["width"] / 2 - 740) < 1
    assert abs(box["y"] + box["height"] / 2 - 330) < 1
    for _ in range(4):
        press("Control+z")
    assert positions() == original
    page.reload(wait_until="networkidle")
    assert positions() == original
    print("Group drag, spacing, click-to-place, cancel, undo and redo passed")


def check_operation_picker(page):
    dialog = page.locator("dialog")
    width = dialog.bounding_box()["width"]
    toggle = dialog.locator("#change-op")
    toggle.click()
    assert dialog.bounding_box()["width"] == width
    # Both the selection and its explanation must stay clear of the
    # fixed actions, including after keyboard navigation on a phone.
    for key in ("ArrowLeft", "ArrowRight"):
        page.keyboard.press(key)
        choice = dialog.locator("input:checked")
        expect(choice).to_be_focused()
        expect(dialog.locator(".operation-hint")).to_contain_text(
            choice.get_attribute("aria-description")
        )
        assert dialog.evaluate("""el => {
            const rect = s => el.querySelector(s).getBoundingClientRect()
            const option = rect('input:checked')
            const hint = rect('.operation-hint')
            return rect('#change-op').bottom <= option.top && option.bottom <= hint.top
                && hint.bottom <= rect('footer').top + 1
        }""")
    page.keyboard.press("Escape")
    expect(toggle).to_be_focused()
    expect(dialog.locator("#picker")).to_be_hidden()


def run(browser, url):
    page = browser.new_page(
        viewport={"width": 1280, "height": 720}, reduced_motion="reduce"
    )
    page.set_default_timeout(3500)
    errors = []
    page.on("pageerror", lambda error: errors.append(error.stack))
    page.goto(url, wait_until="networkidle")
    q = page.locator
    press = page.keyboard.press

    def act(action):
        q(f'[data-action="{action}"]:visible').first.click()

    def card(name):
        return q(f'[data-block="{name}"]')

    def saved():
        pending = page.evaluate_handle(
            "async () => (await import('/app.js')).hasUnsavedChanges"
        )
        page.wait_for_function("fn => !fn()", arg=pending)
        pending.dispose()
        return page.request.get(url + "api/workspace").json()["project"]

    def size(w, h):
        page.set_viewport_size({"width": w, "height": h})
        page.evaluate(
            "() => new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r)))"
        )
        assert page.evaluate(
            "document.querySelector('header').scrollWidth <= innerWidth"
        )

    saved()
    check_group_drag(page, saved)
    card("previewCsv").locator("strong").click()
    expect(q("#inspector")).to_be_visible()
    expect(q(".connection").first).to_contain_text("Show preview")
    connection = q(".connection").first.bounding_box()
    panel = q("#inspector").bounding_box()
    assert connection["y"] + connection["height"] < panel["y"] + panel["height"]
    assert (
        card("preview").bounding_box()["x"] + card("preview").bounding_box()["width"]
        <= 970
    )
    expect(q(".wire.trace")).to_have_count(2)
    act("uses")
    expect(q("dialog")).to_contain_text("Import → Save records")
    q("dialog button").filter(has_text="Import →").click()
    act("openRef")
    expect(q("#trail")).to_contain_text("via Import")
    expect(q("#return")).to_contain_text("Save records")
    card("check").locator("strong").click()
    q("#inspector [data-action=edit]").click()
    expect(q("dialog .scope")).to_contain_text("both uses")
    q("#change-op").click()
    press("Escape")
    expect(q("dialog")).to_be_visible()
    expect(q("#picker")).to_be_hidden()
    press("Escape")
    menu = q("#menu")
    card("check").click(button="right")
    expect(menu.locator("button")).to_have_text(["Go back", "Create block"])
    menu.get_by_role("button", name="Go back").click()
    expect(menu).to_be_hidden()
    expect(card("importCsv")).to_have_class("node shared selected")

    # At the root there is no previous flow. Keep both actions visible,
    # skip the disabled one and keep the menu within the window.
    canvas = q("#canvas")
    area = canvas.bounding_box()
    page.mouse.click(
        area["x"] + area["width"] - 8,
        area["y"] + area["height"] - 8,
        button="right",
    )
    expect(menu.get_by_role("button", name="Go back")).to_be_disabled()
    expect(menu.get_by_role("button", name="Create block")).to_be_focused()
    box = menu.bounding_box()
    assert box["x"] + box["width"] <= page.viewport_size["width"]
    assert box["y"] + box["height"] <= page.viewport_size["height"]
    press("Escape")
    expect(menu).to_be_hidden()
    expect(canvas).to_be_focused()
    expect(card("importCsv")).to_have_class("node shared selected")
    press("c")
    press("Enter")
    expect(q("#dialog-title")).to_have_text("Choose destination")
    press("Escape")
    press("Escape")
    act("fit")
    before = saved()

    # Placement uses the original canvas point, even after moving to the menu.
    area = canvas.bounding_box()
    x, y = round(area["x"] + area["width"] / 2), round(area["y"] + 100)
    page.mouse.dblclick(x, y)
    expect(q("#dialog-title")).to_have_text("Add block")
    expect(q("dialog [name=name]")).to_be_focused()
    check_operation_picker(page)
    press("Escape")
    assert saved() == before
    page.mouse.click(x, y, button="right")
    menu.get_by_role("button", name="Create block").click()
    q("dialog [name=name]").fill("From canvas")
    press("Enter")
    created = q(".node.selected")
    expect(created).to_contain_text("From canvas")
    box = created.bounding_box()
    assert abs(box["x"] + box["width"] / 2 - x) < 1
    assert abs(box["y"] + box["height"] / 2 - y) < 1
    press("Control+z")
    assert saved() == before
    print("Canvas menu navigation, dismissal and block placement passed")

    draft = q("#draft[d]")

    def drag_arrow(source, target, escape=False):
        source.hover()
        page.mouse.down()
        page.mouse.move(*target, steps=4)
        expect(draft).to_have_count(1)
        if escape:
            press("Escape")
            expect(draft).to_have_count(0)
        page.mouse.up()

    def cancelled():
        expect(draft).to_have_count(0)
        expect(q(".node.source")).to_have_count(0)
        expect(q("#canvas")).to_have_attribute("data-mode", "select")
        expect(q("dialog")).to_be_hidden()
        assert saved() == before

    port = card("preview").locator(".port.right")
    start, end = card("preview").bounding_box(), card("save").bounding_box()
    destination = end["x"] + end["width"] / 2, end["y"] + end["height"] / 2
    # Drop in empty space above the upper row, then cancel over a valid
    # destination. Releasing after Escape must not open the arrow dialog.
    drag_arrow(port, (start["x"], start["y"] - 60))
    cancelled()
    port.drag_to(q(".boundary.entry"))
    expect(q("#toast")).to_contain_text("Connect Entry")
    cancelled()
    act("connect")
    drag_arrow(card("preview"), destination, escape=True)
    cancelled()
    # A successful drop hands the preview to the dialog until it closes.
    drag_arrow(port, destination)
    expect(q("#dialog-title")).to_have_text("Add arrow")
    expect(draft).to_have_count(1)
    press("Escape")
    cancelled()
    for cancel in ("Cancel", "Escape", "Close"):
        act("connect")
        card("preview").click()
        card("save").click()
        expect(q("dialog")).to_contain_text("replaces the automatic exit")
        if cancel == "Escape":
            press("Escape")
        else:
            q("dialog").get_by_role("button", name=cancel, exact=True).click()
        assert saved() == before
    page.reload(wait_until="networkidle")
    assert saved() == before
    press("c")
    press("Enter")
    q("dialog input").fill("Show preview")
    press("Enter")
    q("dialog input").fill("Save records")
    press("Enter")
    q("dialog input").fill("Confirmed")
    press("Enter")
    expect(q(".label").filter(has_text="Confirmed")).to_have_count(1)
    press("Control+z")
    assert saved() == before
    # Two opposing arrows between the same cards should run straight across.
    act("connect")
    card("preview").click()
    card("previewCsv").click()
    q("dialog input").fill("Try again")
    press("Enter")
    reverse = q(".label").filter(has_text="Try again")
    expect(reverse).to_be_visible()
    press("Escape")

    def check_pair(wide):
        left = card("previewCsv").bounding_box()
        right = card("preview").bounding_box()
        center = (left["x"] + left["width"] + right["x"]) / 2
        for i, label in enumerate((q(".label[data-edge=c]"), reverse)):
            edge = label.get_attribute("data-edge")
            # Measure the path itself, excluding its wide transparent hit area.
            line = q(f'.wire[data-edge="{edge}"] .hit').evaluate("""p => {
                const box = p.getBBox()
                const mid = p.getPointAtLength(p.getTotalLength()/2).matrixTransform(p.getScreenCTM())
                return {height: box.height, width: box.width, y: mid.y}
            }""")
            text = label.bounding_box()
            assert line["height"] <= 2 and line["width"] > 0
            assert abs(text["x"] + text["width"] / 2 - center) < 1
            if wide:
                assert abs(text["y"] + text["height"] / 2 - line["y"]) < 1
            elif i == 0:
                assert text["y"] + text["height"] < line["y"]
            else:
                assert text["y"] > line["y"]

    check_pair(wide=False)
    # Widen the gap and slightly misalign the ports as in the reported case.
    right = card("preview").locator("strong").bounding_box()
    page.mouse.move(right["x"] + 5, right["y"] + 5)
    page.mouse.down()
    page.mouse.move(right["x"] + 105, right["y"] + 6, steps=5)
    page.mouse.up()
    check_pair(wide=True)
    press("Control+z")
    check_pair(wide=False)
    # Stagger the same pair with both descriptions open. Test actual SVG
    # curves, including any bridges, in addition to the routing waypoints.
    for name in ("previewCsv", "preview"):
        card(name).locator(".disclosure").click()
    right = card("preview").locator("strong").bounding_box()
    page.mouse.move(right["x"] + 5, right["y"] + 5)
    page.mouse.down()
    page.mouse.move(right["x"] + 53, right["y"] - 93, steps=8)
    page.mouse.up()
    lines = []
    for label in (q(".label[data-edge=c]"), reverse):
        expect(label).to_be_visible()
        edge = label.get_attribute("data-edge")
        line = q(f'.wire[data-edge="{edge}"] .hit')
        assert line.get_attribute("d").count("Q") == 2
        samples = line.evaluate("""p => Array.from({length: 101}, (_, i) => {
            const pt = p.getPointAtLength(i * p.getTotalLength() / 100)
            return DOMPoint.fromPoint(pt).matrixTransform(p.getScreenCTM()).toJSON()
        })""")
        # No backtracking along either axis.
        for axis in ("x", "y"):
            coords = [pt[axis] for pt in samples]
            assert abs(coords[0] - coords[-1]) > 50
            assert all(
                (b - a) * (1 if coords[-1] > coords[0] else -1) >= -0.01
                for a, b in pairwise(coords)
            )
        lines.append(samples)
    assert all(
        (p["x"] - q2["x"]) ** 2 + (p["y"] - q2["y"]) ** 2 > 12**2
        for p in lines[0]
        for q2 in lines[1]
    )
    press("Control+z")
    for name in ("previewCsv", "preview"):
        card(name).locator(".disclosure").click()
    press("Control+z")
    assert saved() == before
    print("Straight and staggered two-way connections passed")
    card("save").click()
    act("keep")
    assert not any(
        a.get("auto") and a["source"] == "save" for a in saved()["flows"][0]["arrows"]
    )
    press("Control+z")
    press("Escape")
    q(".label[data-edge=c]").dblclick()
    long_label = "If the file is valid and the user may view it"
    q(".inline-editor[name=label]").fill(long_label)
    press("Enter")
    press("Escape")
    label = q(".label[data-edge=c]")
    expect(label).to_be_visible()
    assert label.evaluate("""el=>{
      const a=el.getBoundingClientRect()
      return [...document.querySelectorAll('.node')].every(node=>{
        const b=node.getBoundingClientRect()
        return a.left>=b.right || a.right<=b.left || a.top>=b.bottom || a.bottom<=b.top
      })
    }""")
    press("/")
    q("#search").fill("may view")
    act("findArrow")
    expect(q("#inspector [name=label]")).to_have_value(long_label)
    press("Escape")
    q("#canvas").focus()
    # Entry, first connection, Read command, Preview, then choose Import.
    for key in ("ArrowRight",) * 4 + ("ArrowDown", "ArrowRight"):
        press(key)
    expect(q('.reference-list [aria-current="true"]')).to_have_text("Import")
    expect(q(".connection").first).to_contain_text("Save records")
    press("Shift+F10")
    expect(q("#menu button").first).to_be_focused()
    press("Escape")
    expect(q("#inspector [data-action=more]")).to_be_focused()
    q("#canvas").focus()
    old = saved()
    press("Shift+ArrowRight")
    assert saved()["flows"][0]["blocks"] != old["flows"][0]["blocks"]
    press("Control+z")
    assert saved() == old
    act("toggle")
    print(
        "Branch context, keyboard connection, cancel, undo, automatic exit and long labels passed"
    )
    for w, h in [
        (1920, 1080),
        (1440, 900),
        (1366, 820),
        (1280, 720),
        (1024, 768),
        (941, 800),
        (940, 800),
        (768, 1024),
    ]:
        size(w, h)
        assert (
            q("#tools").bounding_box()["x"] + q("#tools").bounding_box()["width"]
            < q("#zoom").bounding_box()["x"]
        )
    size(390, 844)
    expect(q("#read-path")).to_be_visible()
    old = saved()
    q(".path-link").filter(has_text="Import").click()
    q(".path-link.incoming").first.click()
    expect(q(".path-link.outgoing").filter(has_text="Import")).to_contain_text(
        "Already visited"
    )
    act("editPath")
    expect(q("#dialog-title")).to_have_text("Edit block")
    check_operation_picker(page)
    press("Escape")
    q(".path-link.outgoing").filter(has_text="Import").click()
    expect(q("#inspector")).to_be_hidden()
    expect(q(".path-link.outgoing").first).to_contain_text("Save records")
    q(".path-item button").first.click()
    expect(q(".connection").first).to_contain_text("Save records")
    act("closeInspector")
    act("canvas")
    expect(q("#inspector")).to_be_visible()
    box = card("importCsv").bounding_box()
    assert box["y"] + box["height"] < q("#tools").bounding_box()["y"]
    assert box["x"] >= 0 and box["x"] + box["width"] <= 390
    act("path")
    size(320, 700)
    expect(q(".path-item")).to_contain_text("Read CSV")
    assert old == saved()
    print("Responsive layout and phone path preserve saved view")
    act("canvas")
    size(1440, 900)
    with page.expect_response(lambda r: r.url.endswith("/api/import") and r.ok):
        q("#file").set_input_files(
            {
                "name": "stress.flow",
                "mimeType": "application/zip",
                "buffer": export_project(stress_project()),
            }
        )
    expect(q(".node")).to_have_count(32)
    title = card("s0").locator("strong")
    label = q('.label[data-edge="e1"]')
    expect(q("#zoom [data-action=reset]")).to_have_text("50%")
    expect(title).to_be_visible()
    expect(label).to_be_visible()
    for _ in range(4):
        act("minus")
    expect(q("#zoom [data-action=reset]")).to_have_text("24%")
    expect(q("#canvas")).to_have_attribute("data-level", "map")
    expect(title).to_be_hidden()
    expect(label).to_be_hidden()
    act("plus")
    expect(title).to_be_visible()
    expect(label).to_be_visible()
    act("fit")
    expect(q("#canvas")).to_have_attribute("data-level", "overview")
    press("/")
    q("#search").fill("Level 199")
    q("#tree [data-action=visit]").filter(has_text="Level 199").click()
    expect(q("#trail")).to_contain_text("Level 199")
    expect(q("#trail")).not_to_contain_text("Main flow")
    for _ in range(4):
        act("inside")
    expect(q("#trail [data-action=ancestors]")).to_have_count(1)
    saved()
    page.route(
        "**/api/save",
        lambda route: route.fulfill(status=409, json={"error": "Newer version"}),
    )
    act("plus")
    expect(q("#workspace-error")).to_contain_text("Newer version")
    with page.expect_download() as download:
        act("recover")
    recovered = import_project(download.value.path().read_bytes())
    assert recovered["trail"][-1]["flow"] == "f195"
    assert recovered["flows"][-5]["view"]["zoom"] > 1
    print("Dense flow, 200 definitions, deep navigation and recovery passed")
    assert not errors, errors
    page.close()


if __name__ == "__main__":
    with sync_playwright() as pw, TemporaryDirectory() as temp:
        server = create_server(0, Path(temp) / "test.sqlite3")
        Thread(target=server.serve_forever, daemon=True).start()
        browser = getattr(pw, sys.argv[1] if len(sys.argv) > 1 else "chromium").launch()
        try:
            run(browser, f"http://127.0.0.1:{server.server_port}/")
        finally:
            browser.close()
            server.shutdown()
            server.server_close()
