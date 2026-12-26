# Flow Designer issue log

## FD-001 — A branch appears to start at another arrow’s label

**Reported 2026-12-25** · Canvas routing · Fixed and verified 2026-12-25

In CSV Processor, the upper **Read CSV** reference already points to **Show preview** through **File is valid**. Adding an arrow labeled **hhhh** from that same reference to **Save records** makes it look as if **hhhh** starts underneath the **File is valid** label.

[Original screenshot](001-arrow-origin-before.png)

**Expected behavior**

Each arrow should be independently traceable from the edge of its source block to its destination. A label should never look like a connection point.

**How to reproduce**

1. Open the CSV Processor main flow.
2. Connect the upper Read CSV block to Save records and label the arrow `hhhh`.
3. Follow the line upward from `hhhh` toward Read CSV. The two arrows share their first segment and the label covers the point where they split.

**Fix**

Arrows on the same side of a block now have separate connection points. In this example, `hhhh` leaves the lower part of the upper Read CSV block and reaches its own arrowhead at Save records. The change affects drawing only. Existing projects use the new routing when the editor reloads.

[Verified result](001-arrow-origin-after.png)

**Regression check**

The [browser test](../../tests/browser.py) recreates the layout, saves it and reloads it. It verifies that the two arrows start at distinct points on the block’s edge and that `hhhh` clears the File is valid label.

## FD-002 — Comparing block descriptions requires opening one editor at a time

**Reported 2026-12-25** · Canvas and properties · Fixed and verified 2026-12-25

Reading several descriptions together is difficult when each one requires hovering or opening an edit dialog. Selecting an arrow also leaves its full details out of view.

**Expected behavior**

- Give each block an easily clickable control on the left. Expand the description inside the block and keep it open until explicitly collapsed.
- Allow any number of simultaneous expansions, including separate references to the same definition.
- Show the full description and properties of the selected block or arrow on the right.

**Fix**

Click the chevron on the left of a block to show or hide its description. FD-010 moved this control into the title row. Long text scrolls inside the card. The editor temporarily moves nearby blocks down to make room, preserving the saved layout. Each placement remembers its own expansion state in SQLite and in exported projects.

Selecting a block or arrow opens Properties on the right, or below the canvas on smaller screens. The panel shows the full text, the flow and the connections. An arrow can have a detailed description in addition to its short label. Closing Properties leaves expanded descriptions open.

[Three open descriptions and the selected block’s properties](002-properties.png)

**Regression check**

The [browser test](../../tests/browser.py) verifies independent expansion, saved state after reload, block and arrow properties, long text, temporary spacing and a vertical connection. The [archive test](../../tests/test_designer.py) checks the optional fields and rejects invalid types.

## FD-003 — Fixed panel widths leave too little room for long text

**Reported 2026-12-25** · Workspace layout · Fixed and verified 2026-12-25

Explorer and Properties have fixed widths. A long block name can be hard to read, and the Properties panel can wrap a description into many short lines.

**Expected behavior**

Drag the inside edge of either panel to give it more space, or narrow it to make more room for the canvas.

**Fix**

Both panels now have draggable dividers. Double-click a divider to reset its size. The arrow keys resize a focused divider, Shift increases the step size and Enter resets it. When Properties appears below the canvas, its top edge adjusts the height.

SQLite stores the sizes across projects. The editor temporarily limits them on smaller screens to leave room for the canvas. Resizing a panel leaves project revisions and exported files unchanged.

[Explorer and Properties resized](003-resizable-panels.png)

**Regression check**

The [browser test](../../tests/browser.py) checks both drag directions, keyboard controls, a page reload, a narrower window, resizing the lower panel and resetting the defaults. The [server tests](../../tests/test_designer.py) cover persistence across projects and transfer to a new workspace using only the SQLite file.

## FD-004 — Dark mode

**Requested 2026-12-25** · Appearance · Implemented and verified 2026-12-25

The editor previously offered only a light theme. Use the moon or sun in the header to switch the canvas, panels, menus and dialogs together. The theme is saved in the SQLite workspace across projects and restarts. Exported flows keep their original content and take on the receiving workspace’s theme.

[Dark mode with expanded text and Properties](004-dark-mode.png)

**Regression check**

The [browser test](../../tests/browser.py) switches themes, reloads the page, opens a dialog and restores light mode using the keyboard. The [server tests](../../tests/test_designer.py) check that an older database upgrades without changing the active project and the saved preference survives moving the SQLite file.

## FD-005 — Dismissing Properties moves the diagram

**Reported 2026-12-25** · Canvas navigation · Fixed and verified 2026-12-25

Select a block to show Properties, then click an empty part of the canvas. The panel closes, but the diagram shifts as the editor recalculates its center. In a fitted view the zoom can also change.

**Expected behavior**

The panel slides away to reveal more canvas. Blocks and arrows stay at their screen positions, and the current zoom stays unchanged.

**Fix**

The camera uses the full canvas area regardless of whether Properties is visible. Dismissing the panel reveals more of the diagram without recentering or changing zoom. Opening Properties can still pan just enough to keep a selected item visible. The panel slides to the right on desktop and down on narrow screens. It closes immediately when reduced motion is enabled.

**Regression check**

The [browser test](../../tests/browser.py) measures a block and an arrow label on every animation frame while closing Properties. It covers clicking the background, pressing Escape on a narrow screen, and using the close button after panning and zooming. It also checks that dismissal leaves the saved project unchanged.

## FD-006 — The save indicator flickers while navigating

**Reported 2026-12-25** · Header and autosave · Fixed and verified 2026-12-25

