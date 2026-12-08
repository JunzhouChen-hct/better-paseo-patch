# Better Paseo Patch

[简体中文](README.md)

Better Paseo Patch applies three changes to the official Better Paseo plugin in one bundle.

- **LaTeX rendering** displays inline, display, and table-cell formulas in completed replies.
- **Reply footer spacing** adds space between the reply footer and the next user message.
- **Enhanced prompt bubble** keeps prompt actions visible on desktop and web, shows token details when recorded, and preserves native image and attachment previews.

Patch bundles are kept for the five most recent versions. The plugin automatically selects the bundle that matches your installed Better Paseo version.

## Install and use

On the Paseo daemon host, use Paseo 0.18 or later, Node.js 22 or later, and the official Better Paseo plugin.

```bash
paseo plugin install github:JunzhouChen-hct/better-paseo-patch:better-paseo-patch
```

Open **Settings → Plugins → Better Paseo Patch**. Apply the bundle to install all three changes, or restore it to reload the original files from that installation. After an official update, check the manager for the bundle matching the new version.

Keep **Plugin markdown for replies** enabled for formulas and reply spacing. Use `$…$` or `\(…\)` for inline math. Display math accepts `$$…$$`, `\[…\]`, `math` fences, and standalone environments such as `\begin{align}…\end{align}`.

Completed replies also recognize bare expressions such as `s_z = 1.001-1.006`, `x² + y² = z²`, and `\frac{1}{2} + 1`. Formulas support chemical reactions with `\ce{…}`, common units with `\SI{…}{…}`, and references to formulas marked with `\tag` and `\label` in the same reply. Wrap an expression in inline code to show its literal text.
