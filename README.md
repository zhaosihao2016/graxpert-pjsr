# GraXpert Bridge — use your GraXpert from inside PixInsight

A PixInsight script (PJSR) that runs **your own GraXpert installation** on the
active image or on a whole folder: background extraction, denoising and
deconvolution (objects or stars).

The script contains **no GraXpert code, no AI models and no data**. It starts
the `GraXpert.exe` you already have and hands it the image, nothing else.

> Why a script and not a Process? The official GraXpert process for PixInsight
> (DeepSkyForge) was discontinued because PixInsight's coding rules forbid
> running components of other image-processing applications. A small PJSR script
> that you install yourself is the only supported way left.

---

## Install

1. Copy `GraXpertBridge.js` into your PixInsight script folder, for example
   - Windows: `C:\Program Files\PixInsight\src\scripts\`
   - macOS: `/Applications/PixInsight/src/scripts/`

   or add this folder with **Script → Feature Scripts… → Add**.
2. **Script → Utilities → GraXpert Bridge**.

Requirements: PixInsight and GraXpert 3.0.0 or newer. Tested with
GraXpert 3.1.0rc2 (Umbriel) on Windows.

## The window

Each tool has its own page with its parameters, a log line builder and a
**pipeline** list:

| Tool | Command | Parameters |
|---|---|---|
| Background extraction | `background-extraction` | correction, smoothing, keep the background image |
| Denoising | `denoising` | strength, AI version, batch size |
| Deconvolution | `deconv-obj` / `deconv-stellar` | strength, PSF size, AI version, batch size |

- **Apply to this image** runs the step on the active image.
- The pipeline keeps the steps in order; each step remembers its own values.
  Add with **Add step**, read values back with **Apply these values to the panel**,
  move with the arrow buttons or a double click, delete with **Remove**.
- **Run pipeline** applies all steps to the active image, in order.
- **Run on a folder…** applies the pipeline of the page to every image of a folder.
- **Save pipeline… / Load pipeline…** keep your pipelines in a text file.

GraXpert runs on a float32 TIFF copy of your image and the result comes back as
FITS, so the result stays linear and full precision. 16-bit integer TIFFs are
deliberately not used: GraXpert hangs on them.

## Command line

The same script works without the window, for scripts, batches or a headless
session:

```
-i=FOLDER        folder with the images to process
-o=FOLDER        where the results go (default: into -i)
-flow=STEPS      the pipeline
-suffix=TEXT     name ending of a result (default _graxpert)
-prefix=TEXT     name start of a result (default: none)
-extension=EXT   file type of a result (default: the type of the source)
-gpu=false       do the work on the CPU
-verbose         show what GraXpert prints
-help            the usage text
```

```
-flow="background-extraction -correction Division -smoothing 0.3,deconv-obj -strength 0.5 -psfsize 2.0,denoising -strength 0.4"
```

From a script:

```javascript
var P = new ExternalProcess;
P.start( #script_file, [ '-i=D:/lights', '-o=D:/lights/bridged',
                         '-flow=background-extraction -correction Division,denoising -strength 0.6' ] );
P.waitForFinished();
```

Notes found the hard way and handled by the script:

- GraXpert takes the input file as a **positional argument**, not `-i`.
- `-ai_version` does not accept `latest`; it is left out entirely unless you
  type a version like `1.0.1`.
- The GPU path can fail inside ONNX Runtime; a failed GPU run is retried on the
  CPU automatically.
- A failed AI-model download is still reported as "download successful" and then
  GraXpert stays silent forever. The script stops a run that prints nothing for
  ten minutes and tells you which model folder to delete.

## First run: the AI models

The first time a step runs, GraXpert downloads the AI model it needs
(background extraction and denoising are usually already there after one run of
the GraXpert program itself, the two deconvolution models are not). The
download comes from GraXpert's own model server and takes several hundred
megabytes.

The script does not start a download while a step is running, and it will not
let you abort the run during it: killing GraXpert halfway through a download
leaves a broken model folder, and GraXpert then reports "download successful"
anyway and stops responding. If that happened, quit the run, delete the broken
folder under

- Windows: `%LOCALAPPDATA%\GraXpert\GraXpert\`
- macOS: `~/Library/Preferences/GraXpert/`

(`deconvolution-object-ai-models`, `deconvolution-stars-ai-models`, and so on)
and start the step again.

## GPU

CUDA / DirectML must work in GraXpert itself first: run GraXpert once, let it
download its models, and try a denoise there. If the GPU fails in GraXpert, the
script falls back to the CPU with a warning, which is slower but correct.

## License

MIT — see [LICENSE](LICENSE).

GraXpert is a separate program by Steffen Härtel and contributors, licensed
under GPL-3.0; it is not included here.
