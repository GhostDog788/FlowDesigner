"""Exercise the three Review layouts using a real proposal and an isolated workspace."""

import json
import sys
from pathlib import Path
from tempfile import TemporaryDirectory
from threading import Thread

from playwright.sync_api import expect, sync_playwright

from flow_designer.edits import apply_edits
from flow_designer.project import export_project, import_project
from flow_designer.server import create_server

EXAMPLES = Path(__file__).resolve().parents[1] / "examples"


def card_styles(cards):
    """Compare the collapsed block itself, independently of camera zoom and diff rings."""
    return cards.evaluate_all("""cards => Object.fromEntries(cards.map(card => {
        const id = card.dataset.block ?? card.dataset.key.slice('block:'.length)
        const part = (selector, properties) => {
            const element = selector ? card.querySelector(selector) : card
            if (!element) return null
            const css = getComputedStyle(element)
            return Object.fromEntries(properties.split(' ').map(key => [key, css[key]]))
        }
        const font = 'color fontFamily fontSize fontWeight lineHeight letterSpacing opacity'
        const control = 'width height color opacity visibility'
        const title = card.querySelector('.node-title strong')
        const open = '.node-title :is([data-action="inside"], [data-enter])'
        const symbol = title ? '.node-title .glyph svg' : 'svg'
        return [id, {
            frame: part('', 'width height color backgroundColor borderRadius opacity'),
            header: part('.node-title', 'height alignItems paddingLeft paddingRight'),
            text: title?.textContent,
            type: part(title ? '.node-title strong' : '', font),
            disclosure: part('.node-title .disclosure', control),
            chevron: part('.node-title .disclosure svg', control),
            glyph: part('.node-title .glyph', 'width height marginRight color backgroundColor'),
            icon: part(symbol, control + ' strokeWidth'),
            operation: card.querySelector(symbol + ' use')?.getAttribute('href'),
            open: part(open, control),
            openIcon: part(open + ' svg', control),
        }]
    }))""")


