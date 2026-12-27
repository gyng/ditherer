# 133 — Review fixes

Trace edits through drawing, undo, project storage and export. Check that later
media choices win and that abandoned work releases its resources. Follow the
same inputs through the app, worker and package runners.

For each confirmed failure, reproduce it at the lowest practical test layer
and fix the boundary that loses the data or resource. Leave product choices and
redesigns for a separate review. Run affected tests as fixes land, then the
quick checks and full unit suite. The coordinator runs browser and GL checks.

## Second pass

Reproduce the submenu focus change and slow slideshow renders with component
tests. Keep the existing pointer and canvas assertions in the browser suite.
For drawings, recover everything available when a layer or stamp was already
missing or cannot be decoded. Warn on restore and keep later edits saveable.
If pixels are present and encoding fails, protect the previous save and retry.

## Slideshow saves

Hold the restore at the video element in the file test, independent of the media cache.
Protect the gap between metadata and the first restored frame. If decoding fails,
keep the slideshow picture out of the project and explain how to continue.

## Preview submenu follow-up

Test focus moving back to the parent menu while crossing the gap to Preview.
Keep the destination still as it opens and preserve dismissal by another item,
keyboard navigation or leaving the menu. Keep the workflow spec unchanged.
