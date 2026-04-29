/**
 * Pi Strip Old Images Extension
 *
 * Prevents 413 "Request body too large" errors caused by base64 image data
 * accumulating in the conversation context.
 *
 * Problem:
 * When Pi reads image files, they are embedded as base64 in tool results.
 * Multiple large images (e.g., 5 PNGs totaling 12+ MB) can push the HTTP
 * request body past API size limits, causing unrecoverable 413 errors.
 * Pi's built-in compaction cannot help because:
 * 1. It estimates each image as only ~1200 tokens (actual base64 is megabytes)
 * 2. It can only summarize text, not compress binary image data
 *
 * Solution:
 * This extension hooks into the `context` event (fired before each LLM call)
 * and replaces base64 image data in older messages with a lightweight text
 * placeholder containing the original file path. The LLM can re-read the
 * file with the `read` tool if needed.
 *
 * - Images in the LAST user turn are kept intact (LLM needs to see them)
 * - All older images are replaced with path references
 * - Session file is NOT modified — only the in-flight context is filtered
 *
 * Installation:
 *   Copy to ~/.pi/agent/extensions/strip-old-images.ts
 *   Or: pi --extension ./strip-old-images.ts
 *
 * @see https://github.com/stliu/pi-strip-old-images
 */

import type { ExtensionAPI } from "@mariozechner/pi-coding-agent";

export default function (pi: ExtensionAPI) {
	pi.on("context", async (event, ctx) => {
		// AgentMessage[] — direct messages with .role, NOT SessionEntry wrappers
		const messages = event.messages;
		if (!messages || messages.length === 0) return;

		// Find the index of the last user message — images in this turn are kept
		let lastUserIndex = -1;
		for (let i = messages.length - 1; i >= 0; i--) {
			const msg = messages[i] as any;
			if (msg.role === "user") {
				lastUserIndex = i;
				break;
			}
		}

		// Build a map: toolCallId -> file path (from read tool calls in assistant messages)
		const toolCallPaths = new Map<string, string>();
		for (const msg of messages) {
			const m = msg as any;
			if (m.role === "assistant" && Array.isArray(m.content)) {
				for (const block of m.content) {
					if (block.type === "toolCall" && block.name === "read" && block.arguments?.path) {
						toolCallPaths.set(block.id, block.arguments.path);
					}
				}
			}
		}

		let strippedCount = 0;
		let savedBytes = 0;

		// Walk through all messages BEFORE the last user turn
		for (let i = 0; i < messages.length; i++) {
			// Keep images in the last user turn and after
			if (lastUserIndex !== -1 && i >= lastUserIndex) break;

			const msg = messages[i] as any;
			if (!msg || !Array.isArray(msg.content)) continue;

			// Only process toolResult and user messages (where images appear)
			if (msg.role !== "toolResult" && msg.role !== "user") continue;

			const newContent: any[] = [];
			let modified = false;

			for (const block of msg.content) {
				if (block.type === "image" && block.data) {
					const byteSize = Math.ceil(block.data.length * 3 / 4);
					savedBytes += block.data.length;
					strippedCount++;
					modified = true;

					// Try to find the original file path
					let filePath = "";
					if (msg.role === "toolResult" && msg.toolCallId) {
						filePath = toolCallPaths.get(msg.toolCallId) || "";
					}

					const sizeStr = byteSize > 1048576
						? `${(byteSize / 1048576).toFixed(1)} MB`
						: `${(byteSize / 1024).toFixed(0)} KB`;

					newContent.push({
						type: "text",
						text: filePath
							? `[Image stripped from context — original file: ${filePath} (${sizeStr}). Use the read tool to view it again if needed.]`
							: `[Image stripped from context (${sizeStr}). The original image was shown earlier in this conversation.]`,
					});
				} else {
					newContent.push(block);
				}
			}

			if (modified) {
				msg.content = newContent;
			}
		}

		if (strippedCount > 0) {
			const savedMB = (savedBytes / 1048576).toFixed(1);
			ctx.ui.notify(
				`Stripped ${strippedCount} old image(s), saved ~${savedMB} MB from context`,
				"info",
			);
		}

		return { messages };
	});
}
