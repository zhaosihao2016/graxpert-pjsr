# parts/

The script in eight sections, joined in this order by `build.py`:

1. `head.js` — settings, paths, the GraXpert executable, the process runner
2. `mid.js` — the image exchange with GraXpert (FITS/32-bit TIFF)
3. `ops.js` — folder runs, commands, single-image runs
4. `tools.js` — the definition of the four GraXpert commands
5. `ui_pipeline.js` — one line of the pipeline
6. `ui_core.js` — the small widgets and the log box
7. `ui_dialog.js` — the pages and the window
8. `main.js` — preferences, command line, entry point

```
python build.py     # in the repository root
```
