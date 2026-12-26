"""Run from the project root with uv run --with playwright python -m tests.browser."""

from pathlib import Path
from tempfile import TemporaryDirectory
from threading import Thread

from playwright.sync_api import expect, sync_playwright

from flow_designer.project import ICONS, example, export_project, import_project
from flow_designer.server import create_server


def run(temp, pw):
    server = create_server(0, Path(temp) / "designer.sqlite3")
    Thread(target=server.serve_forever, daemon=True).start()
    browser = pw.chromium.launch()
    page = browser.new_page(viewport={"width": 1366, "height": 820})
    page.set_default_timeout(5000)
    errors = []
    page.on("pageerror", lambda e: errors.append(e.stack))
    page.on("console", lambda e: print("Console", e.text))
    page.goto(f"http://127.0.0.1:{server.server_port}/", wait_until="networkidle")
    q = page.locator

    def click(action):
        q(f'[data-action="{action}"]:visible').first.click()

    def fill(field, value):
        q(f"dialog [name={field}]").fill(value)

    def submit():
        q("dialog [type=submit]").click()

    def saved():
        pending = page.evaluate_handle(
            "async () => (await import('/app.js')).hasUnsavedChanges"
        )
        page.wait_for_function("pending => !pending()", arg=pending)
        pending.dispose()
        expect(q("#workspace-error")).to_be_empty()

    def get():
        return page.request.get(page.url + "api/workspace").json()["project"]

    def card(key):
        return q('[data-block="' + key + '"]')

    def drag(origin, delta):
        r = origin.bounding_box()
        x, y = r["x"] + r["width"] / 2, r["y"] + r["height"] / 2
        page.mouse.move(x, y)
        page.mouse.down()
        page.mouse.move(x + delta[0], y + delta[1], steps=5)
        page.mouse.up()

    try:
        click("projects")
        expect(q("[data-action=import] use")).to_have_attribute(
            "href", "/assets/icons.svg?v=3#download"
        )
        expect(q("[data-action=export] use")).to_have_attribute(
            "href", "/assets/icons.svg?v=3#upload"
        )
        page.keyboard.press("Escape")
        steps = q(".node:not(.boundary)")
        expect(steps).to_have_count(5)
        expect(q(".boundary.entry")).to_have_text("Entry")
        expect(q(".boundary.end")).to_have_text("End")
        saved()

        def check_terminals(flow, first, exits):
            (entry,) = [b for b in flow["blocks"] if b.get("kind") == "entry"]
            (end,) = [b for b in flow["blocks"] if b.get("kind") == "end"]
            assert flow["entry"] == entry["id"]
            assert [
                a["target"] for a in flow["arrows"] if a["source"] == entry["id"]
            ] == ([first] if first else [])
            assert sorted(
                a["source"] for a in flow["arrows"] if a["target"] == end["id"]
            ) == sorted(exits)

        main, child = get()["flows"]
        check_terminals(main, "read", ["preview", "save"])
        check_terminals(child, "open", ["check"])
        expect(q(".wire")).to_have_count(7)
        # Redirect Entry, add a branch that ends early and move End by hand.
        entry = q(".boundary.entry")
        end = q(".boundary.end")
        # FD-013. Only Entry offers a command for choosing the first step.
        for key in ("preview", "previewCsv"):
            card(key).click()
            expect(q("#inspector [data-action=entry]")).to_have_count(0)
            expect(q("#inspector [data-action=start]")).to_have_attribute(
                "title", "Draw arrow from here"
            )
            page.keyboard.press("Escape")
            expect(q("#inspector")).to_be_hidden()
        entry.click()
        q("#inspector").get_by_role("button", name="Choose first block").click()
        card("importCsv").click()
        saved()
        check_terminals(get()["flows"][0], "importCsv", ["preview", "save"])
        click("undo")
        print("FD-013 Entry chooser and regular block toolbars passed")
        entry.locator(".right").drag_to(card("previewCsv"))
        saved()
        check_terminals(get()["flows"][0], "previewCsv", ["preview", "save"])
        click("undo")
        click("connect")
        card("read").click()
        end.click()
        fill("label", "No command")
        submit()
        page.keyboard.press("Escape")
        drag(end, (-20, 52))
        saved()
        page.reload(wait_until="networkidle")
        main = get()["flows"][0]
        check_terminals(main, "read", ["read", "preview", "save"])
        pinned = next(b for b in main["blocks"] if b.get("kind") == "end")
        assert pinned["pinned"] and pinned["y"] > 40
        end.click()
        expect(q("#inspector")).to_contain_text("Incoming (3)")
        page.keyboard.press("Delete")
        expect(end).to_be_visible()
        page.keyboard.press("Escape")
        expect(q("#inspector")).to_be_hidden()
        # Restore a v1 archive containing both previous operation names.
        legacy = example()
        legacy["flows"][1]["icon"] = "file-spreadsheet"
        legacy["flows"][0]["blocks"][0]["icon"] = "layers"
        with page.expect_response(lambda r: r.url.endswith("/api/import") and r.ok):
            q("#file").set_input_files(
                {
                    "name": "original.flow",
                    "mimeType": "application/zip",
                    "buffer": export_project(legacy),
                }
            )
        expect(q(".wire")).to_have_count(7)
        saved()
        check_terminals(get()["flows"][0], "read", ["preview", "save"])
        expect(card("read").get_by_role("img", name="Repeat")).to_be_visible()
        expect(card("previewCsv").get_by_role("img", name="Disk file")).to_be_visible()
        card("read").locator("strong").click()
        q("#inspector [data-action=edit]").click()
        q("#change-op").click()
        expect(q("dialog").get_by_role("radio", name="Repeat")).to_be_checked()
        q("dialog").get_by_role("radio", name="Command line").check()
        submit()
        page.keyboard.press("Escape")
        expect(q("#inspector")).to_be_hidden()
        saved()
        print("FD-009 legacy project, first step and multiple exits passed")

        # FD-010. The fill indicates the type. The glyph describes the operation.
        def block_color(key):
            return card(key).evaluate("el => getComputedStyle(el).backgroundColor")

        def check_cards():
            expect(card("preview")).to_have_text("Show preview")
            expect(card("previewCsv")).to_have_text("Read CSV")
            assert card("preview").evaluate("el => el.offsetHeight") == 40
            assert block_color("preview") == block_color("save")
            assert block_color("preview") != block_color("previewCsv")
            for key, category in [
                ("preview", "Display"),
                ("save", "App storage"),
                ("previewCsv", "Disk file"),
            ]:
                glyph = card(key).get_by_role("img", name=category)
                expect(glyph).to_be_visible()
                # FD-011. The icon's tooltip takes precedence over the block title.
                glyph.hover()
                expect(glyph).to_have_attribute("title", category)

        check_cards()
        # FD-004. The workspace theme must cover the diagram and persist across loads.
        theme = q("[data-action=theme]")
        expect(theme).to_have_attribute("aria-pressed", "false")
        light_canvas = q("#canvas").evaluate(
            "el => getComputedStyle(el).backgroundColor"
        )
        with page.expect_response(lambda r: r.url.endswith("/api/theme") and r.ok):
            theme.click()
        expect(theme).to_have_attribute("aria-pressed", "true")
        assert (
            q("#canvas").evaluate("el => getComputedStyle(el).backgroundColor")
            != light_canvas
        )
        expect(q("html")).to_have_css("color-scheme", "dark")
        page.reload(wait_until="networkidle")
        expect(theme).to_have_attribute("aria-pressed", "true")
        check_cards()
        color = block_color("read")
        original = get()
        card("read").locator("strong").click()
        expect(q("#inspector")).to_contain_text("Command line")
        assert block_color("read") == color
        click("edit")
        # FD-012. Every offered operation has one distinct drawing, name and hint.
        expect(q("#picker")).to_be_hidden()
        q("#change-op").click()
        picker = q("dialog fieldset")
        options = picker.get_by_role("radio")
        expect(options).to_have_count(len(ICONS))
        assert options.evaluate_all("els => els.map(el => el.value)") == list(ICONS)
        for attr in ["aria-label", "aria-description"]:
            labels = options.evaluate_all(
                "(els, attr) => els.map(el => el.getAttribute(attr))", attr
            )
            assert all(labels) and len(set(labels)) == len(ICONS)
        assert picker.locator("use").evaluate_all("""els => els.every(el =>
            el.getBBox().width > 0 && el.getAttribute("href").split("#")[1] ===
            el.closest("label").querySelector("input").value)""")
        decision = picker.get_by_role("radio", name="Decision")
        decision.hover()
        expect(picker.locator(".operation-hint")).to_contain_text("Choose which path")
        expect(picker.get_by_role("radio", name="Command line")).to_be_checked()
        decision.check()
        decision.press("ArrowRight")
        expect(picker.get_by_role("radio", name="Repeat")).to_be_checked()
        expect(picker.locator(".operation-hint")).to_contain_text("each item")
        print(
            "FD-012 unique operations, icons, hints, legacy choices and keyboard passed"
        )
        disk = q("dialog").get_by_role("radio", name="Disk file")
        disk.hover()
        assert disk.evaluate("el => el.closest('[title]').title") == "Disk file"
        disk.check()
        submit()
        expect(q("#inspector")).to_contain_text("Disk file")
        saved()
        page.reload(wait_until="networkidle")
        expect(card("read").get_by_role("img", name="Disk file")).to_be_visible()
        assert block_color("read") == color
        changed = get()
        assert original["flows"][0]["arrows"] == changed["flows"][0]["arrows"]
        card("read").locator("strong").click()
        q("#inspector [data-action=edit]").click()
        q("#change-op").click()
        q("dialog").get_by_role("radio", name="Command line").check()
        submit()
        page.keyboard.press("Escape")
        expect(q("#inspector")).to_be_hidden()
        saved()
        print("FD-010 compact blocks, frame colors and operation categories passed")
        click("add")
        expect(q("dialog textarea")).to_have_css("color-scheme", "dark")
        page.keyboard.press("Escape")
        with page.expect_response(lambda r: r.url.endswith("/api/theme") and r.ok):
            theme.press("Enter")
        expect(q("#canvas")).to_have_css("background-color", light_canvas)
        expect(theme).to_have_attribute("aria-pressed", "false")
        print("FD-004 dark mode, reload and light mode passed")

        # FD-005. Measure the diagram on screen, including the frames during dismissal.
        def start_tracking():
            page.evaluate("""() => {
              const block = document.querySelector('[data-block="previewCsv"]')
              window.positions = []
              function measure() {
                const b = block.getBoundingClientRect()
                const a = document.querySelector('.label[data-edge="c"]').getBoundingClientRect()
                const panel = document.querySelector('#inspector').getBoundingClientRect()
                window.positions.push([b.x,b.y,b.width,a.x,a.y,panel.x,panel.y,panel.width])
                window.tracking = requestAnimationFrame(measure)
              }
              measure()
            }""")

        def assert_stationary():
            expect(q("#inspector")).to_be_hidden()
            samples = page.evaluate("""async () => {
              await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)))
              cancelAnimationFrame(window.tracking)
              return window.positions
            }""")
            for sample in samples:
                assert sample[:5] == samples[0][:5], (samples[0], sample)
            return samples

        def wait_for_panel():
            expect(inspector).to_be_visible()
            inspector.evaluate(
                "el => Promise.all(el.getAnimations().map(a => a.finished)).then(() => true)"
            )

        inspector = q("#inspector")
        # FD-007. Both transitions must have intermediate positions, and leave
        # an already visible selection in place through the entire cycle.
        start_tracking()
        card("previewCsv").locator("strong").click()
        wait_for_panel()
        opened = page.evaluate("window.positions.length")
        q("#canvas").click(position={"x": 55, "y": 105})
        samples = assert_stationary()
        entering = [s[5] for s in samples[:opened] if s[7] > 0]
        leaving = [s[5] for s in samples[opened:] if s[7] > 0]
        assert max(entering) - min(entering) > 30, entering
        # An immediate display:none must fail, even if entry animated correctly.
        assert len(set(leaving)) >= 3 and leaving[-1] - min(entering) > 30, leaving
        print("FD-007 Properties slides in and out")
        page.emulate_media(reduced_motion="reduce")
        card("previewCsv").locator("strong").click()
        expect(inspector).to_be_visible()
        assert inspector.evaluate("el => el.getAnimations().length") == 0
        page.keyboard.press("Escape")
        expect(inspector).to_be_hidden()
        page.emulate_media(reduced_motion="no-preference")
        print("FD-005 fitted canvas stays fixed on deselection")

        # FD-003. Resize each panel, then confirm that reopening restores the sizes.
        def panel_saved():
            return page.expect_response(lambda r: r.url.endswith("/api/panel") and r.ok)

        if not q("#explorer").is_visible():
            click("toggle")
        left = q("#explorer-divider")
        right = q("#properties-divider")
        card("previewCsv").locator("strong").click()
        wait_for_panel()
        initial_left = q("#explorer").bounding_box()["width"]
        initial_right = q("#inspector").bounding_box()["width"]
        with panel_saved():
            drag(left, (55, 0))
        with panel_saved():
            drag(right, (-75, 0))
        expect(q("#explorer")).to_have_css("width", f"{int(initial_left) + 55}px")
        expect(q("#inspector")).to_have_css("width", f"{int(initial_right) + 75}px")
        page.reload(wait_until="networkidle")
        card("previewCsv").locator("strong").click()
        wait_for_panel()
        expect(q("#explorer")).to_have_css("width", f"{int(initial_left) + 55}px")
        expect(q("#inspector")).to_have_css("width", f"{int(initial_right) + 75}px")
        with panel_saved():
            right.press("ArrowRight")
        expect(q("#inspector")).to_have_css("width", f"{int(initial_right) + 65}px")
        page.set_viewport_size({"width": 950, "height": 820})
        expect(q("#editor")).to_have_css("width", "950px")
        page.set_viewport_size({"width": 740, "height": 820})
        expect(right).to_have_attribute("aria-orientation", "horizontal")
        height = int(q("#inspector").bounding_box()["height"])
        with panel_saved():
            drag(right, (0, -45))
        expect(q("#inspector")).to_have_css("height", f"{height + 45}px")
        with panel_saved():
            right.dblclick()
        expect(q("#inspector")).to_have_css("height", f"{height}px")
        start_tracking()
        page.keyboard.press("Escape")
        assert_stationary()
        card("previewCsv").locator("strong").click()
        wait_for_panel()
        page.set_viewport_size({"width": 1366, "height": 820})
        expect(q("#inspector")).to_have_css("width", f"{int(initial_right) + 65}px")
        with panel_saved():
            left.dblclick()
        with panel_saved():
            right.dblclick()
        expect(q("#explorer")).to_have_css("width", f"{int(initial_left)}px")
        expect(q("#inspector")).to_have_css("width", f"{int(initial_right)}px")
        click("closeInspector")
        page.keyboard.press("Escape")
        print(
            "FD-003 divider drag, keyboard, persistence, narrow layout and reset passed"
        )

        # FD-002. Expand individual placements independently of selection.
        def toggle(key):
            card(key).locator(".disclosure").click()

        def description(key):
            return card(key).locator(".inline-description")

        toggle("previewCsv")
        toggle("preview")
        expect(description("previewCsv")).to_be_visible()
        expect(description("preview")).to_be_visible()
        expect(description("importCsv")).to_be_hidden()
        expect(inspector).to_be_hidden()
        card("previewCsv").locator("strong").click()
        expect(inspector).to_be_visible()
        expect(inspector.locator(".full-description")).to_have_value(
            description("previewCsv").inner_text()
        )
        expect(inspector).to_contain_text("2 uses")
        q('.label[data-edge="c"]').click()
        expect(inspector.locator("[name=label]")).to_have_value("File is valid")
        expect(inspector).to_contain_text("Show preview")
        note = "All columns present.\nContinue to preview."
        inspector.locator("[name=description]").fill(note)
        page.keyboard.press("Enter")
        expect(inspector.locator(".full-description")).to_have_value(note)
        click("closeInspector")
        expect(inspector).to_be_hidden()
        toggle("preview")
        expect(description("previewCsv")).to_be_visible()
        expect(description("preview")).to_be_hidden()
        saved()
        page.reload(wait_until="networkidle")
        expect(description("previewCsv")).to_be_visible()
        expect(description("preview")).to_be_hidden()
        q('.label[data-edge="c"]').click()
        expect(inspector.locator(".full-description")).to_have_value(note)
        page.keyboard.press("Escape")
        toggle("previewCsv")
        saved()
        print("FD-002 independent descriptions, properties and persistence passed")
        # FD-001. Reproduce the reported branch with slightly misaligned rows.
        drag(card("previewCsv"), (-9, -4))
        drag(card("save"), (-5, -41))
        click("connect")
        card("previewCsv").click()
        card("save").click()
        fill("label", "hhhh")
        submit()
        page.keyboard.press("Escape")
        saved()
        page.reload(wait_until="networkidle")
        expect(q(".wire")).to_have_count(8)
        branch = q(".wire").last.locator("path.hit")
        original = q('.wire[data-edge="c"] path.hit')
        start = branch.evaluate(
            "p => DOMPoint.fromPoint(p.getPointAtLength(0)).toJSON()"
        )
        other = original.evaluate(
            "p => DOMPoint.fromPoint(p.getPointAtLength(0)).toJSON()"
        )
        assert start["x"] == other["x"] and abs(start["y"] - other["y"]) >= 24
        label = q('.label[data-edge="c"]').bounding_box()
        samples = branch.evaluate("""p => Array.from({length: 101}, (_, i) => {
            const pt = p.getPointAtLength(i * p.getTotalLength() / 100)
            return DOMPoint.fromPoint(pt).matrixTransform(p.getScreenCTM()).toJSON()
        })""")
        source = card("previewCsv").bounding_box()
        assert abs(samples[0]["x"] - (source["x"] + source["width"])) < 1
        assert source["y"] < samples[0]["y"] < source["y"] + source["height"]
        assert not any(
            label["x"] <= pt["x"] <= label["x"] + label["width"]
            and label["y"] <= pt["y"] <= label["y"] + label["height"]
            for pt in samples
        )
        print("FD-001 distinct branch origins and label clearance passed")
        q(".label").last.click()
        page.keyboard.press("Delete")
        drag(card("read"), (15, 32))
        click("minus")
        card("previewCsv").locator("strong").click()
        wait_for_panel()
        page.keyboard.down("Space")
        drag(q("#canvas"), (-45, 25))
        page.keyboard.up("Space")
        saved()
        before_close = get()
        start_tracking()
        click("closeInspector")
        assert_stationary()
        saved()
        assert get() == before_close
        print("FD-005 manual zoom and pan stay fixed on dismissal")
        pos = card("read").bounding_box()
        card("previewCsv").get_by_role("button", name="Open Read CSV").click()
        click("add")
        fill("name", "Validate 😀")
        fill("description", "More validation")
        submit()
        click("connect")
        card("check").click()
        steps.last.click()
        fill("label", "more checks")
        submit()
        saved()
        click("back")
        assert card("read").bounding_box() == pos
        card("importCsv").locator("[data-action=inside]").click()
        expect(steps).to_have_count(4)
        expect(steps.last).to_contain_text("Validate 😀")
        saved()
        page.reload(wait_until="networkidle")
        expect(steps).to_have_count(4)
        click("back")
        expect(card("importCsv")).to_have_class("node shared selected")
        saved()
        project = get()
        assert [
            a["target"]
            for a in project["flows"][0]["arrows"]
            if a["label"] == "File is valid"
        ] == [
            "preview",
            "save",
        ]
        print("CSV shared edits, navigation, movement and reload passed")
        with page.expect_download() as d:
            click("projects")
            click("export")
        path = Path(temp) / "exported.flow"
        d.value.save_as(path)
        assert import_project(path.read_bytes()) == project
        q("#file").set_input_files(path)
        expect(q("#toast")).to_contain_text("Imported")
        assert get() == project
        click("projects")
        expect(q("[data-action=switch]")).to_have_count(3)
        click("new")
        fill("name", "New project")
        submit()
        expect(q("#empty")).to_be_visible()
        print("export, import, create passed")
        saved()
        check_terminals(get()["flows"][0], None, [])
        for name in ["Start task", "End task"]:
            click("add")
            fill("name", name)
            if name == "End task":
                fill("description", "Line of text with <markup> & symbols.\n" * 24)
            submit()
        steps.locator(".right").first.drag_to(steps.last)
        fill("label", "next")
        submit()
        page.keyboard.press("Escape")
        saved()
        main = get()["flows"][0]
        before = [b for b in main["blocks"] if "kind" not in b]
        check_terminals(main, before[0]["id"], [before[1]["id"]])
        lower, upper = (card(item["id"]) for item in before)
        toggle(before[1]["id"])
        saved()
        after = [b for b in get()["flows"][0]["blocks"] if "kind" not in b]
        assert [(b["x"], b["y"]) for b in before] == [(b["x"], b["y"]) for b in after]
        top = upper.bounding_box()
        bottom = lower.bounding_box()
        assert top["y"] + top["height"] < bottom["y"]
        transition = next(a for a in main["arrows"] if a["label"] == "next")
        tip = q(f'.wire[data-edge="{transition["id"]}"] .hit').evaluate("""p => DOMPoint.fromPoint(
            p.getPointAtLength(p.getTotalLength())
        ).matrixTransform(p.getScreenCTM()).y""")
        assert 0 < tip - (top["y"] + top["height"]) < 9
        text = upper.locator(".inline-description")
        expect(text).to_contain_text("<markup> & symbols.")
        assert text.evaluate("el => el.scrollHeight > el.clientHeight")
        upper.locator("strong").click()
        expect(inspector.locator(".full-description")).to_have_value(
            before[1]["description"]
        )
        page.keyboard.press("Escape")
        toggle(before[1]["id"])
        expect(upper.locator(".inline-description")).to_be_hidden()
        print("FD-002 long descriptions, temporary spacing and vertical arrow passed")
        steps.first.click()
        steps.last.click(modifiers=["Shift"])
        click("extract")
        fill("name", "Steps")
        submit()
        expect(steps).to_have_count(1)
        saved()
        parent, child = get()["flows"]
        ref = next(b["id"] for b in parent["blocks"] if "ref" in b)
        check_terminals(parent, ref, [ref])
        check_terminals(child, before[0]["id"], [before[1]["id"]])
        click("undo")
        expect(steps).to_have_count(2)
        click("redo")
        click("insert")
        click("reference")
        steps.last.locator("strong").click()
        click("more")
        click("copy")
        submit()
        saved()
        assert len(get()["flows"]) == 3
        print("arrow port, extract, undo, redo, shared copy passed")
        steps.last.locator("[data-action=inside]").click()
        steps.last.click()
        click("more")
        click("convert")
        steps.last.locator("[data-action=inside]").click()
        saved()
        expect(q("#empty")).to_be_visible()
        click("back")
        click("back")
        q("#search").fill("End task")
        q("#tree [data-action=locate]").first.click()
        saved()
        assert len(get()["flows"]) == 4
        print("convert, search passed")

        # FD-006. The header should remain quiet even during a pending autosave.
        header = q("header")
        expect(header).not_to_contain_text("Saved")
        initial = header.inner_text()
        click("minus")
        assert header.inner_text() == initial
        saved()
        assert header.inner_text() == initial

        # A failed save must still offer a way to retry it.
        page.route(
            "**/api/save",
            lambda route: route.fulfill(
                status=503, json={"error": "Test save failure"}
            ),
            times=1,
        )
        click("plus")
        expect(q("[data-action=retry]")).to_be_visible()
        click("retry")
        saved()
        assert header.inner_text() == initial
        print("FD-006 silent autosave and retry passed")
        assert not errors
    finally:
        browser.close()
        server.shutdown()
        server.server_close()


if __name__ == "__main__":
    with TemporaryDirectory() as temp, sync_playwright() as pw:
        run(temp, pw)
