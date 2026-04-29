# pi-strip-old-images

A [Pi](https://github.com/badlogic/pi-mono) extension that prevents **413 "Request body too large"** errors caused by base64 image data accumulating in the conversation context.

## The Problem

When Pi reads image files (PNG, JPG, etc.), they are embedded as base64 in tool results. Multiple large images can push the HTTP request body past API size limits (typically ~10-20 MB), causing **unrecoverable 413 errors**.

Pi's built-in compaction **cannot fix this** because:
1. It estimates each image as only ~1200 tokens, while actual base64 data can be megabytes
2. It can only summarize text — it cannot compress binary image data
3. This causes a death loop: compact → still too large → 413 → compact → repeat

**Real-world example:** 5 PNG screenshots (12.9 MB total) caused a session to enter an infinite 413 error loop that no amount of `/compact` could resolve.

## How It Works

The extension hooks into Pi's `context` event (fired before each LLM call) and:

1. **Keeps** images in the **last user turn** intact — the LLM can still see them
2. **Strips** base64 data from all **older** images, replacing with a text placeholder:
   ```
   [Image stripped from context — original file: /path/to/image.png (2.8 MB). 
    Use the read tool to view it again if needed.]
   ```
3. The session file is **NOT modified** — only the in-flight messages sent to the LLM are filtered

This is completely non-destructive. The LLM can always re-read the original file if needed.

## Installation

### Option 1: Copy to extensions directory

```bash
# Global (all projects)
cp strip-old-images.ts ~/.pi/agent/extensions/

# Project-local
cp strip-old-images.ts .pi/extensions/
```

### Option 2: Run directly

```bash
pi -e ./strip-old-images.ts
```

### Option 3: Clone this repo

```bash
git clone https://github.com/stliu/pi-strip-old-images.git
cp pi-strip-old-images/strip-old-images.ts ~/.pi/agent/extensions/
```

After installation, restart Pi or run `/reload` in the TUI.

## How You'll Know It's Working

When the extension strips images, you'll see a notification:

```
Stripped 5 old image(s), saved ~12.9 MB from context
```

## License

MIT
