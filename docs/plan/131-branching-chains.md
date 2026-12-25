# 131: Branching chains

Status: proposed, not started.

Today a chain is one line: each filter works on the result of the one before. Some pictures need
two results side by side that are then combined, such as glowing outlines over a dithered picture.

## Proposal

The list stays, and its line can split and join again.

- **Split**: from a place in the chain, some filters run on a line of their own. They start from the
  picture at the split, or from the original.
- **Join**: the result of that line is laid over the main line with a blend mode, a strength and a mask.
- Both show in the metro line, as a second track beside the first. A chain without a split looks and
  works as it does now.

Making one: "Branch from here" in a filter's menu, or dropping a filter beside another one.

## Why not a node canvas

It allows any graph, but it takes room from the picture, is hard to use on a phone, and needs its own
way to select, undo and set keys. Nearly all uses are "two results, blended", which a branch covers.
The stored form below could be drawn as nodes later.

## How it fits what is there

Painted areas are already branches: `state.chain` is flat, entries next to each other share an
`area`, start from the original and are laid over the rest (`trackAreas` in the package).

- `ChainEntry.branch?: string`, and `state.branches: Record<id, { from: "split" | "source"; blend; mix }>`.
  The chain stays one flat list, so reorder, undo, audio, keyframes and timing keep working.
- `trackAreas` becomes `trackBranches`. An area is a branch whose mask is painted.
- Both runners (main thread and worker), exports, previews and thumbnails use it already.
- Blend modes are those of the layers (`BLENDS` in `utils/layers.ts`).
- Links, saved looks and projects gain the two fields. A chain without a branch is stored as before.
- A branch that holds no enabled filter does nothing.

## Steps

1. Package: branches in the runner and worker, with tests for order, blends, masks and pooled canvases.
2. State: reducer, links, projects, undo names.
3. Column: the second track, split and join rows, dragging between tracks, keyboard and phone.
4. Agent tools, looks that use it, screenshots.

## Left out at first

Branches within branches, more than two inputs to a join, and filters that take a second picture (such
as displacement by another branch). The last is the most useful next step.
