# 147. Project library and panel cleanup

Keep each saved item with its selector option so saving doesn't parse positions
out of strings. Share brush validation across browser storage and project files.
Use the panel menu's command IDs for modal shortcut routing. Preserve file formats,
shortcuts and layout. Verify project transfer, panel switching and saved brushes.

Import the freshly identified pictures and library in one IndexedDB transaction.
Avoid the normal autosave cleanup scan per picture. Keep the single-picture
fallback when storage is unavailable.
