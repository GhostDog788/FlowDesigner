"""Compact blocks and editing. Run with python -m tests.inline [chromium|firefox]."""

import sys
from pathlib import Path
from tempfile import TemporaryDirectory
from threading import Thread

from playwright.sync_api import expect, sync_playwright

from flow_designer.project import import_project
from flow_designer.server import create_server


def run(browser, url):
    page = browser.new_page(
        viewport={"width": 1440, "height": 840}, reduced_motion="reduce"
    )
    errors = []
    page.on("pageerror", lambda e: errors.append(e.stack))
    page.set_default_timeout(3500)
    page.goto(url, wait_until="networkidle")
    q = page.locator
    press = page.keyboard.press
    inspector = q("#inspector")
    inline = q(".inline-editor")

    def action(key):
        q(f'[data-action="{key}"]:visible').first.click()

    def node(key):
        return q(f'[data-block="{key}"]')

    def field(key):
        return inspector.locator(f'[name="{key}"]')

    def saved():
        page.wait_for_function(
            "async () => !(await import('/app.js')).hasUnsavedChanges()"
        )
        return page.request.get(url + "api/workspace").json()

    def coords(workspace):
        return [
            (f["id"], b["id"], b["x"], b["y"])
            for f in workspace["project"]["flows"]
            for b in f["blocks"]
        ]

    def dimensions(el):
        return el.evaluate("n => [n.offsetWidth, n.offsetHeight]")

    previous = saved()
    action("theme")
    expect(q("#canvas")).to_have_css("background-color", "rgb(25, 25, 25)")
    expect(q(".inline-description:visible")).to_have_count(0)
    expect(q("[data-action=collapseAll]")).to_be_disabled()
    upper, lower = node("previewCsv"), node("importCsv")
    atom = node("read")
    title = upper.locator("strong")
    copy = lower.locator("strong")
    for el in (upper, atom):
        expect(el.locator(".glyph svg")).to_have_css("width", "14px")
        assert dimensions(el)[1] == 40
    expect(atom.locator(".node-title")).to_have_css("padding-right", "14px")
    width = dimensions(upper)[0]
    assert 120 < width < dimensions(atom)[0] < 240
    title.hover()
    expect(title).to_have_css("text-decoration-line", "none")
    expect(upper).to_have_css("outline-width", "1px")

    # Keep the draft out of saves and keep the editor under the pointer.
    title.dblclick()
    expect(inline).to_be_focused()
    inline.fill("A" * 200)
    expect(copy).to_have_text("A" * 200)
    assert dimensions(lower)[0] == width
    assert (
        page.request.get(url + "api/workspace").json()["revision"]
        == previous["revision"]
    )
    press("Enter")
    expect(upper).to_have_css("width", "240px")
    expect(inspector).to_be_hidden()
    assert saved()["revision"] == previous["revision"] + 1
    press("Control+z")
    expect(copy).to_have_text("Read CSV")
    expect(upper).to_have_class("node shared selected")
    press("F2")
    inline.fill("   ")
    press("Enter")
    expect(title).to_have_text("Read CSV")
    # More remains accessible after inline editing with the panel closed.
    press("Shift+F10")
    expect(q("#menu [data-action=copy]")).to_be_visible()
    press("Escape")
    expect(q("#zoom [data-action=viewMenu]")).to_be_focused()
    action("viewMenu")
    action("more")
    expect(q("#menu [data-action=copy]")).to_be_visible()
    press("Escape")
    action("detailsPanel")
    expect(field("name")).to_have_value("Read CSV")
    q("#canvas").focus()
    press("Tab")
    expect(field("name")).to_be_focused()
    field("name").fill("OK")
    expect(copy).to_have_text("OK")
    press("Tab")
    expect(field("description")).to_be_focused()
    field("description").fill("First line")
    press("Shift+Enter")
    page.keyboard.type("Second line")
    press("Enter")
    expect(upper).to_have_css("width", "120px")
    camera = q("#world").get_attribute("style")
    before = saved()
    action("expandAll")
    expect(q(".inline-description:visible")).to_have_count(5)
    expect(q("[data-action=expandAll]")).to_be_disabled()
    assert q("#world").get_attribute("style") == camera
    after = saved()
    assert after["revision"] == before["revision"] + 1
    assert coords(previous) == coords(after)
    assert after["project"]["flows"][1] == before["project"]["flows"][1]
    assert all(
        b.get("expanded", False) == ("kind" not in b)
        for b in after["project"]["flows"][0]["blocks"]
    )
    assert q(".node:not(.boundary)").evaluate_all(
        """els => els.every(el => el.offsetWidth === 240 &&
            els.every(other => {
              const a=el.getBoundingClientRect(), b=other.getBoundingClientRect()
              return el===other || a.right<=b.left || b.right<=a.left ||
                a.bottom<=b.top || b.bottom<=a.top
            }))"""
    )
    lower.locator(".disclosure").click()
    expect(lower.locator(".inline-description")).to_be_hidden()
    body = upper.locator(".inline-description")
    expect(body).to_have_text("First line\nSecond line")
    body.dblclick()
    inline.fill("Temporary")
    expect(field("description")).to_have_value("Temporary")
    press("Escape")
    expect(field("description")).to_have_value("First line\nSecond line")
    # Undo the previous text change without undoing the reading choices.
    press("Control+z")
    expect(body).to_have_text("Read and validate the CSV file for either command.")
    expect(lower.locator(".inline-description")).to_be_hidden()
    saved()
    page.reload(wait_until="networkidle")
    expect(body).to_be_visible()
    expect(lower.locator(".inline-description")).to_be_hidden()
    action("collapseAll")
    expect(upper).to_have_css("width", "120px")
    assert coords(previous) == coords(saved())

    # Both editing surfaces write the same arrow. A cleared label leaves the wire.
    label = q(".label[data-edge=c]")
    wire = q(".wire[data-edge=c]")
    stroke = wire.locator("path").last
    label.hover()
    expect(stroke).to_have_css("stroke", "rgb(215, 181, 141)")
    label.click()
    expect(stroke).to_have_css("stroke", "rgb(255, 178, 88)")
    expect(field("label")).to_have_value("File is valid")
    label.dblclick()
    inline.fill("Validated")
    expect(field("label")).to_have_value("Validated")
    press("Enter")
    expect(label).to_have_text("Validated")
    field("label").fill("")
    press("Enter")
    expect(label).to_have_count(0)
    point = wire.locator(".hit").evaluate("""el => {
        const p = el.getPointAtLength(el.getTotalLength()/2)
        return DOMPoint.fromPoint(p).matrixTransform(el.getScreenCTM()).toJSON()
    }""")
    page.mouse.dblclick(point["x"], point["y"])
    inline.fill("Check again")
    press("Enter")
    expect(label).to_have_text("Check again")
    expect(q(".label[data-edge=d]")).to_have_text("File is valid")

    # Giving an automatic exit a label keeps it, even after the label is cleared.
    node("save").locator("strong").click()
    inspector.locator("[data-action=inspectArrow]").first.click()
    expect(q(".wire.auto.on")).to_have_count(1)
    field("label").fill("Records saved")
    press("Tab")
    expect(field("description")).to_be_focused()
    expect(q(".wire.auto.on")).to_have_count(0)
    expect(inspector.locator("[data-action=keep]")).to_have_count(0)
    field("label").fill("")
    press("Enter")
    expect(q(".wire.on")).to_have_count(1)
    expect(q(".wire.auto.on")).to_have_count(0)
    press("Control+z")
    expect(field("label")).to_have_value("Records saved")
    press("Control+z")
    expect(q(".wire.auto.on")).to_have_count(1)
    expect(inspector.locator("[data-action=keep]")).to_be_visible()

    # A click away must save a valid field once and still perform the clicked action.
    atom.locator("strong").dblclick()
    inline.fill("Read request")
    atom.locator(".disclosure").click()
    expect(atom.locator("strong")).to_have_text("Read request")
    desc = atom.locator(".inline-description")
    desc.dblclick()
    inline.fill("Use <input> & verify")
    press("Enter")
    expect(desc).to_have_text("Use <input> & verify")
    expect(desc.locator("input")).to_have_count(0)
    project = saved()["project"]
    with page.expect_download() as result:
        action("projects")
        action("export")
    assert import_project(result.value.path().read_bytes()) == project

    # The same definition is used twice here and twice in Agent review.
    flight = Path(__file__).resolve().parents[1] / "examples" / "flight-417.flow"
    q("#file").set_input_files(flight)
    expect(q("#project")).to_contain_text("Flight 417")
    action("fit")
    ticket = node("ticket").locator("strong")
    ticket.dblclick()
    inline.fill("Notify traveler")
    press("Enter")
    expect(node("receipt").locator("strong")).to_have_text("Notify traveler")
    action("detailsPanel")
    expect(q(".detail-scope")).to_contain_text("4 uses")
    field("description").fill("עדכון לנוסע")
    press("Enter")
    action("closeInspector")
    node("help").locator("[data-action=inside]").click()
    action("fit")
    contact = node("contact").locator("strong")
    expect(contact).to_have_text("Notify traveler")
    contact.click()
    expect(field("description")).to_have_value("עדכון לנוסע")
    press("Control+z")
    press("Control+z")
    expect(contact).to_have_text("Send update")
    expect(q("#trail")).to_contain_text("Agent review")
    expect(inspector.locator("[name=name]")).to_have_value("Send update")
    saved()
    assert not errors, errors
    print(
        "Compact geometry, draft editing, shared uses, bulk expansion, arrows and export passed"
    )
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
