# RocketChat Instagram AutoDM Template 🚀

A portable, zero-dependency Instagram DM automation template and validator for a **comment-to-DM + follow-gate + guide delivery + 1-hour follow-up** funnel.

Built for self-hosted RocketChat / FewChat-compatible flow builders (`{ trigger, more, nodes, edges }` graph format). No API keys, no network calls, no messaging, and no external dependencies — requires only **Node.js 18+**.

---

## How the Flow Works

```mermaid
flowchart LR
  T["When...<br/>• Any comment on Post/Reel (*)<br/>• Story reply: KEYWORD<br/>• DM contains: KEYWORD"] --> M1["Send Message #1 (Opener)<br/>Short hook — no link yet<br/>[Button: Send me the link]"]
  M1 -->|"Send me the link"| C{"Condition<br/>Follows you?"}
  C -->|"Otherwise"| M2["Send Message #2<br/>Follow @handle, then tap below<br/>[Button: I followed]"]
  M2 -->|"I followed"| C
  C -->|"Yes"| M4["Send Message #4 (Guide)<br/>One useful first step<br/>[Link: 📖 Get the guide]"]
  M4 -->|"Next Step"| M5["Send Message #5 (Resources)<br/>Community + 1-1 + LinkedIn<br/>[3 Link Buttons]"]
  M5 -->|"Next Step"| D["Smart Delay<br/>Wait 1 hour<br/>(skipped if they reply)"]
  D -->|"Next Step"| M3["Send Message #3 (Follow-up)<br/>Soft nudge to join community<br/>[Link: Join the community]"]
```

### Fixed Funnel Rules (Enforced Automatically)

- **Triggers**:
  - Wildcard (`*`) comment trigger on a specific post ID or `"next"` upcoming post/reel, with **4 rotating public replies**.
  - Exact campaign keyword trigger for **Instagram Story replies** and **direct DMs**.
- **Opener discipline**: Single **`Send me the link`** button; raw links are blocked from opener/body copy so recipients tap through the follow gate.
- **Follow gate loop**: Checks `follows`; non-followers see a prompt with **`I followed`** that loops back to re-check the condition.
- **Delivery + offer stack**: Followers receive the guide card (`📖 Get the guide`), immediately followed by a 3-button resource card (`Community`, `Book a call`, `Connect on LinkedIn`).
- **1-hour Smart Delay**: Waits `3600` seconds (skipped if they write back), then sends a contextual follow-up card.

---

## Quick Start

```bash
# 1. Run built-in self-tests (offline)
node automation/automation.mjs test

# 2. Build a flow JSON from the sanitized example config
node automation/automation.mjs build automation/example.json flow.json

# 3. Verify a flow read-back JSON matches your campaign config exactly
node automation/automation.mjs verify automation/example.json flow.json
```

> `build` writes a new file only (`wx` flag) and refuses to overwrite an existing output file.

---

## Customizing for Your Own Campaign

1. Copy `automation/example.json` to `campaign.json` (keep your private campaign configs out of version control).
2. Fill in your own values:
   - `keyword`: Uppercase campaign keyword for Story replies & DMs (2–28 chars, `A-Z`, `0-9`, `_`, not `KEYWORD`).
   - `media_id`: `"next"` for your next upcoming post/reel, or the numeric Instagram media ID as a string.
   - `instagram_handle`: Your Instagram handle (without `@`) used in the follow-gate prompt.
   - `intro`, `delivery`, `follow_up`: Message copy (max 640 chars each, no raw URLs, no leftover `[placeholders]`).
   - `extras_text`: Optional copy for the 3-button resource card.
   - `guide_url`, `community_url`, `call_url`, `linkedin_url`: HTTPS URLs for the link buttons.
   - Optional button labels: `guide_button`, `community_button`, `call_button`, `linkedin_button`, `followup_button`.
3. Build and inspect the output:
   ```bash
   node automation/automation.mjs build campaign.json flow.json
   ```

---

## Applying to a Self-Hosted RocketChat / FewChat Instance

This repository intentionally contains **only the offline template and validator** — no credentials, no Worker URLs, and no remote API client.

If you run a self-hosted RocketChat / FewChat instance with its local owner CLI (`scripts/fc.mjs`), you can load a generated graph as a draft on your own instance:

```bash
# Duplicate an existing template flow as a draft using your generated graph
node scripts/fc.mjs copy <template_flow_id> --name "My Campaign" --graph /path/to/flow.json

# Read back the saved draft and verify it against your campaign config
node scripts/fc.mjs show <new_flow_id> --json > readback.json
node /path/to/automation/automation.mjs verify campaign.json readback.json

# Publish only after reviewing the draft and verifying the guide link opens read-only
node scripts/fc.mjs publish <new_flow_id>
```

---

## Repository Contents

| File | Purpose |
|---|---|
| `automation/template.json` | Portable sanitized base graph (`{ trigger, more, nodes, edges }`) |
| `automation/example.json` | Fictional sample campaign configuration using RFC 2606 `.invalid` URLs |
| `automation/automation.mjs` | Zero-dependency Node.js 18+ generator, verifier, and self-test suite |
| `LICENSE` | MIT License |

## License

MIT — see [LICENSE](LICENSE).
