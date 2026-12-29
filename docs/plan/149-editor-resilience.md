# 149. Editor resilience

Exercise startup, filter edits and export when browser preferences are blocked or
full. Keep optional preferences separate from explicit saves, surface failures
for user work and retain existing keys. Check undo, source replacement, sharing
and exports across the editor. Verify browser failures before changing behavior.

Check Undo and Redo availability during the delay that groups slider edits. A
first edit should immediately enable Undo and a change after undo should disable
Redo until the edit returns to its original value.

Skip damaged browser records individually, retaining older looks that have no
description or filter list. Share that reader with Live. Do not rewrite storage.
