# Splyka

**Page and one-minute video:** [Українська](https://kittqatest-cloud.github.io/splyka/), [English](https://kittqatest-cloud.github.io/splyka/en.html), [Русский](https://kittqatest-cloud.github.io/splyka/ru.html)

A local video editor: timeline, titles, automatic captions, export up to 4K with no watermark.
Keyframes, speed curves, masks, colour and transitions.
Background removal, voice cleaning and voiceover in Russian, Ukrainian and English.
Steady camera, following an object (blur, centring, attached titles) and enlarging to Full HD or 4K.
Smooth slow motion: the missing frames of a slowed clip are drawn, also along a speed curve.
Everything runs on this computer. Media files are never uploaded anywhere.

## Run

**[Download the zip for Windows](https://github.com/kittqatest-cloud/splyka/releases/latest/download/Splyka.zip)**, extract it and double-click `Splyka.cmd`.
Needs Windows 10 or 11 and Chrome or Edge. FFmpeg and the models are downloaded when they are needed for the first time.
Projects and models are kept in `%LOCALAPPDATA%\Splyka`, finished videos in `Videos\Splyka`.

From the source, with Node.js 24 or newer: double-click `start.cmd`, or

    npm install
    npm run build
    npm start        # http://localhost:4790
    npm run setup    # optional: downloads all the models at once, about 2.5 GB

## From a phone

Press «С телефона» on the first screen, turn the access on and scan the code. A phone in the same Wi-Fi network opens the same
editor in its browser; the computer does the processing and the export. The access is off until you turn it on and after every start.
The connection is plain http inside the home network, so do not turn it on in a public one.

## Where things are

- `data/media` imported files, `data/projects` projects, `data/exports` finished videos, `data/trash` removed items
- `docs/` the project page in three languages (`npm run page` builds it from `scripts/page.ts`) with a one-minute presentation, edited in the editor itself; `brand/` the logo
- `shared/` data model and timeline maths, covered by `npm test` (the sound and storage tests need FFmpeg from `npm run setup`)
- `server/` import, sound mix, speech recognition, final MP4, disk space
- `server/transcribe-worker.ts` captions: a fast model for 25 European languages, Whisper for the others; `server/speech-pieces.ts` splits the sound and fits words to the voice
- `server/supertonic.ts` voiceover
- `server/phone.ts` who gets in from the network, `server/render.ts` export without a window for a phone
- `server/models.ts` what is downloaded, from where and with which checksums
- `server/launch.ts` start of the packaged program, `installer/` builds the zip and a Windows installer (Inno Setup)
- `server/*-worker.ts` one process per model: matting, denoise, speech, transcribe
- `src/engine/compositor.ts` draws a frame; the preview and the export share it
- `src/engine/effects.ts` colour and masks in one WebGL shader, `src/engine/transitions.ts` joins two clips
- `server/motion.ts` measures the camera path, `shared/motion.ts` smooths it, `src/engine/steady.ts` gives it to the drawing code
- `server/track-worker.ts` follows an object, `shared/place.ts` puts clips where the object is
- `shared/smooth.ts` works out which frames a slowed clip needs, `server/between-worker.ts` draws them into a new library file
- `server/upscale-worker.ts` enlarges a clip into a new library file
- `server/stretch.ts` sound on a speed curve, pitch kept
- `src/engine/exporter.ts` encodes frames with WebCodecs and streams them to the server

## Disk space

"Add files" opens the Windows dialog and links files from the same drive, so they take no extra space.
A link and the original are the same data: another program that edits the original in place changes it here too.
Files dropped into the window, or taken from another drive, are copied. The "Место на диске" window lists what
takes space and deletes files that no project uses. The original files are never deleted.

## How motion is stored

Key times count from the start of the clip, and points of a speed curve are moments of the source file. Both may lie
outside the clip, so a cut or a trim never changes the motion. A transition belongs to the second clip and lies half
before and half after the cut. It takes extra frames from the files; where there are none, the edge frame stays.

## Models for following, enlarging, slow motion and captions

- `tools/speech`: Parakeet TDT 0.6b v3 by NVIDIA, CC BY 4.0, ONNX copy from the sherpa-onnx authors
- `tools/track.onnx`: ViTTrack from the OpenCV model zoo, Apache 2.0
- `tools/between.onnx`: RIFE by hzwer, MIT, ONNX copy from walterlow
- `tools/upscale.onnx`: Real-ESRGAN general x4v3 by Xintao Wang, BSD 3-Clause, ONNX copy from EasyImageSharp

## Shortcuts

Space play, S split, Delete remove, Shift+Delete remove and close the gap, Ctrl+Z / Ctrl+Shift+Z undo and redo,
Ctrl+D duplicate, arrows one frame, Shift+arrows one second, Ctrl+wheel timeline zoom,
F full screen, ? the whole list, right click on a clip for its menu.

## Third-party parts

These are downloaded on first use, none of them is in the repository or in the zip:
FFmpeg (GPL build by gyan.dev), Whisper small (Apache 2.0), Robust Video Matting (GPL 3.0), DPDFNet (Apache 2.0),
Supertonic 3 voices (OpenRAIL-M: say in a published video that the voice is synthetic).

The zip has Node.js (MIT) and the Visual C++ runtime of Microsoft.
npm packages include sherpa-onnx (Apache 2.0), ONNX Runtime (MIT), Mediabunny (MPL 2.0) and fonts under the SIL Open Font License.
`src/fonts/` has Sofia Sans Extra Condensed with the usual Cyrillic letters as the default ones.

The footage of the presentation is from Mixkit (Stock Video Free License), its narrators are synthetic voices.
