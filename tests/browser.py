"""Run from the project root with uv run --with playwright python -m tests.browser."""

from pathlib import Path
from tempfile import TemporaryDirectory
from threading import Thread

from playwright.sync_api import expect, sync_playwright

from designer import create_server
from project import import_project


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
        expect(q("#status")).to_have_text("Saved")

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
        expect(q("[data-action=import] use")).to_have_attribute(
            "href", "/icons.svg#download"
        )
        expect(q("[data-action=export] use")).to_have_attribute(
            "href", "/icons.svg#upload"
        )
        expect(q(".node")).to_have_count(5)
        drag(card("read"), (15, 32))
        click("minus")
        pos = card("read").bounding_box()
        card("previewCsv").get_by_text("Open").click()
        click("add")
        fill("name", "Validate 😀")
        fill("description", "More validation")
        submit()
        click("connect")
        card("check").click()
        q(".node").last.click()
        fill("label", "more checks")
        submit()
        saved()
        click("back")
        assert card("read").bounding_box() == pos
        card("importCsv").dblclick()
        expect(q(".node")).to_have_count(4)
        expect(q(".node").last).to_contain_text("Validate 😀")
        saved()
        page.reload(wait_until="networkidle")
        expect(q(".node")).to_have_count(4)
        click("back")
        expect(card("importCsv")).to_have_class("node shared selected")
        saved()
        project = get()
        assert [a["target"] for a in project["flows"][0]["arrows"][-2:]] == [
            "preview",
            "save",
        ]
        print("CSV shared edits, navigation, movement and reload passed")
        with page.expect_download() as d:
            click("export")
        path = Path(temp) / "exported.flow"
        d.value.save_as(path)
        assert import_project(path.read_bytes()) == project
        q("#file").set_input_files(path)
        expect(q("#toast")).to_contain_text("Imported")
        assert get() == project
        click("projects")
        expect(q("[data-action=switch]")).to_have_count(2)
        click("new")
        fill("name", "New project")
        submit()
        expect(q("#empty")).to_be_visible()
        print("export, import, create passed")
        for name in ["Start", "End"]:
            click("add")
            fill("name", name)
            submit()
        q(".node .right").first.drag_to(q(".node").last)
        fill("label", "next")
        submit()
        q(".node").first.click()
        q(".node").last.click(modifiers=["Shift"])
        click("extract")
        fill("name", "Steps")
        submit()
        expect(q(".node")).to_have_count(1)
        click("undo")
        expect(q(".node")).to_have_count(2)
        click("redo")
        click("insert")
        click("reference")
        click("copy")
        submit()
        saved()
        assert len(get()["flows"]) == 3
        print("arrow port, extract, undo, redo, shared copy passed")
        q(".node").last.dblclick()
        q(".node").last.click()
        click("convert")
        click("inside")
        saved()
        expect(q("#empty")).to_be_visible()
        click("back")
        click("back")
        q("#search").fill("End")
        q("#tree [data-action=locate]").first.click()
        saved()
        assert len(get()["flows"]) == 4
        print("convert, search passed")
        assert not errors
    finally:
        browser.close()
        server.shutdown()
        server.server_close()


if __name__ == "__main__":
    with TemporaryDirectory() as temp, sync_playwright() as pw:
        run(temp, pw)
