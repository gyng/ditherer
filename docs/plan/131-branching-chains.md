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

Making one: "Add a branch" in a filter's menu asks for the first filter of a line beside that one.
While a branch is open, Add goes on with it. A filter dropped between two of a branch joins it, and one
moved away from the others of its branch leaves it.

## Why not a node canvas

It allows any graph, but it takes room from the picture, is hard to use on a phone, and needs its own
way to select, undo and set keys. Nearly all uses are "two results, blended", which a branch covers.
The stored form below could be drawn as nodes later.

## How it fits what is there

Painted areas are already branches: `state.chain` is flat, entries next to each other share an
`area`, start from the original and are laid over the rest (`trackAreas` in the package).

- `ChainEntry.branch?: { id; from?: "source"; beside?; blend?; mix? }`, the same for each filter of the
  branch. `beside` is how many filters of the main line, right before it, run beside it. The chain
  stays one flat list, so reorder, undo, audio, keyframes and timing keep working.
- `trackAreas` follows both areas and branches, and a branch can lie inside an area.
- `reducers/branches.ts` keeps them in order when filters come, go or move (`arrangeBranches`), and
  gives those that run at the same time lanes of their own (`lanesOf`).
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

## Since then

- A press on the line between two stops inserts a filter there: `CHAIN_ADD` with `behind`, on the same
  line, or with `branch: null` on the main one behind a branch. The menu of a filter does the same.
- "Pin all previews" makes each stop the picture after its filter (`StepPreview` with `stop`), drawn four
  times a second. Pictures of steps are used again, so only what was drawn from them may be kept.
- Delay and Picture in Picture are made for branches.