def exercise(browser, url):
    page = browser.new_page(
        viewport={"width": 1366, "height": 820}, reduced_motion="reduce"
    )
    page.set_default_timeout(4000)
    errors = []
    page.on("pageerror", lambda error: errors.append(error.stack))
    q = page.locator
    primary, secondary = q("#review-viewport"), q("#review-after")
    details, columns = q("#selected-change"), q("#change-columns")
    counter = q("#change-count")
    event = '.review-card[data-key="block:events"]'

    def workspace():
        page.wait_for_function(
            "async () => !(await import('/app.js')).hasUnsavedChanges()"
        )
        return page.request.get(url + "api/workspace").json()

    def layout(name):
        button = q(f'#review-layout [data-layout="{name}"]')
        button.click()
        expect(button).to_have_attribute("aria-pressed", "true")
        expect(q("#review-layout [aria-pressed=true]")).to_have_count(1)
        expect(q(".review-pane:visible")).to_have_count(2 if name == "split" else 1)
        expect(primary).to_be_visible()
        expect(details).to_be_visible()
        expect(columns).to_be_visible()
        expect(counter).to_be_visible()
        for pane in q(".review-pane:visible").all():
            grid = pane.evaluate("el => getComputedStyle(el).backgroundImage")
            assert grid.count("linear-gradient") >= 2, grid

    def version(name):
        button = q(f'#compare [data-version="{name}"]')
        button.click()
        expect(button).to_have_attribute("aria-pressed", "true")
        if name != "changes":
            expect(details).to_be_hidden()
            expect(q("#review-layout")).to_be_hidden()
            expect(secondary).to_be_hidden()

    def comparison(old, new):
        expect(columns.locator('section[aria-label="Before"]')).to_contain_text(old)
        expect(columns.locator('section[aria-label="After"]')).to_contain_text(new)

    def check_width():
        overflow = page.evaluate("""() => {
            const selectors = ['dialog', '#review', '#review-layout', '#selected-change',
                               '#change-columns', '#review-stage']
            return selectors.filter(selector => {
                const el = document.querySelector(selector)
                const box = el.getBoundingClientRect()
                return box.left < -1 || box.right > innerWidth + 1 ||
                    el.scrollWidth > el.clientWidth + 1 || box.height < 1
            })
        }""")
        assert not overflow, overflow
        top = details.bounding_box()["y"]
        for pane in q(".review-pane:visible").all():
            box = pane.bounding_box()
            assert box["y"] + box["height"] <= top + 1

    def camera():
        # The diagram and grid should move together in each pane. The pane
        # widths may differ by one pixel if the available space is odd.
        panes = q(".review-pane:visible")
        first, second = panes.evaluate_all("""panes => panes.map(p => {
            const style = getComputedStyle(p.querySelector('.review-world'))
            const m = new DOMMatrix(style.transform)
            const grid = getComputedStyle(p)
            const gx = parseFloat(grid.backgroundPositionX)
            const gy = parseFloat(grid.backgroundPositionY)
            if (!(Math.abs(gx - m.e) < 1 && Math.abs(gy - m.f) < 1))
                throw new Error('Grid detached from ' + p.id)
            return [m.e - p.clientWidth / 2, m.f - p.clientHeight / 2, m.a]
        })""")
        assert abs(first[0] - second[0]) <= 1 and abs(first[1] - second[1]) <= 1
        assert first[2] == second[2]
        return first

    def linked_camera():
        q("#review-fit").click()
        x, y, zoom = camera()
        # Zoom in the After pane off-center. The diagram point beneath the
        # pointer should stay put on both sides.
        rect = secondary.bounding_box()
        dx, dy = -110, -54
        page.mouse.move(
            rect["x"] + rect["width"] / 2 + dx, rect["y"] + rect["height"] / 2 + dy
        )
        prior = q("#review-percent").inner_text()
        page.mouse.wheel(0, -160)
        expect(q("#review-percent")).not_to_have_text(prior)
        zx, zy, scale = camera()
        assert scale > zoom
        assert abs(zx + (dx - x) * scale / zoom - dx) < 2
        assert abs(zy + (dy - y) * scale / zoom - dy) < 2

        # Drag the opposite pane, avoiding the controls along the bottom.
        rect = primary.bounding_box()
        left, top = rect["x"] + 55, rect["y"] + 95
        page.mouse.move(left, top)
        page.mouse.down()
        expect(primary).to_have_css("cursor", "grabbing")
        page.mouse.move(left + 40, top + 32, steps=5)
        page.mouse.up()
        expect(primary).to_have_css("cursor", "grab")
        px, py, current = camera()
        assert current == scale and abs(px - zx - 40) < 2 and abs(py - zy - 32) < 2
        q("#review-fit").click()

    def editor_styles(archive):
        imported = page.request.post(
            url + "api/import",
            data=archive,
            headers={"Content-Type": "application/zip"},
        )
        assert imported.ok, imported.text()
        page.goto(url, wait_until="networkidle")
        page.evaluate("() => document.fonts.ready")
        return card_styles(q("#nodes [data-block]"))

    def compare_cards(*versions):
        page.mouse.move(0, 0)
        panes = q(".review-pane:visible").all()
        assert len(panes) == len(versions)
        for pane, expected in zip(panes, versions, strict=True):
            # Ports follow each pane's own connections and stay read-only.
            ports = pane.locator(".port.used")
            assert ports.count() == 2 * pane.locator(".review-map [data-edge]").count()
            expect(ports.first).to_have_css("pointer-events", "none")
            expect(pane.locator("[data-action]")).to_have_count(0)
            actual = card_styles(pane.locator(".review-card[data-key]"))
            assert actual.keys() == expected.keys()
            for key, reference in expected.items():
                for part, value in reference.items():
                    assert actual[key].get(part) == value, (
                        pane.get_attribute("data-mode"),
                        key,
                        part,
                        actual[key].get(part),
                        value,
                    )

    def description(pane, text):
        card = pane.locator(event)
        toggle = card.locator(".disclosure")
        body = card.locator(".inline-description")
        expect(toggle).to_have_attribute("aria-controls", body.get_attribute("id"))
        expect(toggle).to_have_attribute("aria-expanded", "true" if text else "false")
        if text:
            expect(body).to_be_visible()
            expect(body).to_contain_text(text)
            expect(card).to_have_css("width", "240px")
        else:
            expect(body).to_be_hidden()

    # Render both real editor versions first so a longer proposed name is
    # measured against the same title and icon. Review starts from the original.
    assert page.request.post(url + "api/theme", data={"theme": "dark"}).ok
    archive = (EXAMPLES / "fileguard.flow").read_bytes()
    policy = EXAMPLES / "fileguard-policy-13.json"
    proposed = apply_edits(import_project(archive), json.loads(policy.read_bytes()))
    new_cards = editor_styles(export_project(proposed))
    old_cards = editor_styles(archive)
    assert old_cards["events"]["text"] == "Next event"
    assert new_cards["events"]["text"] == "Dispatch event"
    before = workspace()
    q("[data-action=projects]:visible").first.click()
    q("[data-action=review]:visible").first.click()
    q("#review input[type=file]").set_input_files(policy)
    expect(q("#proposal-size")).to_have_text("102 operations")
    q("#review .primary").click()
    expect(q("#review-layout button")).to_have_text(
        ["Basic", "Detailed", "Side by side"]
    )
    expect(q("#review-layout [data-layout=selected]")).to_have_attribute(
        "aria-pressed", "true"
    )
    expect(q("#review-actions")).to_be_visible()
    expect(details).to_be_visible()
    comparison("Next event", "Dispatch event")
    comparison("Windows Filter Manager", "Invoice.pdf is at generation 7")
    expect(primary.locator(event + ".focused")).to_be_visible()
    expect(primary.locator(event)).not_to_contain_text("Next event")
    compare_cards(new_cards)
    expect(counter).to_have_text("1 of 8")
    q("#change-next").click()
    comparison("Not present", "Refresh policy")
    for mode in ("inline", "split", "selected"):
        layout(mode)
        expect(counter).to_have_text("2 of 8")
        comparison("Not present", "Refresh policy")
        target = secondary if mode == "split" else primary
        expect(target.locator('.focused[data-key="block:refresh"]')).to_be_visible()
        if mode == "split":
            compare_cards(old_cards, new_cards)
        else:
            compare_cards(new_cards)
        check_width()
    q("#change-prev").click()
    expect(counter).to_have_text("1 of 8")
    comparison("Next event", "Dispatch event")

    q("#full-preview").click()
    expect(q("#review.full-preview")).to_be_visible()
    expect(q("#review-actions")).to_be_hidden()
    layout("inline")
    expect(primary.locator(event + " .review-old")).to_have_text("Next event")
    expect(primary.locator(event + " .review-new")).to_have_text("Dispatch event")
    layout("split")
    expect(primary.locator(event + ".focused")).to_contain_text("Next event")
    expect(secondary.locator(event + ".focused")).to_contain_text("Dispatch event")
    added, removed = '[data-key="block:rollback"]', '[data-edge="e7"]'
    expect(primary.locator(added)).to_have_count(0)
    expect(secondary.locator(added)).to_contain_text("Record failure")
    expect(primary.locator(removed)).to_have_count(1)
    expect(secondary.locator(removed)).to_have_count(0)

    # Review shares expansion across layouts and panes, but each side reads
    # its own description. None of these actions changes the editor.
    toggle = event + " .disclosure"
    old_text, new_text = "Windows Filter Manager", "Invoice.pdf is at generation 7"
    primary.locator(toggle).click()
    description(primary, old_text)
    description(secondary, new_text)
    expect(q("#nodes [data-block=events] .inline-description")).to_be_hidden()
    assert workspace() == before
    layout("inline")
    description(primary, new_text)
    primary.locator(toggle).click()
    description(primary, None)
    primary.locator(toggle).click()
    layout("selected")
    description(primary, new_text)
    layout("split")
    description(primary, old_text)
    description(secondary, new_text)
    secondary.locator(toggle).click()
    description(primary, None)
    description(secondary, None)
    compare_cards(old_cards, new_cards)
    expect(counter).to_have_text("1 of 8")
    assert workspace() == before
    linked_camera()
    secondary.locator('[data-key="block:open"] [data-enter]').click()
    expect(q("#review-flow option:checked")).to_have_text("Inspect open")
    q("#review-fit").click()
    condition = '.review-label[data-key="arrow:e6"]'
    primary.locator(condition).click()
    comparison("Deny", "Blocked")
    expect(primary.locator(condition + ".focused")).to_have_text("Deny")
    expect(secondary.locator(condition + ".focused")).to_have_text("Blocked")
    for mode in ("inline", "selected", "split"):
        layout(mode)
        comparison("Deny", "Blocked")
        if mode == "inline":
            expect(primary.locator(condition + " .review-old")).to_have_text("Deny")
            expect(primary.locator(condition + " .review-new")).to_have_text("Blocked")
        check_width()
    q("#review-back").click()
    expect(q("#review-flow option:checked")).to_have_text("Windows minifilter")
    version("before")
    expect(primary.locator(event)).to_contain_text("Next event")
    compare_cards(old_cards)
    version("after")
    expect(primary.locator(event)).to_contain_text("Dispatch event")
    compare_cards(new_cards)
    version("changes")
    expect(details).to_be_visible()
    comparison("Next event", "Dispatch event")
    assert workspace() == before

    page.set_viewport_size({"width": 390, "height": 844})
    for full in (True, False):
        if not full:
            page.keyboard.press("Escape")
            expect(q("#review-actions")).to_be_visible()
        for mode in ("selected", "inline", "split"):
            layout(mode)
            comparison("Next event", "Dispatch event")
            check_width()
    # A layout switch must keep a removed item visible, even when its
    # replacement occupies the same location in the other version.
    layout("selected")
    q("#review-flow").select_option(label="Deny open")
    q("#change-next").click()
    layout("split")
    expect(counter).to_have_text("2 of 8")
    expect(primary.locator('[data-key="block:unknown"].focused')).to_be_in_viewport()
    page.keyboard.press("Escape")
    expect(q("dialog")).to_be_hidden()
    assert workspace() == before

    # Resolve removed and retargeted references against the right version
    # when the batch also renames their definitions.
    page.set_viewport_size({"width": 1366, "height": 820})
    q("[data-action=projects]:visible").first.click()
    q("[data-action=review]:visible").first.click()
    q("#paste-edits").click()
    operations = [
        {"op": "update_flow", "flow": "open", "name": "Renamed Open"},
        {"op": "update_flow", "flow": "change", "name": "Renamed Track"},
        {"op": "remove_block", "flow": "main", "id": "open"},
        {"op": "update_block", "flow": "main", "id": "update", "ref": "open"},
        {"op": "set_entry", "flow": "invalidate", "target": "remove"},
    ]
    q("#review textarea").fill(json.dumps(operations))
    q("#review .primary").click()
    comparison("Inspect open", "Not present")
    for mode in ("selected", "inline", "split"):
        layout(mode)
        removed_open = primary.locator('.review-card[data-key="block:open"]')
        expect(removed_open).to_contain_text("Inspect open")
        assert card_styles(removed_open)["open"] == old_cards["open"]
        if mode == "inline":
            changed = primary.locator('[data-key="block:update"]')
            expect(changed.locator(".review-old")).to_contain_text("Track change")
            expect(changed.locator(".review-new")).to_contain_text("Renamed Open")
            q("#change-next").click()
            comparison("Track change", "Renamed Open")
    # Redirecting Entry should leave the terminal in the same position.
    q("#review-flow").select_option(label="Invalidate cache")
    positions = q(".review-card.entry").evaluate_all(
        "els => els.map(e => [e.style.left, e.style.top])"
    )
    assert len(positions) == 2 and positions[0] == positions[1]
    page.keyboard.press("Escape")
    assert workspace() == before
    assert not errors, errors
    page.close()
    print("Review layout switching, comparison, linked cameras and mobile passed")


if __name__ == "__main__":
    with TemporaryDirectory() as tmp, sync_playwright() as pw:
        server = create_server(0, Path(tmp) / "comparison.sqlite3")
        Thread(target=server.serve_forever, daemon=True).start()
        browser = getattr(pw, sys.argv[1] if len(sys.argv) > 1 else "chromium").launch()
        try:
            exercise(browser, f"http://127.0.0.1:{server.server_port}/")
        finally:
            browser.close()
            server.shutdown()
            server.server_close()