Panning or zooming repeatedly switched the text beside the project name between “Saving…” and “Saved”. The movement was distracting while reading a flow.

**Expected behavior**

Keep the header steady during normal navigation and editing. Save changes automatically and surface failures so they can be retried.

**Fix and verification**

Removed the cloud icon and routine save messages. The header shows **Save failed · Retry** only if the workspace cannot save. The [browser test](../../tests/browser.py) checks the header during zoom and after autosave, simulates a failed write and retries it successfully.

## FD-007 — Animate Properties in both directions

**Requested 2026-12-25** · Properties panel · Implemented and verified 2026-12-25

Properties previously slid out but appeared abruptly when opened. It now slides in and out over 220 milliseconds from the right on desktop and from below on narrow screens. With reduced motion enabled, it opens and closes immediately.

**Regression check**

The [browser test](../../tests/browser.py) checks intermediate panel positions during both movements, verifies that an already visible block and arrow label stay stationary, and checks the reduced-motion setting.

## FD-008 — Properties slides in but disappears instantly on close

**Reported 2026-12-25** · Follow-up to FD-007 · Fixed and verified 2026-12-25

The original animation check passed in Chromium. In LibreWolf and Firefox the panel disappeared on dismissal because the browser stopped drawing it as soon as the editor set the hidden attribute.

**Fix**

The panel stops accepting input immediately and stays on screen while sliding out. The editor hides it once the transition finishes. Reopening the panel cancels the pending dismissal. Reduced motion still skips the animation.

**Regression check**

The [browser test](../../tests/browser.py) measures opening and closing separately. The closing check requires multiple visible positions after dismissal begins. The issue was reproduced and the fix verified in LibreWolf and Firefox. In LibreWolf, clicking the close button, clicking empty canvas and pressing Escape all moved the panel fully offscreen while the diagram stayed stationary.

## FD-009 — Show Entry and End as separate blocks

**Requested 2026-12-26** · Flow diagram · Implemented and verified 2026-12-26

The Entry badge marked the first step, but the diagram had no separate starting block or shared destination for branches that finish.

**Behavior**

Every main and reusable flow now has a green **Entry** and a red **End**. Entry has one arrow to the first step once a step exists. Draw from Entry to change that step. Blocks without an outgoing path connect to End automatically. Draw or label an End arrow to keep it when adding another branch. Both endpoints can be moved and inspected. They stay with their flow during deletion and extraction.

Older projects keep their first step and existing connections. When the entire old diagram was visible and the new endpoints would be clipped, the editor fits the diagram on upgrade.

**Regression check**

The [browser test](../../tests/browser.py) covers older projects and archives, changing the first step, multiple exits, repositioning End, nested flows, extraction, undo, reload and export. The [archive tests](../../tests/test_designer.py) verify the JSON round trip and reject invalid connections into Entry or out of End.

## FD-010 — Give block descriptions more room and use icons for operations

**Requested 2026-12-26** · Canvas and block editor · Implemented and verified 2026-12-26

The “Atomic block” row occupied nearly as much space as the description of **Show preview**. A block’s frame should identify its type and its icon should explain what the step does.

[Original screenshot](010-block-before.png) · [Updated Show preview block](010-block-after.png)

**Changes**

- Removed the type row. A collapsed step is now 68 pixels tall at 100% zoom, down from 106. The description opens directly below the title.
- Blue frames indicate atomic blocks. Purple frames and a ↗ button indicate flow references. Selection preserves each color. The type is also available on hover, in Properties and to screen readers.
- The operation picker names each icon. **App storage** uses the database, **Disk file** and **Data file** use the file icons, and **Display** uses the eye. Existing projects retain their icon choices.

**Regression check**

The [browser test](../../tests/browser.py) checks both themes, the compact layout, changing the operation and saving it across a reload. It also verifies that the frame and arrows stay intact, several descriptions can remain open, and references still open from the title row.

## FD-011 — Show the operation name on hover

**Requested 2026-12-26** · Operation icons · Implemented and verified 2026-12-26

Hovering over an operation icon used to show a sentence describing the action. The tooltip now matches the name in the operation picker. For example, the eye shows **Display** and the database shows **App storage**. This applies on the canvas, in Explorer, in Properties and in the picker.

**Regression check**

The [browser test](../../tests/browser.py) hovers over icons in light and dark mode and checks their tooltip names. It also verifies that hovering over the Disk file choice in the picker gives the same name.

## FD-012 — Give operation icons distinct meanings

**Requested 2026-12-26** · Operation picker · Implemented and verified 2026-12-26

The two file icons looked alike, and several common operations had no clear choice. The requested range was 10 to 40 distinct icons.

The [updated picker](012-operation-icons.png) groups 24 operations by purpose. Hovering or navigating with the keyboard explains the difference between options. For example, **Validation** checks data against rules and **Decision** selects a path. Older **Data file** and **Batch** choices display as **Disk file** and **Repeat**. See the [operation guide](../guide.md#choosing-an-operation).

The [archive tests](../../tests/test_designer.py) check the icon count, unique SVG drawings, and round trips for all current and legacy IDs. The [browser test](../../tests/browser.py) checks that the picker matches the server, each icon renders, names and explanations are distinct, and older archives open correctly.

## FD-013 — Remove the duplicate first-block command

**Requested 2026-12-26** · Block toolbar · Implemented and verified 2026-12-26

Removed **Set as first block** from atomic blocks and flow references. To change the starting step, click **Entry**, click **Choose first block**, and select the destination. Dragging an arrow from Entry still works.

The [browser test](../../tests/browser.py) checks both regular toolbars, changes the first step through Entry, verifies the saved arrow and undoes the change.
