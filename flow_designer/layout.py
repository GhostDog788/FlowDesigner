"""Deterministic left-to-right layout in unzoomed diagram coordinates."""

from collections import defaultdict
from statistics import mean

COLUMN_GAP, ROW_PITCH = 100, 184  # Also used by the browser's placement tool.


def text_width(text):
    """Approximate the 16 px title without depending on local fonts or a browser."""
    # Only the first few characters can affect a capped width. Count CJK
    # and unknown scripts generously, leaving exact measurements to the editor.
    width = 0
    for c in text[:60]:
        if c in " ilIj.,:;!|'":
            width += 5
        elif c in "frt()-":
            width += 6
        elif not c.isascii() or c in "MWmw@%":
            width += 16
        elif c.isupper():
            width += 11
        else:
            width += 9
    return width


def card_width(block, definitions=None):
    """The persisted layout always describes collapsed cards."""
    if "kind" in block:
        return 75 if block["kind"] == "entry" else 66
    shared = "ref" in block
    if shared and definitions is None:
        return 240
    item = definitions[block["ref"]] if shared else block
    # Chevron, icon and gutter, then either 14 px padding or an Open button.
    return min(240, max(120, text_width(item["name"]) + (74 if shared else 60)))


def boundaries(flow, *, reset=False):
    """Match positionTerminals in web/graph/model.js. Keep manually positioned endpoints by default."""
    blocks = {b["id"]: b for b in flow["blocks"]}
    entry = blocks[flow["entry"]]
    end = next(b for b in blocks.values() if b.get("kind") == "end")
    if reset:
        entry.pop("pinned", None)
        end.pop("pinned", None)
    start = next((a for a in flow["arrows"] if a["source"] == entry["id"]), None)
    exits = [a for a in flow["arrows"] if a["target"] == end["id"]]
    xs = [b["x"] for b in blocks.values() if "kind" not in b]
    if not entry.get("pinned"):
        entry.update(
            x=min(xs) - (360 if start["label"] else 205) if start else -260,
            y=blocks[start["target"]]["y"] if start else 0,
        )
    if not end.get("pinned"):
        ys = [blocks[a["source"]]["y"] for a in exits]
        end.update(
            x=max(xs) + (360 if any(a["label"] for a in exits) else 205)
            if start
            else 260,
            y=(min(ys) + max(ys)) / 2 if ys else entry["y"],
        )


def column_centers(columns, rank, half, rooms):
    """Use the widest step in each column. Keep the edges of the drawing centered."""
    radii = [max(half[k] for k in col) for col in columns]
    gaps = [COLUMN_GAP] * (len(columns) - 1)
    for (u, v), room in rooms.items():
        lo, hi = sorted((rank[u], rank[v]))
        if hi == lo + 1:
            gaps[lo] = max(gaps[lo], room)
        elif hi > lo + 1:
            # Long return paths need turning space at both ends.
            gaps[lo] = max(gaps[lo], 124)
            gaps[hi - 1] = max(gaps[hi - 1], 124)
        elif u == v and gaps:
            i = min(lo, len(gaps) - 1)
            gaps[i] = max(gaps[i], room, 144)
    xs = [0]
    for i, gap in enumerate(gaps):
        xs.append(xs[-1] + radii[i] + gap + radii[i + 1])
    center = (xs[-1] + radii[-1] - radii[0]) / 2
    return [x - center for x in xs]


