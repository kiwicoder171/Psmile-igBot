> 🧠 **Obsidian Hub**: [[_Brain/Projects/Projects-for-Friends|Projects-for-Friends]] · [[Projects-for-Friends/CONTEXT|Projects-for-Friends/CONTEXT.md]]

# Zero-Dependency Local Thai-Safe Tiered Code Extractor

We extract **Reservation Codes** (along with sold status and price) using a local `<5ms` pipeline running on the user's computer: (1) selective Thai-safe Unicode normalization that converts stylized Instagram math fonts (such as `𝑵𝒐. 4`, `𝑷𝒓𝒊𝒄𝒆 : sold.-`) to ASCII without decomposing Thai `ำ` (`U+0E33`), (2) high-precision Thai/English pattern rules plus user-editable per-**Shop** rules, (3) a structural line-scoring fallback that strips boilerplate specs and scores remaining code candidates, and (4) an optional user-enabled local Ollama LLM fallback in Settings. This eliminates external cloud API keys, recurring API costs, and network latency while working identically on macOS and Windows.

## Considered Options

- **Mandatory cloud LLM fallback (Gemini Flash-Lite / Groq)**: Rejected because the user requires a local computer script with no mandatory external API key setup.
- **Standard `String.prototype.normalize('NFKC')`**: Rejected because NFKC decomposes Thai SARA AM (`ำ`, `U+0E33`) into NIKHAHIT + SARA AA (`U+0E4D + U+0E32`), which can break exact-match Thai comment comparison if not carefully recomposed and mapped back to raw Thai substrings.
- **Mandatory local Ollama AI model**: Rejected as a hard requirement because requiring a ~1.5GB model download and CPU inference (>1.5s on non-GPU Windows laptops) degrades setup simplicity and drop speed; supported strictly as an opt-in fallback.

## Consequences

- Every newly discovered **Shop** quirk can be fixed immediately via editable per-**Shop** rules and verified in the local Caption Tester Playground without code redeployment.
- If a **Shop** publishes a post without a code initially and edits it in seconds later, the **Drop Window** runs a 15-second caption-edit watcher before classifying the post as a **Non-Drop Post**.
