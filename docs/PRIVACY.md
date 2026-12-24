# Privacy

Shedloop works on your computer. It has no account, no telemetry and no advertising, and its author receives nothing from it.

## What it stores

| What | Where |
|---|---|
| Songs you add, their parts, your recordings | The library folder, as WAV files |
| Loops, notes, chords, plans, practice history, settings | `library.db` in the same folder |
| Error logs of the last seven days, with file names but no audio | `logs` in the same folder |

[Installing](INSTALL.md#removing-it) lists the folders. Nothing is encrypted: anyone who can use your computer account can read it.
Settings, Library and data exports everything, and "Delete for good" removes a song with all that belongs to it.

## The microphone

It is on only while the tuner is open, while you record a take, and while the coach runs with "Listen to me" switched on. That is off
until you choose it. The tuner and the coach compare the sound in memory and do not save it.

## Network use

Shedloop opens no connection by itself. ONNX Runtime's own telemetry is switched off. Two things can use the network:

- Links in Settings, About open your browser when you click them.
- On Windows, the installer downloads Microsoft WebView2 if it is missing. If you agree, it also
  opens Microsoft's download of the Visual C++ runtime in your browser.

The window itself may not load anything from the internet; its security policy forbids it. There is no automatic update in this
version, so look at the releases page now and then.
