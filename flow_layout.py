"""Deterministic left-to-right layout for the editor's fixed-width cards."""

from collections import defaultdict
from statistics import mean

DX, DY = 380, 220


def boundaries(flow, *, reset=False):
    """Match positionTerminals in web/model.js. Keep manually positioned endpoints by default."""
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
            x=min(xs) - (360 if start["label"] else 244) if start else -260,
            y=blocks[start["target"]]["y"] if start else 0,
        )
    if not end.get("pinned"):
        ys = [blocks[a["source"]]["y"] for a in exits]
        end.update(
            x=max(xs) + (360 if any(a["label"] for a in exits) else 244)
            if start
            else 260,
            y=(min(ys) + max(ys)) / 2 if ys else entry["y"],
        )


def arrange(flow, movable=None):
    """Use DFS to separate feedback edges, then rank, order and center columns."""
    cards = {b["id"]: b for b in flow["blocks"] if "kind" not in b}
    if not cards:
        return boundaries(flow, reset=movable is None)
    out = defaultdict(list)
    incoming = defaultdict(list)
    first = None
    for a in flow["arrows"]:
        u, v = a["source"], a["target"]
        if u == flow["entry"]:
            first = v
        elif u in cards and v in cards and u != v:
            out[u].append(v)
            incoming[v].append(u)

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
        parents = [rank[u] for u in incoming[v] if u in rank]
        col = max(parents, default=-1) + 1
        # Join several early exits beside the final check instead of
        # spanning the entire chain with stacked return wires.
        if parents and col - min(parents) > 2:
            col -= 1
        rank[v] = 0 if v == first else col

    columns = [[] for _ in range(max(rank.values()) + 1)]
    for key in cards:
        columns[rank[key]].append(key)
    ys = {}

    def center(col):
        for i, k in enumerate(col):
            ys[k] = (i - (len(col) - 1) / 2) * DY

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
    if movable is None:
        for k, card in cards.items():
            card.update(x=(rank[k] - (len(columns) - 1) / 2) * DX, y=ys[k])
    else:
        # In an existing drawing keep the author's coordinates. Anchor new
        # steps near a connected neighbor and search free rows on both sides.
        placed = {k: b for k, b in cards.items() if k not in movable}
        fixed = [b for b in flow["blocks"] if b.get("pinned")]
        for col in columns:
            for k in col:
                if k in placed:
                    continue
                left = [placed[n] for n in incoming[k] if n in placed]
                right = [placed[n] for n in out[k] if n in placed]
                if left or right:
                    x = (
                        max(b["x"] for b in left) + DX
                        if left
                        else min(b["x"] for b in right) - DX
                    )
                    base = mean(b["y"] for b in left + right)
                else:
                    x, base = rank[k] * DX, ys[k]
                occupied = {
                    round((b["y"] - base) / DY)
                    for b in [*placed.values(), *fixed]
                    if abs(b["x"] - x) < 280
                }
                row = 0
                while row in occupied:
                    row = -row if row > 0 else 1 - row
                cards[k].update(x=x, y=base + row * DY)
                placed[k] = cards[k]
    boundaries(flow, reset=movable is None)
