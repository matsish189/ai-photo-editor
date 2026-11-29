# AI Photo Editor

**[Open the app →](https://matsish189.github.io/ai-photo-editor/)**

![The AI Photo Editor interface, showing the Text to image tab](screenshot.png)

A browser-based image studio built on [Pollinations](https://pollinations.ai). Browse the live
model catalogue, see what each request costs, and generate or edit images with any supported
model — paid from your own Pollinations balance.

There is no backend, no account, and no key to paste: you sign in with Pollinations and the app
talks to the API directly from your browser.

## Signing in

The **Pollinations Connect** button in the header runs the OAuth flow through
[`<polli-connect>`](https://www.npmjs.com/package/@pollinations/ui). The token is scoped to this
app, kept in the tab's `sessionStorage`, and cleared when the tab closes. It is never written to
`localStorage`, a URL, or the console, and the app never renders it.

Signing in is only required to generate. Browsing the catalogue and prices works signed out; the
Generate and Edit buttons stay disabled until a session exists.

## The three tabs

**Text to image** — pick a generation model, write a prompt, and set the output:

- **Resolution** — square 512×512, portrait 512×768, or landscape 768×512
- **Guidance scale** — 1–30, used by models that support classifier-free guidance
- **Seed** — optional; leave it empty for a different image each time

Results can be downloaded or sent straight to the Image to image tab with **Edit this image**.

**Image to image** — choose a photo by clicking, dragging and dropping, or pasting, then describe
the change. The result can be used as the input for another round, so an idea can be refined
step by step.

**Rates** — the full live catalogue in two sections, *Text to image* and *Image to image*, each
split into Official and Community models. Every card shows the model id, publisher, health, rate
limits, and the prices exactly as the API reports them. Sections collapse individually or all at
once, and the list can be searched, filtered by status, and sorted by name, popularity, age, or
price. This tab is fully usable without signing in.

## Pricing

Prices shown are Pollinations base rates. This app has developer earnings enabled, so your
balance is charged **1.25×** the listed amounts and **20% of what you spend** goes to the app's
developer.

Models marked **Quest** are payable from your Quest balance; models marked **Paid** require a paid
balance. Quest-payable is a payment source, not a free tier — no generation is free, and a model
still returns a payment error when the balance cannot cover it.

## Privacy

The app is static files. It has no server, no database, and no image hosting. Prompts and images
go directly from your browser to `gen.pollinations.ai` and, for community models, on to that
publisher's infrastructure. Results are requested as inline image data, so the app creates no
hosted copy. The full disclaimer is available from the footer.

## How it is built

Plain HTML, CSS, and JavaScript, loaded with `<script defer>`:

| File | Purpose |
|---|---|
| `index.html` | Markup for all three tabs, the footer, and the disclaimer dialog |
| `styles.css` | Theme tokens, layout, and component styles |
| `pollinations.js` | Catalogue fetch, model normalisation, and price formatting |
| `app.js` | State, rendering, auth wiring, and the generation requests |

It uses `GET /image/models` for the catalogue, `POST /v1/images/generations` for text to image, and
`POST /v1/images/edits` for image to image.

## Credits

Built with [Pollinations](https://pollinations.ai). Model names, prices, and availability belong to
Pollinations and the respective model publishers.

---

[![Made with pollinations.ai](https://raw.githubusercontent.com/pollinations/pollinations/main/packages/ui/src/brand/badge-made-with.svg)](https://pollinations.ai/?ref=badge)
