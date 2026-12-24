# 130 — Camera, history, projects, batch export and print separations

Five additions that are asked for by the same people: those who come back to a picture, and take
it elsewhere.

- **Camera.** One more live stream, like a shared screen, so filters, layers and recording need
  nothing new. The camera that looks at people is mirrored, which is done as each frame is drawn, so
  a photo and an export have what was on screen. Phones allow one camera at a time: the first is
  stopped before the other starts, and starts again if that fails.
- **History.** The undo steps, with names. A step stores only a snapshot, so its name is worked out
  from what differs to the one before, and only while the list is open. This way old steps and new
  kinds of edits need no bookkeeping. One that is not known is "Change settings".
- **Projects.** A drawing that was given a name. It is the same record as an autosaved drawing, saves
  the same way, and does not count toward the twelve that are kept. Unlike those it is also saved
  with only filters on it. A `.ditherer` file is a ZIP with the picture or video, the pictures of
  layers and `project.json`. What it unpacks to is limited, and only pictures and videos come out.
- **Several pictures in a project.** Each stays a record of its own, as a drawing without a project
  is, and the records of one project name the same `set` and have an `order`. So saving, reloading
  and two tabs work as before. While a project is open, whatever is opened becomes another picture of
  it, with the same filters and nothing drawn on it, until the project is closed. The strip under the
  stage has them. One that is taken out becomes a recent drawing. A file with several pictures has a
  folder for each. Undo ends at a change of the picture. A slideshow is not work on a project: its
  last look stays on the screen, and is kept only once something else is changed.
- **Many pictures.** Each goes through `renderFrameForExport`, at the size it would have when opened,
  as filters work on pixels. One that fails is named and does not stop the rest.
- **Print separations.** Either a plate for each color of the result, or CMYK with or without dots.
  Plates are black on white, with the same registration marks on each. The color of the paper is
  left out by itself only when it is close to white.

- **Source menu and local files.** The button with the file name opens a menu of everything a picture
  can come from. Where the browser gives handles to files, the last six are listed and open again,
  and a project opened from or saved to a `.ditherer` file goes back to that file. It is not written
  if the file changed since, for example through a synced folder. The handle is kept with the project,
  and dropped when a second tab goes on with a copy, so that two tabs never write to one file.
  Questions and writing take time, so each opening has a session number, and a save that finds
  another one stops. Opening a file whose project this browser has goes on with that project.
  Everything that opens a picture takes a number from `openingRef`, and only the newest may show
  its result. Nothing is saved to a file while something opens, or until a slideshow has put the
  picture back. A project with later changes than its file offers to open the file as it was saved.
- **Installed app.** Several pictures opened together go to the export of many. The icon's menu has the
  camera and the projects. The screen stays on during exports and slideshows, and the icon gets a dot
  when an export ends in the background.

Considered for the installed app and left out: notifications (a permission for little more than the
dot), push and background sync (there is no server), drawing in the title bar (the app has no top
bar), tabs and widgets (few systems have them), and links with a protocol of its own.

Left out: videos in a batch, choosing real ink colors such as those of a risograph, and trapping.