def arrange(flow, movable=None, *, definitions=None):
    """Use DFS to separate feedback edges, then rank, order and center columns."""
    cards = {b["id"]: b for b in flow["blocks"] if "kind" not in b}
    if not cards:
        return boundaries(flow, reset=movable is None)
    out = defaultdict(list)
    incoming = defaultdict(list)
    rooms = {}
    first = None
    for a in flow["arrows"]:
        u, v = a["source"], a["target"]
        if u == flow["entry"]:
            first = v
        elif u in cards and v in cards:
            if u != v:
                out[u].append(v)
                incoming[v].append(u)
            # Leave room for a condition, its padding and the arrowhead.
            # Multiple arrows between the same two steps share this gap.
            key = tuple(sorted((u, v)))
            room = min(188, text_width(a["label"]) + 38)
            if key in rooms:
                room = max(room, rooms[key], 144)
            rooms[key] = max(COLUMN_GAP, room)

    # A reverse postorder gives a forward DAG when we ignore the back edges.
    seen, post = set(), []
    for root in [first, *cards]:
        if root in seen:
            continue
        stack = [(root, False)]
        while stack:
            u, done = stack.pop()
            if done:
                post.append(u)
            elif u not in seen:
                seen.add(u)
                stack.append((u, True))
                stack.extend((v, False) for v in reversed(out[u]))
    rank = {}
    for v in reversed(post):
        if v == first:
            rank[v] = 0
            continue
        parents = {u: rank[u] for u in incoming[v] if u in rank}
        col = max(parents.values(), default=-1) + 1
        # A fork may try the same shared flow twice, with a fallback from
        # the first attempt to the second. Stack those two sibling uses.
        if len(parents) > 1 and "ref" in cards[v]:
            last = [u for u, i in parents.items() if i == col - 1]
            if (
                len(last) == 1
                and cards[last[0]].get("ref") == cards[v]["ref"]
                and any(p in parents for p in incoming[last[0]])
            ):
                rank[v] = col - 1
                continue
        # Join several early exits beside the final check instead of
        # spanning the entire chain with stacked return wires.
        if parents and col - min(parents.values()) > 2:
            col -= 1
        rank[v] = col

    columns = [[] for _ in range(max(rank.values()) + 1)]
    for key in cards:
        columns[rank[key]].append(key)
    ys = {}

    def center(col):
        for i, k in enumerate(col):
            ys[k] = (i - (len(col) - 1) / 2) * ROW_PITCH

    for col in columns:
        center(col)
    # Barycentric sweeps untangle adjacent branches without moving a child
    # into its parent's column. Stable ties keep the author's block order.
    for _ in range(2):
        for groups, links, sign in (
            (columns, incoming, 1),
            (reversed(columns), out, -1),
        ):

            def score(k, links=links, sign=sign):
                values = [ys[n] for n in links[k] if rank[k] - rank[n] == sign]
                return mean(values) if values else ys[k]

            for col in groups:
                if len(col) > 1:
                    col.sort(key=score)
                    center(col)
    # Leaves that return to a single hub can use its top and bottom
    # ports. Reserve the right side for the forward branch.
    for i, col in enumerate(columns[:-1]):
        if len(col) != 1:
            continue
        hub = col[0]
        children = columns[i + 1]
        paired = [k for k in children if set(incoming[k]) == set(out[k]) == {hub}]
        if len(paired) == 2 and len(children) > 2:
            for k in paired:
                children.remove(k)
                rank[k] = i
            col[:] = [paired[0], hub, paired[1]]
            center(col)
            center(children)
    half = {k: (card_width(b, definitions) + 1) // 2 for k, b in cards.items()}
    xs = column_centers(columns, rank, half, rooms)
    fixed = [b for b in flow["blocks"] if b.get("pinned")]
    if movable is None or (not fixed and len(movable) == len(cards)):
        for k, card in cards.items():
            card.update(x=xs[rank[k]], y=ys[k])
    else:
        # In an existing drawing keep the author's coordinates. Anchor new
        # steps near a connected neighbor and search free rows on both sides.
        placed = {k: b for k, b in cards.items() if k not in movable}

        def spacing(u, v):
            return half[u] + half[v] + rooms[tuple(sorted((u, v)))]

        for col in columns:
            for k in col:
                if k in placed:
                    continue
                left = [placed[n] for n in incoming[k] if n in placed]
                right = [placed[n] for n in out[k] if n in placed]
                if left or right:
                    x = (
                        max(b["x"] + spacing(k, b["id"]) for b in left)
                        if left
                        else min(b["x"] - spacing(k, b["id"]) for b in right)
                    )
                    base = mean(b["y"] for b in left + right)
                else:
                    x, base = xs[rank[k]], ys[k]
                occupied = {
                    round((b["y"] - base) / ROW_PITCH)
                    for b in [*placed.values(), *fixed]
                    if abs(b["x"] - x) < half[k] + half.get(b["id"], 38) + COLUMN_GAP
                }
                row = 0
                while row in occupied:
                    row = -row if row > 0 else 1 - row
                cards[k].update(x=x, y=base + row * ROW_PITCH)
                placed[k] = cards[k]
    boundaries(flow, reset=movable is None)
